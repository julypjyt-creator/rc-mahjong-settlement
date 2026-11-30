/**
 * getAchievementRanking 云函数
 * 成就排行：按「获得的成就种类数」排名（同一成就获得多次只算 1 个）
 *
 * 统计口径：
 *   - 数据源 user_achievements（isEarned=true）
 *   - 以 (userId + achievementId) 去重，忽略 count 字段
 *   - 只统计 achievement_defs 里有定义的成就（无定义的不计入，避免虚高）
 *   - 同一用户同一成就若存在多条重复记录，也只算 1 个
 *
 * 参数：
 *   - limit?: number  返回条数，默认 100，最大 200
 *
 * 返回：
 *   { success, data: { list: [{ rank, userId, nickname, avatarUrl, avatarFrameId,
 *                              achievementCount, topIcons }],
 *                      totalPlayers, totalAchievements, myRank } }
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

const PAGE = 100

async function fetchAll(colName, where, fieldObj) {
  let q = db.collection(colName)
  if (where) q = q.where(where)
  if (fieldObj) q = q.field(fieldObj)
  const total = (await q.count()).total
  let out = []
  for (let i = 0; i < total; i += PAGE) {
    const r = await q.skip(i).limit(PAGE).get()
    if (!r.data || !r.data.length) break
    out = out.concat(r.data)
  }
  return out
}

exports.main = async function (event, context) {
  event = event || {}
  const limit = Math.min(Math.max(Number(event.limit) || 100, 1), 200)

  try {
    // 0. 当前用户（用于标记「我」的名次）
    let myUserId = null
    try {
      const wxContext = cloud.getWXContext() || {}
      if (wxContext.OPENID) {
        const meRes = await db.collection('users').where({ _openid: wxContext.OPENID }).limit(1).get()
        if (meRes.data && meRes.data.length) myUserId = meRes.data[0]._id
      }
    } catch (e) { /* 忽略 */ }

    // 1. 全部已获得成就记录
    const earned = await fetchAll(
      'user_achievements',
      { isEarned: true },
      { userId: true, achievementId: true }
    )

    // 2. 成就定义集合（只统计有定义的）
    const defs = await fetchAll('achievement_defs', null, { _id: true, name: true, icon: true })
    const defMap = {}
    defs.forEach(d => { if (d.name) defMap[String(d._id)] = d })
    const validIdSet = new Set(Object.keys(defMap))

    // 3. 按 userId 聚合去重
    const byUser = {}   // userId -> Set(achievementId)
    for (let i = 0; i < earned.length; i++) {
      const r = earned[i]
      const uid = r.userId ? String(r.userId) : ''
      const aid = r.achievementId ? String(r.achievementId) : ''
      if (!uid || !aid) continue
      if (!validIdSet.has(aid)) continue
      if (!byUser[uid]) byUser[uid] = new Set()
      byUser[uid].add(aid)
    }

    const rows = Object.keys(byUser).map(uid => ({
      userId: uid,
      ids: Array.from(byUser[uid]),
    }))
    if (!rows.length) {
      return { success: true, data: { list: [], totalPlayers: 0, totalAchievements: validIdSet.size, myRank: null } }
    }

    // 4. 排序：成就数降序；同分按 userId 稳定排序
    rows.sort(function (a, b) {
      if (b.ids.length !== a.ids.length) return b.ids.length - a.ids.length
      return a.userId < b.userId ? -1 : 1
    })

    // 5. 用户信息（昵称 / 头像 / 头像框）
    const allUserIds = rows.map(r => r.userId)
    const users = await fetchAll(
      'users',
      { _id: db.command.in(allUserIds) },
      { _id: true, nickname: true, avatarUrl: true, avatarFrameId: true }
    )
    const userMap = {}
    const cloudAvatarList = []
    users.forEach(u => {
      userMap[u._id] = u
      if (u.avatarUrl && typeof u.avatarUrl === 'string' && u.avatarUrl.startsWith('cloud://')) {
        cloudAvatarList.push(u.avatarUrl)
      }
    })

    // 6. 云存储头像转临时链接
    const avatarUrlMap = {}
    if (cloudAvatarList.length > 0) {
      try {
        const tempRes = await cloud.getTempFileURL({ fileList: cloudAvatarList })
        for (const f of (tempRes.fileList || [])) {
          if (f.tempFileURL) avatarUrlMap[f.fileID] = f.tempFileURL
        }
      } catch (e) {
        console.warn('[getAchievementRanking] getTempFileURL failed:', e.message)
      }
    }

    // 7. 组装（rank 按完整名次计算，展示只截前 limit）
    const fullList = rows.map(function (r, idx) {
      const u = userMap[r.userId] || {}
      const nick = u.nickname || '未知玩家'
      // 用 Array.from 按码点取首字，避免 emoji 昵称被切坏（🦀 这类是代理对）
      const initialArr = Array.from(String(nick))
      return {
        rank: idx + 1,
        userId: r.userId,
        nickname: nick,
        initial: initialArr.length ? initialArr[0] : '?',
        avatarUrl: avatarUrlMap[u.avatarUrl] || u.avatarUrl || '',
        avatarFrameId: u.avatarFrameId || '',
        achievementCount: r.ids.length,
        isMe: !!(myUserId && String(myUserId) === String(r.userId)),
        // 前 3 个图标用于列表小预览
        topIcons: r.ids.slice(0, 3).map(function (id) {
          const d = defMap[id]
          return d ? (d.icon || '🏆') : '🏆'
        }),
      }
    })

    let myRank = null
    if (myUserId) {
      const hit = fullList.find(x => x.userId === myUserId)
      if (hit) myRank = { rank: hit.rank, achievementCount: hit.achievementCount }
    }

    return {
      success: true,
      data: {
        list: fullList.slice(0, limit),
        totalPlayers: fullList.length,
        totalAchievements: validIdSet.size,
        myRank: myRank,
      },
    }
  } catch (err) {
    console.error('[getAchievementRanking]', err)
    return { success: false, message: err.message || '获取成就排行失败' }
  }
}
