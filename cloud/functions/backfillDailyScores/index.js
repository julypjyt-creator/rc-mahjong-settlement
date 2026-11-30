/**
 * backfillDailyScores 云函数
 * 回填 user_daily_scores 集合：每个用户每天（有对局的日子）的综点统计
 *
 * 集合结构 user_daily_scores:
 *   userId          用户 _id
 *   nickname        昵称（方便查询）
 *   date            YYYY-MM-DD（北京时间）
 *   cumulativeScore 累积综点（截至当天，含房间 bonus）
 *   dailyScore      当天新增综点（该日所有 calculatedScore + 当天新出现的房间 bonus）
 *   gamesOnDay      当天半庄数
 *   totalGames      截至当天总半庄数
 *   updatedAt       更新时间戳
 *
 * 参数:
 *   dryRun: true 时只计算不写入，返回统计信息（默认 false）
 *
 * 综点计算逻辑与 getRanking 一致：
 *   calculatedScore + bonusValues[uid] * bonusRate（每房间只计一次）
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

function formatDate(ts) {
  var d = new Date(ts + 8 * 3600 * 1000)
  var y = d.getUTCFullYear()
  var m = String(d.getUTCMonth() + 1).padStart(2, '0')
  var day = String(d.getUTCDate()).padStart(2, '0')
  return y + '-' + m + '-' + day
}

exports.main = async (event, context) => {
  var dryRun = event.dryRun === true

  try {
    // 1. 排除测试房间
    var testRoomsRes = await db.collection('rooms').where({ isTest: true }).field({ _id: true }).get()
    var testRoomIds = testRoomsRes.data.map(function(r) { return r._id })

    // 2. 分页获取所有 confirmed/locked 半庄（按 confirmedAt 升序）
    var hanchans = []
    var offset = 0
    var pageSize = 500
    while (true) {
      var whereCond = { status: _.in(['confirmed', 'locked']) }
      if (testRoomIds.length > 0) {
        whereCond.roomId = _.nin(testRoomIds)
      }
      var pageRes = await db.collection('hanchan_records')
        .where(whereCond)
        .orderBy('confirmedAt', 'asc')
        .skip(offset)
        .limit(pageSize)
        .get()
      if (!pageRes.data || pageRes.data.length === 0) break
      hanchans.push.apply(hanchans, pageRes.data)
      if (pageRes.data.length < pageSize) break
      offset += pageSize
      if (offset > 5000) break
    }

    if (hanchans.length === 0) {
      return { success: true, message: '无已结算半庄', totalHanchans: 0 }
    }

    // 3. 收集所有 roomId，批量查询房间 bonus
    var roomIdSet = new Set()
    var allUserIdSet = new Set()
    for (var i = 0; i < hanchans.length; i++) {
      var h = hanchans[i]
      if (h.roomId) roomIdSet.add(h.roomId)
      var scores = h.calculatedScores || []
      for (var j = 0; j < scores.length; j++) {
        if (scores[j].userId) allUserIdSet.add(scores[j].userId)
      }
    }

    var roomMap = {}
    var roomIds = Array.from(roomIdSet)
    for (var ri = 0; ri < roomIds.length; ri += 100) {
      var batch = roomIds.slice(ri, ri + 100)
      var roomRes = await db.collection('rooms')
        .where({ _id: _.in(batch) })
        .field({ _id: true, bonusValues: true, rules: true })
        .get()
      for (var rk = 0; rk < roomRes.data.length; rk++) {
        roomMap[roomRes.data[rk]._id] = roomRes.data[rk]
      }
    }

    // 4. 批量查用户昵称
    var userMap = {}
    var uids = Array.from(allUserIdSet)
    for (var ui = 0; ui < uids.length; ui += 100) {
      var ubatch = uids.slice(ui, ui + 100)
      var uRes = await db.collection('users')
        .where({ _id: _.in(ubatch) })
        .field({ _id: true, nickname: true })
        .get()
      for (var uk = 0; uk < uRes.data.length; uk++) {
        userMap[uRes.data[uk]._id] = uRes.data[uk].nickname || ''
      }
    }

    // 5. 遍历半庄，按用户按天累积
    //    userAcc[uid] = { totalScore, totalGames, roomDoneSet, dailyMap: { date: { score, games } } }
    var userAcc = {}

    for (var hi = 0; hi < hanchans.length; hi++) {
      var hanchan = hanchans[hi]
      var hDate = formatDate(hanchan.confirmedAt || hanchan.createdAt)
      var roomIdStr = String(hanchan.roomId || '')
      var room = roomMap[roomIdStr] || {}
      var bonusRate = (room.rules && room.rules.bonus) || 0
      var bonusValues = room.bonusValues || {}

      var cs = hanchan.calculatedScores || []
      for (var ci = 0; ci < cs.length; ci++) {
        var s = cs[ci]
        if (!s.userId) continue
        var uid = String(s.userId)

        if (!userAcc[uid]) {
          userAcc[uid] = {
            totalScore: 0,
            totalGames: 0,
            roomDoneSet: new Set(),
            dailyMap: {},
          }
        }

        var acc = userAcc[uid]
        var hScore = s.calculatedScore || 0
        acc.totalScore += hScore
        acc.totalGames += 1

        // 房间 bonus（每房间只加一次）
        var bonusKey = uid + '_' + roomIdStr
        var bonusAdded = 0
        if (!acc.roomDoneSet.has(bonusKey) && bonusValues[uid] !== undefined) {
          bonusAdded = (bonusValues[uid] || 0) * bonusRate
          acc.totalScore += bonusAdded
          acc.roomDoneSet.add(bonusKey)
        }

        // 累到当天
        if (!acc.dailyMap[hDate]) {
          acc.dailyMap[hDate] = { score: 0, games: 0 }
        }
        acc.dailyMap[hDate].score += hScore + bonusAdded
        acc.dailyMap[hDate].games += 1
      }
    }

    // 6. 生成写入记录：每个用户每天一条
    //    cumulativeScore = 截至当天的累积值
    var writeRecords = []
    var userIds = Object.keys(userAcc)

    for (var wi = 0; wi < userIds.length; wi++) {
      var uid = userIds[wi]
      var acc = userAcc[uid]
      var nickname = userMap[uid] || ''
      var dates = Object.keys(acc.dailyMap).sort()
      var cumScore = 0
      var cumGames = 0

      for (var di = 0; di < dates.length; di++) {
        var d = dates[di]
        var dayInfo = acc.dailyMap[d]
        cumScore += dayInfo.score
        cumGames += dayInfo.games

        writeRecords.push({
          userId: uid,
          nickname: nickname,
          date: d,
          cumulativeScore: Number(cumScore.toFixed(1)),
          dailyScore: Number(dayInfo.score.toFixed(1)),
          gamesOnDay: dayInfo.games,
          totalGames: cumGames,
          updatedAt: Date.now(),
        })
      }
    }

    // 7. 写入或返回
    if (dryRun) {
      return {
        success: true,
        dryRun: true,
        totalHanchans: hanchans.length,
        totalUsers: userIds.length,
        totalRecords: writeRecords.length,
        sample: writeRecords.slice(0, 5),
      }
    }

    // 确保集合存在
    try {
      await db.createCollection('user_daily_scores')
    } catch (createErr) {
      // 集合已存在时会报错，跳过
      console.log('[backfillDailyScores] createCollection:', createErr.message)
    }

    // 先清除旧数据（集合不存在时跳过）
    var oldCount = 0
    try {
      var deleteOffset = 0
      var deletePageSize = 500
      while (true) {
        var oldRes = await db.collection('user_daily_scores')
          .skip(deleteOffset)
          .limit(deletePageSize)
          .field({ _id: true })
          .get()
        if (!oldRes.data || oldRes.data.length === 0) break
        oldCount += oldRes.data.length
        for (var oi = 0; oi < oldRes.data.length; oi++) {
          await db.collection('user_daily_scores').doc(oldRes.data[oi]._id).remove()
        }
        if (oldRes.data.length < deletePageSize) break
        deleteOffset += deletePageSize
      }
    } catch (delErr) {
      // 集合不存在（首次运行），跳过删除
      console.log('[backfillDailyScores] 跳过删除旧数据，集合可能不存在:', delErr.message)
    }

    // 批量写入新数据
    var written = 0
    for (var wr = 0; wr < writeRecords.length; wr += 20) {
      var wbatch = writeRecords.slice(wr, wr + 20)
      // 云数据库 add 一次最多 20 条
      var addRes = await db.collection('user_daily_scores').add({ data: wbatch })
      written += wbatch.length
    }

    return {
      success: true,
      totalHanchans: hanchans.length,
      totalUsers: userIds.length,
      totalRecords: written,
      oldRecordsDeleted: oldCount,
    }
  } catch (err) {
    console.error('[backfillDailyScores]', err)
    return { success: false, message: err.message }
  }
}
