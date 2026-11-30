/**
 * getPlayerRecentRanks 云函数
 * 查询指定玩家最近 N 个半庄的顺位记录（默认 20）
 *
 * 参数：
 *   - nickname: 昵称（精确匹配）
 *   - limit: 返回最近多少条，默认 20，最大 100
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

exports.main = async (event) => {
  const { nickname, limit = 20 } = event

  if (!nickname) {
    return { success: false, message: '请提供 nickname 参数' }
  }

  const safeLimit = Math.min(Math.max(parseInt(limit) || 20, 1), 100)

  try {
    // 1. 按昵称查找用户
    const userRes = await db.collection('users')
      .where({ nickname })
      .limit(10)
      .get()

    const matchedUsers = userRes.data || []

    if (matchedUsers.length === 0) {
      return { success: false, message: `未找到昵称为"${nickname}"的用户` }
    }

    if (matchedUsers.length > 1) {
      return {
        success: false,
        message: `找到${matchedUsers.length}个同名用户，请提供更精确的昵称`,
        matchedUsers: matchedUsers.map(u => ({ id: u._id, nickname: u.nickname })),
      }
    }

    const targetUser = matchedUsers[0]
    const userId = targetUser._id

    // 2. 排除测试房间
    const testRoomsRes = await db.collection('rooms').where({ isTest: true }).field({ _id: true }).get()
    const testRoomIds = testRoomsRes.data.map(r => r._id)

    // 3. 查询该用户参与的最近 N 个已结算半庄（按 createdAt 降序）
    const whereCond = {
      'calculatedScores.userId': userId,
      status: _.in(['confirmed', 'locked']),
    }
    if (testRoomIds.length > 0) {
      whereCond.roomId = _.nin(testRoomIds)
    }

    const res = await db.collection('hanchan_records')
      .where(whereCond)
      .orderBy('createdAt', 'desc')
      .limit(safeLimit)
      .get()

    const allRecords = res.data || []

    if (allRecords.length === 0) {
      return {
        success: true,
        user: { id: userId, nickname: targetUser.nickname },
        totalGames: 0,
        ranks: [],
        message: '该用户暂无结算记录',
      }
    }

    // 按时间升序排列（前端从左到右展示时间线）
    allRecords.sort((a, b) => a.createdAt - b.createdAt)

    // 4. 批量收集 roomId / userId
    const roomIdSet = new Set()
    const allUserIdSet = new Set()
    for (const rec of allRecords) {
      if (rec.roomId) roomIdSet.add(rec.roomId)
      for (const s of (rec.calculatedScores || [])) {
        if (s.userId) allUserIdSet.add(s.userId)
      }
    }

    // 批量查房间码
    const roomMap = {}
    if (roomIdSet.size > 0) {
      const roomIds = [...roomIdSet]
      for (let i = 0; i < roomIds.length; i += 100) {
        const batch = roomIds.slice(i, i + 100)
        const roomRes = await db.collection('rooms')
          .where({ _id: _.in(batch) })
          .field({ _id: true, code: true })
          .get()
        for (const r of (roomRes.data || [])) {
          roomMap[r._id] = r.code
        }
      }
    }

    // 批量查用户昵称
    const userMap = {}
    if (allUserIdSet.size > 0) {
      const uids = [...allUserIdSet]
      for (let i = 0; i < uids.length; i += 100) {
        const batch = uids.slice(i, i + 100)
        const uRes = await db.collection('users')
          .where({ _id: _.in(batch) })
          .field({ _id: true, nickname: true })
          .get()
        for (const u of (uRes.data || [])) {
          userMap[u._id] = u.nickname
        }
      }
    }

    // 5. 提取每场半庄的顺位和分数
    const rankHistory = []
    for (const rec of allRecords) {
      const scores = rec.calculatedScores || []
      const selfScore = scores.find(s => s.userId === userId)
      if (selfScore && selfScore.rank !== undefined) {
        const otherPlayers = scores
          .filter(s => s.userId !== userId)
          .map(s => ({
            userId: s.userId,
            nickname: userMap[s.userId] || '(未知)',
            rank: s.rank,
            finalPoint: s.finalPoint || 0,
            calculatedScore: s.calculatedScore || 0,
          }))
          .sort((a, b) => a.rank - b.rank)

        rankHistory.push({
          hanchanId: rec._id,
          roomId: rec.roomId,
          roomCode: roomMap[rec.roomId] || null,
          rank: selfScore.rank,
          finalPoint: selfScore.finalPoint || 0,
          calculatedScore: selfScore.calculatedScore || 0,
          seat: selfScore.seat,
          limitTag: selfScore.limitTag || 'none',
          confirmedAt: rec.confirmedAt || rec.createdAt,
          otherPlayers,
        })
      }
    }

    // 6. 统计顺位分布
    const rankCount = { 1: 0, 2: 0, 3: 0, 4: 0 }
    for (const r of rankHistory) {
      rankCount[r.rank] = (rankCount[r.rank] || 0) + 1
    }

    // 7. 分析连续非1位记录
    let maxNo1Streak = 0
    let tempStreak = 0
    const streaks = []

    for (let i = 0; i < rankHistory.length; i++) {
      if (rankHistory[i].rank !== 1) {
        tempStreak++
        if (tempStreak > maxNo1Streak) maxNo1Streak = tempStreak
      } else {
        if (tempStreak > 0) {
          streaks.push({ startIndex: i - tempStreak, endIndex: i - 1, length: tempStreak })
        }
        tempStreak = 0
      }
    }
    if (tempStreak > 0) {
      streaks.push({ startIndex: rankHistory.length - tempStreak, endIndex: rankHistory.length - 1, length: tempStreak })
    }

    const currentNo1Streak = tempStreak

    return {
      success: true,
      user: { id: userId, nickname: targetUser.nickname },
      totalGames: rankHistory.length,
      rankCount,
      maxNo1Streak,
      currentNo1Streak,
      no1Streaks: streaks.sort((a, b) => b.length - a.length),
      ranks: rankHistory,
    }
  } catch (err) {
    console.error('[getPlayerRecentRanks]', err)
    return { success: false, message: err.message }
  }
}
