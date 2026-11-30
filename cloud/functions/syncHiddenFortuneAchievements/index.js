/**
 * syncHiddenFortuneAchievements 云函数
 * 隐藏签成就兜底补发（幂等）
 *
 * 背景：drawFortune 抽到隐藏签时会内联授予成就，但该逻辑嵌在抽签主流程里，
 *      失败只打日志不报错（超时/并发/写失败均会导致静默漏发）。
 *      本函数以 user_fortunes 的真实抽取记录为唯一事实来源，反查成就缺口并补齐。
 *
 * 映射：3165 → ach_dai_p（呆P） ； 霉 → ach_mold_p（霉P）
 *
 * 参数：
 *   - userId?: string       只处理指定用户（前端抽签后调用）
 *   - since?: 'YYYY-MM-DD'  只处理该日期及之后的抽签记录（默认全量）
 *   - dryRun?: boolean      只返回计划，不写库
 *
 * 调用方：
 *   1) 前端 pages/index 抽签成功后异步调用（不阻塞 UI）→ 秒级补齐
 *   2) 每日定时触发器（02:30）全量兜底 → 覆盖前端那次也失败的情况
 *
 * 安全：本次调用若带 OPENID（用户端），仅允许处理自己；无 OPENID（定时器/管理员脚本）不限。
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

// 隐藏签 → 成就 映射（唯一事实来源）
const HIDDEN_FORTUNE_MAP = {
  '3165': { achId: 'ach_dai_p', label: '呆P' },
  '霉': { achId: 'ach_mold_p', label: '霉P' }
}
const HIDDEN_TITLES = Object.keys(HIDDEN_FORTUNE_MAP)
const EQUIP_LIMIT = 10

/** 北京时间「YYYY-MM-DD」→ 当天零点毫秒（与线上 earnedAt 口径一致） */
function dateToDayStartMs(dateStr) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr || '')
  if (!m) return Date.now()
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) - 8 * 3600 * 1000
}

/** 分页拉全量（>100 条不会静默截断） */
async function fetchAll(colName, where, pageSize) {
  var size = pageSize || 100
  var q = db.collection(colName)
  if (where) q = q.where(where)
  var total = (await q.count()).total
  var out = []
  for (var i = 0; i < total; i += size) {
    var r = await q.skip(i).limit(size).get()
    if (!r.data || !r.data.length) break
    out = out.concat(r.data)
  }
  return out
}

