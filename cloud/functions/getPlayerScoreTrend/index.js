/**
 * getPlayerScoreTrend 云函数
 * 查询某用户综点（calculatedScore + 房间 bonus）随时间的累积趋势
 *
 * 综点计算逻辑与 getRanking 一致：
 *   每场半庄的 calculatedScore + 每房间 bonusValues[uid] * bonusRate（每房间只计一次）
 *
 * 参数：
 *   - nickname: 昵称（精确匹配）
 *   - compact:  true 时只返回 [date, score, rank] 三字段数组，大幅减小输出体积
 *
 * 返回：
 *   - trendData: 紧凑格式 [[date, cumulativeScore, rank], ...]（compact=true）
 *   - trendData: [{ date, cumulativeScore, hanchanScore, bonusAdded, rank, ... }]（compact=false）
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

function formatDate(ts) {
  if (!ts) return ''
  var d = new Date(ts + 8 * 3600 * 1000)
  var y = d.getUTCFullYear()
  var m = String(d.getUTCMonth() + 1).padStart(2, '0')
  var day = String(d.getUTCDate()).padStart(2, '0')
  return y + '-' + m + '-' + day
}

exports.main = async (event, context) => {
  const { nickname, compact } = event

  if (!nickname) {
    return { success: false, message: '请提供 nickname 参数' }
  }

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

    // 3. 分页查询该用户参与的所有已结算半庄记录（按 confirmedAt 升序）
    const LIMIT = 100
    let allRecords = []
    let lastCreatedAt = null

    while (true) {
      const whereCond = {
        'calculatedScores.userId': userId,
        status: _.in(['confirmed', 'locked']),
      }
      if (testRoomIds.length > 0) {
        whereCond.roomId = _.nin(testRoomIds)
      }
      if (lastCreatedAt !== null) {
        whereCond.createdAt = _.gt(lastCreatedAt)
      }

      const res = await db.collection('hanchan_records')
        .where(whereCond)
        .orderBy('createdAt', 'asc')
        .limit(LIMIT)
        .get()

      if (!res.data || res.data.length === 0) break

      allRecords = allRecords.concat(res.data)

      if (res.data.length < LIMIT) break
      lastCreatedAt = res.data[res.data.length - 1].createdAt
    }

    if (allRecords.length === 0) {
      return {
        success: true,
        user: { id: userId, nickname: targetUser.nickname },
        totalGames: 0,
        trendData: [],
        message: '该用户暂无结算记录',
      }
    }

    // 4. 收集所有涉及的 roomId，批量查询房间的 bonusValues 和 bonusRate
    const roomIdSet = new Set()
    for (const rec of allRecords) {
      if (rec.roomId) roomIdSet.add(rec.roomId)
    }

    const roomMap = {}
    if (roomIdSet.size > 0) {
      const roomIds = [...roomIdSet]
      for (let i = 0; i < roomIds.length; i += 100) {
        const batch = roomIds.slice(i, i + 100)
        const roomRes = await db.collection('rooms')
          .where({ _id: _.in(batch) })
          .field({ _id: true, bonusValues: true, rules: true })
          .get()
        for (const r of (roomRes.data || [])) {
          roomMap[r._id] = r
        }
      }
    }

    // 5. 按 confirmedAt 升序排序记录，计算累积综点
    //    综点 = calculatedScore + 房间 bonus（每房间只加一次）
    allRecords.sort((a, b) => (a.confirmedAt || a.createdAt) - (b.confirmedAt || b.createdAt))

    const roomDoneSet = new Set() // 记录已加过 bonus 的房间
    let cumulativeScore = 0
    const trendData = []

    for (const rec of allRecords) {
      const scores = rec.calculatedScores || []
      const selfScore = scores.find(s => s.userId === userId)

      if (!selfScore) continue

      // 该场半庄的 calculatedScore
      const hanchanScore = selfScore.calculatedScore || 0
      cumulativeScore += hanchanScore

      // 房间 bonus（每房间只加一次）
      let bonusAdded = 0
      const roomIdStr = String(rec.roomId || '')
      const bonusKey = userId + '_' + roomIdStr

      if (!roomDoneSet.has(bonusKey)) {
        const room = roomMap[roomIdStr]
        const bonusRate = (room && room.rules && room.rules.bonus) || 0
        const bonusValues = (room && room.bonusValues) || {}
        if (bonusValues[userId] !== undefined) {
          bonusAdded = (bonusValues[userId] || 0) * bonusRate
          cumulativeScore += bonusAdded
        }
        roomDoneSet.add(bonusKey)
      }

      // 紧凑模式：只返回 [date, cumulativeScore, rank]
      if (compact) {
        trendData.push([formatDate(rec.confirmedAt || rec.createdAt), Number(cumulativeScore.toFixed(1)), selfScore.rank])
      } else {
        trendData.push({
          date: formatDate(rec.confirmedAt || rec.createdAt),
          cumulativeScore: Number(cumulativeScore.toFixed(1)),
          hanchanScore: Number(hanchanScore.toFixed(1)),
          bonusAdded: Number(bonusAdded.toFixed(1)),
          rank: selfScore.rank,
          finalPoint: selfScore.finalPoint || 0,
          hanchanId: rec._id,
          confirmedAt: rec.confirmedAt || rec.createdAt,
        })
      }
    }

    return {
      success: true,
      totalGames: trendData.length,
      finalCumulativeScore: Number(cumulativeScore.toFixed(1)),
      trendData,
    }
  } catch (err) {
    console.error('[getPlayerScoreTrend]', err)
    return { success: false, message: err.message }
  }
}
