/**
 * getHandSubmissions 云函数
 * 小游戏 — 获取用户和牌提交记录
 *
 * 返回：
 *   submissions: [{ _id, tiles, totalCount, status, submittedAt, submittedAtStr, reviewNote }]
 *   totalCount: 总提交次数
 */

const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

exports.main = async () => {
  const { OPENID } = cloud.getWXContext()

  // ① 获取 userId
  let userId
  try {
    const userRes = await db.collection('users').where({ openid: OPENID }).limit(1).get()
    if (userRes.data.length === 0) {
      const userRes2 = await db.collection('users').where({ _openid: OPENID }).limit(1).get()
      if (userRes2.data.length === 0) {
        return { success: false, message: '用户不存在' }
      }
      userId = userRes2.data[0]._id
    } else {
      userId = userRes.data[0]._id
    }
  } catch (err) {
    console.error('[getHandSubmissions] getUser error:', err)
    return { success: false, message: '获取用户信息失败' }
  }

  try {
    // ② 确保集合存在
    try { await db.createCollection('tile_hand_submissions') } catch (e) { /* 已存在 */ }

    // ③ 查询所有提交记录（按时间倒序）
    const allSubs = []
    let offset = 0
    const batchSize = 100
    while (true) {
      const batch = await db.collection('tile_hand_submissions')
        .where({ userId })
        .orderBy('submittedAt', 'desc')
        .skip(offset)
        .limit(batchSize)
        .get()
      allSubs.push(...batch.data)
      if (batch.data.length < batchSize) break
      offset += batchSize
    }

    // ④ 统计
    const pendingCount = allSubs.filter(s => s.status === 'pending').length
    const approvedCount = allSubs.filter(s => s.status === 'approved').length
    const rejectedCount = allSubs.filter(s => s.status === 'rejected').length

    return {
      success: true,
      submissions: allSubs,
      totalCount: allSubs.length,
      pendingCount,
      approvedCount,
      rejectedCount,
    }
  } catch (err) {
    console.error('[getHandSubmissions] error:', err)
    return { success: false, message: err.message }
  }
}