exports.main = async function (event, context) {
  event = event || {}
  var wxContext = {}
  try { wxContext = cloud.getWXContext() || {} } catch (e) { wxContext = {} }
  var OPENID = wxContext.OPENID || ''
  var isTimer = !OPENID
  var dryRun = event.dryRun === true

  try {
    // 1. 确定处理范围（用户端只能处理自己）
    var targetUserId = null
    if (!isTimer) {
      var uRes = await db.collection('users').where({ _openid: OPENID }).limit(1).get()
      if (!uRes.data || !uRes.data.length) {
        return { success: false, message: '用户不存在' }
      }
      targetUserId = uRes.data[0]._id
      // 用户端不接受任意 userId，防止误传
      if (event.userId && event.userId !== targetUserId) {
        targetUserId = targetUserId
      }
    } else if (event.userId) {
      targetUserId = event.userId
    }

    // 2. 拉隐藏签抽取记录
    var fortuneWhere = { title: _.in(HIDDEN_TITLES) }
    if (targetUserId) fortuneWhere.userId = targetUserId
    if (event.since) fortuneWhere.date = _.gte(event.since)
    var fortunes = await fetchAll('user_fortunes', fortuneWhere)
    if (!fortunes.length) {
      return { success: true, scanned: 0, granted: [], message: '无隐藏签记录' }
    }

    // 3. 按 (userId, achId) 去重，取最早一次抽中日期作为 earnedAt
    var need = {}
    for (var i = 0; i < fortunes.length; i++) {
      var f = fortunes[i]
      var m = HIDDEN_FORTUNE_MAP[f.title]
      if (!m || !f.userId) continue
      var key = f.userId + '|' + m.achId
      if (!need[key]) {
        need[key] = {
          userId: f.userId,
          achievementId: m.achId,
          label: m.label,
          fortuneTitle: f.title,
          date: f.date,
          drawnAt: f.drawnAt || 0
        }
      } else if ((f.drawnAt || 0) < (need[key].drawnAt || Infinity)) {
        // 取更早的一次
        need[key].date = f.date
        need[key].drawnAt = f.drawnAt || 0
      }
    }
    var keys = Object.keys(need)
    if (!keys.length) {
      return { success: true, scanned: fortunes.length, granted: [], message: '无有效映射' }
    }

    // 4. 查已有成就（含未获得的占位记录）
    var userIds = []
    keys.forEach(function (k) {
      if (userIds.indexOf(need[k].userId) === -1) userIds.push(need[k].userId)
    })
    var existing = await fetchAll('user_achievements', {
      userId: _.in(userIds),
      achievementId: _.in(['ach_dai_p', 'ach_mold_p'])
    })
    var existMap = {}
    existing.forEach(function (a) {
      // 同一用户同一成就若有多条，优先保留已获得的那条
      var k = a.userId + '|' + a.achievementId
      if (!existMap[k] || (a.isEarned && !existMap[k].isEarned)) existMap[k] = a
    })

    // 5. 计算缺口
    var toGrant = []
    var alreadyOk = []
    keys.forEach(function (k) {
      var n = need[k]
      var ex = existMap[k]
      if (ex && ex.isEarned) { alreadyOk.push(n); return }
      n.existId = ex ? ex._id : null
      toGrant.push(n)
    })

    var result = {
      success: true,
      scanned: fortunes.length,
      checked: keys.length,
      alreadyOwned: alreadyOk.length,
      toGrantCount: toGrant.length,
      granted: [],
      failed: [],
      dryRun: dryRun
    }
    if (!toGrant.length) return result
    if (dryRun) {
      result.plan = toGrant.map(function (n) { return { userId: n.userId, label: n.label, date: n.date } })
      return result
    }

    // 6. 写入（幂等：已有占位记录则 update，否则 add）
    for (var j = 0; j < toGrant.length; j++) {
      var g = toGrant[j]
      var earnedAt = dateToDayStartMs(g.date)
      try {
        if (g.existId) {
          await db.collection('user_achievements').doc(g.existId).update({
            data: {
              isEarned: true,
              earnedAt: earnedAt,
              count: 1,
              earnedHistory: [{ earnedAt: earnedAt }],
              updatedAt: db.serverDate()
            }
          })
        } else {
          await db.collection('user_achievements').add({
            data: {
              userId: g.userId,
              achievementId: g.achievementId,
              isEarned: true,
              earnedAt: earnedAt,
              count: 1,
              earnedHistory: [{ earnedAt: earnedAt }],
              createdAt: db.serverDate(),
              updatedAt: db.serverDate()
            }
          })
        }
        result.granted.push({ userId: g.userId, label: g.label, date: g.date })

        // 自动佩戴（槽位 < 10 且未佩戴）
        try {
          var uu = await db.collection('users').where({ _id: g.userId }).limit(1).get()
          var user = uu.data && uu.data[0]
          if (user) {
            var equipped = Array.isArray(user.equippedAchievementIds) ? user.equippedAchievementIds.slice() : []
            if (equipped.length < EQUIP_LIMIT && equipped.indexOf(g.achievementId) === -1) {
              equipped.push(g.achievementId)
              await db.collection('users').doc(g.userId).update({
                data: { equippedAchievementIds: equipped }
              })
            }
          }
        } catch (equipErr) {
          console.warn('[syncHidden] autoEquip failed:', equipErr.message)
        }
      } catch (e) {
        console.error('[syncHidden] grant failed:', g.userId, g.achievementId, e.message)
        result.failed.push({ userId: g.userId, label: g.label, error: e.message })
      }
    }

    return result
  } catch (err) {
    console.error('[syncHiddenFortuneAchievements]', err)
    return { success: false, message: err.message || '补发失败' }
  }
}
