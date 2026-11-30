/**
 * drawFortune 云函数
 * 今日签运 — 每日抽签，每天限一次
 *
 * 参数：
 *   - action: 'draw' (抽签) | 'check' (查询今日是否已抽)
 *
 * 返回：
 *   - success: true, fortune: { level, title, verse, revelation, emoji, color }, drawnAt, alreadyDrawn: bool
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const fortuneData = require('./fortuneData')
const quoteData = require('./quoteData')

// 名人名言名场景分支的展示元信息（不走吉凶等级）
const QUOTE_META = { emoji: '📜', color: '#b8932e', label: '名人名言名场景' }

/**
 * 把数据库记录 / 抽取结果统一成前端需要的结构
 * 老记录没有 type 字段 → 一律视为签（fortune），保证向后兼容
 */
function formatResult(rec) {
  var type = rec.type || 'fortune'
  if (type === 'quote') {
    return {
      type: 'quote',
      text: rec.text || '',
      author: rec.author || '',
      revelation: rec.revelation || '',
      emoji: QUOTE_META.emoji,
      color: QUOTE_META.color,
      label: QUOTE_META.label
    }
  }
  var meta = fortuneData.LEVEL_META[rec.level] || {}
  var out = {
    type: 'fortune',
    level: rec.level,
    title: rec.title,
    verse: rec.verse,
    revelation: rec.revelation,
    // 隐藏签可自带 emoji（如强欲之壶 🏺），未定义时回退到等级 emoji
    emoji: rec.emoji || meta.emoji || '',
    color: meta.color || '#999'
  }
  // 强欲之壶：额外抽签次数，前端据此展示「再抽一次」
  if (rec.extraDraws) out.extraDraws = rec.extraDraws
  return out
}

/**
 * 互斥共池抽取：先按 QUOTE_RATE 决定分支，分支内部独立随机
 * 名言池为空时自动回退到签，避免空抽
 */
function pickResult() {
  if (quoteData.QUOTES.length > 0 && Math.random() < quoteData.QUOTE_RATE) {
    var quote = quoteData.drawRandomQuote()
    if (quote) return { type: 'quote', data: quote }
  }
  return { type: 'fortune', data: fortuneData.drawRandom() }
}

function getTodayDateStr() {
  // 北京时间日期
  var now = new Date(Date.now() + 8 * 3600 * 1000)
  return now.getUTCFullYear() + '-' +
    String(now.getUTCMonth() + 1).padStart(2, '0') + '-' +
    String(now.getUTCDate()).padStart(2, '0')
}

