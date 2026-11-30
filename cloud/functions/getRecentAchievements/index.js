/**
 * getRecentAchievements 云函数（修复版）
 * 批量查询多个用户最近获得的 N 个成就（用于战绩/排名页 logo 旁展示）
 *
 * 参数：{ userIds: ['xxx','yyy'], limit: 5 }  // 默认 limit = 5
 * 返回：{ success: true, data: { 'userId1': [{name,emoji,earnedAt,earnedAtStr,...}], ... } }
 *
 * 修复记录：
 * - userId 查询条件改为 _openid（与数据库实际字段一致）
 * - formatDate 增加时分显示
 * - 增加 totalCount 方便调试
 * - 增加未定义成就的兜底处理
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

exports.main = async (event, context) => {
  const { userIds, limit = 5 } = event

  if (!Array.isArray(userIds) || userIds.length === 0) {
    return { success: true, data: {} }
  }

  const N = Math.min(Math.max(parseInt(limit) || 5, 1), 20)

  try {
    // 1. 批量查这些用户的 user_achievements
    //    【修复】查询条件从 userId 改为 _openid
    const BATCH = 100
    let allUserAch = []
    for (let i = 0; i < userIds.length; i += BATCH) {
      const batchIds = userIds.slice(i, i + BATCH)
      const res = await db.collection('user_achievements')
        .where({
          _openid: _.in(batchIds),   // 修复：userId → _openid
          isEarned: true,
        })
        // 不指定 field，确保所有字段都返回（含 _openid）
        .limit(1000)
        .get()
      allUserAch = allUserAch.concat(res.data)
    }

    if (allUserAch.length === 0) {
      const empty = {}
      userIds.forEach(uid => empty[uid] = { list: [], totalCount: 0 })
      return { success: true, data: empty }
    }

    // 2. 收集所有 achievementId，查 achievement_defs 拿 name / icon / desc
    const achIds = [...new Set(allUserAch.map(r => r.achievementId))]
    let allDefs = []
    for (let i = 0; i < achIds.length; i += BATCH) {
      const batchIds = achIds.slice(i, i + BATCH)
      const res = await db.collection('achievement_defs')
        .where({ _id: _.in(batchIds) })
        .get()
      allDefs = allDefs.concat(res.data)
    }
    const defMap = {}
    for (const d of allDefs) defMap[d._id] = d

    // 3. 按用户分组（【修复】用 r._openid 而非 r.userId）
    const grouped = {}
    for (const uid of userIds) grouped[uid] = []

    for (const r of allUserAch) {
      const uid = r._openid  // 修复：r.userId → r._openid
      if (!uid || !userIds.includes(uid)) continue

      const ts = getMs(r.earnedAt)
      if (!ts) continue
      const def = defMap[r.achievementId] || {}

      // 找最近一次获得时间
      const historyMs = (r.earnedHistory || [])
        .map(h => getMs(h.earnedAt))
        .filter(ms => ms)
      const recentMs = historyMs.length
        ? historyMs.sort((a, b) => b - a)[0]
        : ts

      grouped[uid].push({
        achievementId: r.achievementId,
        name: def.name || r.achievementId || '未知道成',
        desc: def.desc || '',
        emoji: def.icon || '🏆',
        earnedAt: ts,
        earnedAtStr: formatDate(ts),
        count: r.count || (Array.isArray(r.earnedHistory) ? r.earnedHistory.length : 1),
        recentEarnedAtStr: formatDate(recentMs),
      })
    }

    // 排序 + 截取 + 附加 totalCount
    const result = {}
    for (const uid of userIds) {
      grouped[uid].sort((a, b) => b.earnedAt - a.earnedAt)
      result[uid] = {
        list: grouped[uid].slice(0, N),
        totalCount: grouped[uid].length
      }
    }

    return { success: true, data: result }
  } catch (err) {
    console.error('[getRecentAchievements]', err)
    return { success: false, message: err.message || '查询失败' }
  }
}

function getMs(d) {
  if (!d) return 0
  if (d instanceof Date) return d.getTime()
  if (typeof d === 'number') return d
  const t = new Date(d).getTime()
  return isNaN(t) ? 0 : t
}

function formatDate(ts) {
  if (!ts) return ''
  // 服务器时区 UTC+0，加 8 小时到北京时间
  const bj = new Date(ts + 8 * 3600 * 1000)
  const y = bj.getUTCFullYear()
  const m = String(bj.getUTCMonth() + 1).padStart(2, '0')
  const day = String(bj.getUTCDate()).padStart(2, '0')
  const hh = String(bj.getUTCHours()).padStart(2, '0')
  const mm = String(bj.getUTCMinutes()).padStart(2, '0')
  return `${y}-${m}-${day} ${hh}:${mm}`
}
