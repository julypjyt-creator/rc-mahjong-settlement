const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

/**
 * 最简版本 — 诊断用
 * 不做任何复杂查询，直接捞 confirmed/locked 记录并统计
 */
exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext()
  console.log('[getScatterData] START, OPENID:', OPENID)

  try {
    // Step 1: 查用户
    const t0 = Date.now()
    const userRes = await db.collection('users').where({ openid: OPENID }).get()
    console.log('[getScatterData] step1 users:', Date.now() - t0, 'ms, found:', userRes.data.length)
    if (userRes.data.length === 0) return { success: false, message: '用户不存在' }
    const userId = userRes.data[0]._id

    // Step 2: 单查 confirmed
    const t1 = Date.now()
    const confRes = await db.collection('hanchan_records')
      .where({ status: 'confirmed' })
      .field({ _id: true, roomId: true, calculatedScores: true })
      .limit(500)
      .get()
    console.log('[getScatterData] step2 confirmed:', Date.now() - t1, 'ms, found:', confRes.data.length)

    // Step 3: 单查 locked
    const t2 = Date.now()
    const lockRes = await db.collection('hanchan_records')
      .where({ status: 'locked' })
      .field({ _id: true, roomId: true, calculatedScores: true })
      .limit(500)
      .get()
    console.log('[getScatterData] step3 locked:', Date.now() - t2, 'ms, found:', lockRes.data.length)

    const allRecords = [...confRes.data, ...lockRes.data]
    console.log('[getScatterData] total records:', allRecords.length)

    // Step 4: 内存过滤 — 只保留包含当前用户的记录
    const myRecords = allRecords.filter(h => {
      const scores = h.calculatedScores || []
      return scores.some(s => s.userId === userId)
    })
    console.log('[getScatterData] step4 myRecords:', myRecords.length)

    if (myRecords.length === 0) {
      return { success: true, data: { points: [] } }
    }

    // Step 5: 聚合 pairwise
    const oppMap = {}
    const roomSet = new Set()

    for (const h of myRecords) {
      const scores = h.calculatedScores || []
      const myScore = (scores.find(s => s.userId === userId) || {}).calculatedScore || 0

      for (const s of scores) {
        if (s.userId === userId) continue
        if (!oppMap[s.userId]) {
          oppMap[s.userId] = { myScore: 0, oppScore: 0, games: 0, rooms: new Set() }
        }
        oppMap[s.userId].myScore += myScore
        oppMap[s.userId].oppScore += (s.calculatedScore || 0)
        oppMap[s.userId].games++
        oppMap[s.userId].rooms.add(h.roomId)
        roomSet.add(h.roomId)
      }
    }

    const oppIds = Object.keys(oppMap)

    // Step 6: 并行查对手资料
    const t3 = Date.now()
    const usersRes = await db.collection('users')
      .where({ _id: db.command.in(oppIds) })
      .field({ _id: true, nickname: true })
      .get()
    const nickMap = {}
    for (const u of usersRes.data) { nickMap[u._id] = u.nickname || '未知玩家' }
    console.log('[getScatterData] step5 users:', Date.now() - t3, 'ms')

    // Step 7: 组装
    const points = oppIds.map(oid => {
      const o = oppMap[oid]
      return {
        opponentId: oid,
        nickname: nickMap[oid] || '未知玩家',
        myScore: Number(o.myScore.toFixed(1)),
        opponentScore: Number(o.oppScore.toFixed(1)),
        games: o.games
      }
    })

    console.log('[getScatterData] DONE, total:', Date.now() - t0, 'ms, points:', points.length)
    return { success: true, data: { points } }

  } catch (e) {
    console.error('[getScatterData] CRASH:', e)
    return { success: false, message: e.message }
  }
}