exports.main = async function (event, context) {
  var wxContext = cloud.getWXContext()
  var OPENID = wxContext.OPENID
  if (!OPENID) {
    return { success: false, message: '无法获取用户信息' }
  }

  var action = event.action || 'draw'
  var today = getTodayDateStr()

  try {
    // 0. 确保 user_fortunes 集合存在（若不存在则自动创建）
    try {
      await db.createCollection('user_fortunes')
    } catch (createErr) {
      // 已存在或其他错误可忽略
      console.log('[drawFortune] createCollection result:', createErr.message || 'ok')
    }

    // 1. 获取用户
    var userRes = await db.collection('users').where({ _openid: OPENID }).limit(1).get()
    if (userRes.data.length === 0) {
      return { success: false, message: '用户不存在' }
    }
    var userId = userRes.data[0]._id

    // 2. 查询今日全部抽签记录 — 用于判定今日额度与剩余次数
    //    （原来只取 1 条判断「今日已抽」，现在支持强欲之壶的额外次数）
    var todayRes = await db.collection('user_fortunes')
      .where({ userId: userId, date: today })
      .orderBy('drawnAt', 'asc')
      .limit(20)
      .get()
    var todayRecords = todayRes.data || []
    var drawCount = todayRecords.length

    // 今日抽到过「强欲之壶」→ 额外 +2 次
    // 同一天重复抽到也只 +2（判定的是「有没有」而非「有几次」），符合「今天额外获得两次」
    var hasGreedPot = false
    for (var ti = 0; ti < todayRecords.length; ti++) {
      var tr = todayRecords[ti]
      if ((tr.type || 'fortune') === 'fortune' && tr.title === fortuneData.GREED_POT.TITLE) {
        hasGreedPot = true
        break
      }
    }
    var totalAllowance = 1 + (hasGreedPot ? fortuneData.GREED_POT.EXTRA_DRAWS : 0)
    var remainingDraws = Math.max(0, totalAllowance - drawCount)

    // 3. 额度已用完 → 返回最近一条结果
    if (drawCount > 0 && remainingDraws <= 0) {
      var latest = todayRecords[drawCount - 1]
      return {
        success: true,
        alreadyDrawn: true,
        fortune: formatResult(latest),
        drawnAt: latest.drawnAt,
        date: today,
        drawCount: drawCount,
        totalAllowance: totalAllowance,
        remainingDraws: 0
      }
    }

    // 4. 如果只是查询 → 返回当前状态（含剩余次数）
    if (action === 'check') {
      return {
        success: true,
        alreadyDrawn: drawCount > 0,
        fortune: drawCount > 0 ? formatResult(todayRecords[drawCount - 1]) : null,
        drawnAt: drawCount > 0 ? todayRecords[drawCount - 1].drawnAt : null,
        date: today,
        drawCount: drawCount,
        totalAllowance: totalAllowance,
        remainingDraws: remainingDraws
      }
    }

    // 4. 抽签（互斥共池：签 or 名人名言）
    var picked = pickResult()
    var type = picked.type
    var fortune = picked.data

    // 5. 存入数据库（集合已在前面确保存在）
    var now = Date.now()
    var record = {
      userId: userId,
      date: today,
      type: type,
      revelation: fortune.revelation,
      drawnAt: now,
      createdAt: db.serverDate()
    }
    if (type === 'quote') {
      record.text = fortune.text
      record.author = fortune.author
    } else {
      record.level = fortune.level
      record.title = fortune.title
      record.verse = fortune.verse
      // 隐藏签自带展示元信息 / 额外次数（如强欲之壶），落库保证再次打开时一致
      if (fortune.emoji) record.emoji = fortune.emoji
      if (fortune.extraDraws) record.extraDraws = fortune.extraDraws
    }
    try {
      await db.collection('user_fortunes').add({
        data: record
      })
    } catch (addErr) {
      console.error('[drawFortune] add failed:', addErr.message)
      // 即使存储失败也返回结果给用户
    }

    // 5.5 抽到隐藏款 → 自动授予「呆p / 霉p」成就（grantOnce）
    var hiddenGrantAch = null
    if (type === 'fortune' && fortune.hidden) {
      if (fortune.title === '3165') hiddenGrantAch = 'ach_dai_p'
      else if (fortune.title === '霉') hiddenGrantAch = 'ach_mold_p'
    }
    if (hiddenGrantAch) {
      try {
        try { await db.createCollection('user_achievements') } catch (e) { /* 已存在 */ }
        var existRes = await db.collection('user_achievements')
          .where({ userId: userId, achievementId: hiddenGrantAch })
          .limit(1)
          .get()
        if (existRes.data.length === 0 || !existRes.data[0].isEarned) {
          // 未获得 → 授予（grantOnce）
          var earnedAt = new Date(now + 8 * 3600 * 1000)
          if (existRes.data.length > 0) {
            await db.collection('user_achievements').doc(existRes.data[0]._id).update({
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
                userId: userId,
                achievementId: hiddenGrantAch,
                isEarned: true,
                earnedAt: earnedAt,
                count: 1,
                earnedHistory: [{ earnedAt: earnedAt }],
                createdAt: db.serverDate(),
                updatedAt: db.serverDate()
              }
            })
          }
          // 自动佩戴（佩戴位未满 10）
          try {
            var userForEquip = await db.collection('users').doc(userId).get()
            var equipped = (userForEquip.data && userForEquip.data.equippedAchievementIds) || []
            if (equipped.length < 10 && equipped.indexOf(hiddenGrantAch) === -1) {
              equipped.push(hiddenGrantAch)
              await db.collection('users').doc(userId).update({
                data: { equippedAchievementIds: equipped }
              })
            }
          } catch (equipErr) {
            console.log('[drawFortune] autoEquip error:', equipErr.message)
          }
        }
      } catch (grantErr) {
        console.error('[drawFortune] hidden grant failed:', grantErr.message)
      }
    }

    // 本次抽中强欲之壶 → 额度立刻 +2（同一天重复抽到也只 +2）
    var gotGreedPot = hasGreedPot ||
      (type === 'fortune' && fortune.title === fortuneData.GREED_POT.TITLE)
    var newDrawCount = drawCount + 1
    var newAllowance = 1 + (gotGreedPot ? fortuneData.GREED_POT.EXTRA_DRAWS : 0)
    var newRemaining = Math.max(0, newAllowance - newDrawCount)

    return {
      success: true,
      alreadyDrawn: false,
      fortune: formatResult(record),
      drawnAt: now,
      date: today,
      drawCount: newDrawCount,
      totalAllowance: newAllowance,
      remainingDraws: newRemaining
    }
  } catch (err) {
    console.error('[drawFortune]', err)
    return { success: false, message: err.message || '抽签出错' }
  }
}
