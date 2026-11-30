/**
 * getAchievementEarners 云函数
 * 管理员查询某个成就的所有获得者及获得次数
 * 传入 achievementId，返回获得者列表 [{ nickname, avatarUrl, count, earnedAt, earnedHistory }]
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

// 管理员 openid 白名单：读云函数环境变量 ADMIN_OPENIDS（逗号分隔）
// 未配置时为空数组 —— 管理员功能全部关闭。开源版不写死任何 openid
const ADMIN_OPENIDS = (process.env.ADMIN_OPENIDS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext()

  // 1. 权限检查
  if (!ADMIN_OPENIDS.includes(OPENID)) {
    return { success: false, message: '无权限访问' }
  }

  const { achievementId } = event
  if (!achievementId) {
    return { success: false, message: '缺少 achievementId' }
  }

  try {
    // 2. 查询该成就的所有获得者记录（isEarned=true）
    //    分页获取（云数据库默认最多100条）
    let allRecords = []
    let batch = 0
    const BATCH_SIZE = 100

    while (true) {
      const res = await db.collection('user_achievements')
        .where({
          achievementId: achievementId,
          isEarned: true,
        })
        .field({
          userId: true,
          count: true,
          earnedAt: true,
          earnedHistory: true,
        })
        .skip(batch * BATCH_SIZE)
        .limit(BATCH_SIZE)
        .get()

      allRecords = allRecords.concat(res.data)
      if (res.data.length < BATCH_SIZE) break
      batch++
    }

    if (allRecords.length === 0) {
      return { success: true, data: { earners: [], totalEarners: 0 } }
    }

    // 3. 批量查用户信息（nickname, avatarUrl）
    const userIds = [...new Set(allRecords.map(r => r.userId))]
    // 分批查用户（每次最多100个）
    let allUsers = []
    for (let i = 0; i < userIds.length; i += BATCH_SIZE) {
      const batchIds = userIds.slice(i, i + BATCH_SIZE)
      const userRes = await db.collection('users')
        .where({ _id: _.in(batchIds) })
        .field({ _id: true, nickname: true, avatarUrl: true })
        .get()
      allUsers = allUsers.concat(userRes.data)
    }

    const userMap = {}
    for (const u of allUsers) {
      userMap[u._id] = u
    }

    // 4. 组装结果
    const earners = allRecords.map(r => {
      const user = userMap[r.userId] || {}
      // 格式化 earnedHistory
      const earnedHistory = (r.earnedHistory || []).map(function (h) {
        return { earnedAt: h.earnedAt, earnedAtStr: formatDate(h.earnedAt) }
      })
      return {
        userId: r.userId,
        nickname: user.nickname || '未知用户',
        avatarUrl: user.avatarUrl || '',
        count: r.count || 1,
        earnedAt: r.earnedAt,
        earnedAtStr: formatDate(r.earnedAt),
        earnedHistory: earnedHistory,
      }
    })

    // 5. 按获得次数降序，同次数按最近获得时间降序
    earners.sort(function (a, b) {
      if (b.count !== a.count) return b.count - a.count
      return (b.earnedAt || 0) - (a.earnedAt || 0)
    })

    return {
      success: true,
      data: {
        earners: earners,
        totalEarners: earners.length,
      },
    }
  } catch (err) {
    console.error('[getAchievementEarners]', err)
    return { success: false, message: err.message || '查询失败' }
  }
}

function formatDate(d) {
  if (!d) return ''
  // 服务器时区是 UTC+0，earnedAt 是数字型 timestamp (毫秒)
  // 转成北京时间（+8 小时）后再格式化日期字符串
  let ts
  if (d instanceof Date) {
    ts = d.getTime()
  } else if (typeof d === 'number') {
    ts = d
  } else {
    const parsed = new Date(d).getTime()
    if (isNaN(parsed)) return ''
    ts = parsed
  }
  if (!ts || ts < 1000000000000) return ''
  const bj = new Date(ts + 8 * 3600 * 1000)
  const y = bj.getUTCFullYear()
  const m = String(bj.getUTCMonth() + 1).padStart(2, '0')
  const day = String(bj.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}
