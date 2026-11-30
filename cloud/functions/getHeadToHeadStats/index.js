/**
 * getHeadToHeadStats 云函数
 * 导出所有玩家两两之间的对战综点矩阵（供 HTML 可视化）
 * - 排除测试房间，仅统计 status 为 confirmed/locked 的半庄
 * - 综点 = calculatedScore + 房间 bonus（与 getRanking / getOpponentStats 口径完全一致）
 * - 每个 pair (a, b)：sa = a 对战 b 时 a 的累计综点，sb = b 的累计综点，games = 同场半庄数
 * - bonus 按房间维度每对对手只加一次（与 getOpponentStats 房间级 bonus 口径一致）
 * - players 附带 games / totalScore（getRanking 口径的综点合计，用于和综点榜交叉校验）
 *
 * v2 修正（2026-09-17）：
 *   1. roomId / userId 统一 String() 转换 —— 与 getRanking 完全对齐，
 *      避免 ObjectId 与 string 类型不匹配导致房间查不到、bonus 整体丢失
 *   2. 房间查询分页（每页 1000）—— 云函数 .get() 默认只返回 100 条，
 *      房间数 >100 时旧写法会静默丢失部分房间的 bonus
 *
 * 参数 event:
 *   action = 'export'  （默认）把完整结果写入数据库集合 h2h_export 的 'latest' 文档，
 *                       返回值只给摘要，彻底绕开控制台返回结果截断
 *   action = 'compact' 返回紧凑格式（players 全称 + pairs 用数组索引），体积约为完整格式的 1/3
 *   action = 'full'    返回完整 JSON（数据量小的时候用）
 *   collection         自定义写入集合名（默认 h2h_export）
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

const DEFAULT_COLLECTION = 'h2h_export'

exports.main = async (event, context) => {
  const evt = event || {}
  const action = evt.action || 'export'
  const collectionName = evt.collection || DEFAULT_COLLECTION
  try {
    // 1. 排除测试房间
    const testRoomsRes = await db.collection('rooms').where({ isTest: true }).field({ _id: true }).get()
    const testRoomIds = testRoomsRes.data.map(r => String(r._id))

    // 2. 分页拉取所有已结算半庄
    const whereCond = {
      status: db.command.in(['confirmed', 'locked'])
    }
    if (testRoomIds.length > 0) {
      whereCond.roomId = db.command.nin(testRoomIds)
    }

    const allHanchans = []
    let offset = 0
    const pageSize = 500
    while (true) {
      const pageRes = await db
        .collection('hanchan_records')
        .where(whereCond)
        .orderBy('confirmedAt', 'desc')
        .skip(offset)
        .limit(pageSize)
        .get()
      const pageData = pageRes.data
      if (pageData.length === 0) break
      allHanchans.push(...pageData)
      if (pageData.length < pageSize) break
      offset += pageSize
      if (offset > 5000) break
    }

    if (allHanchans.length === 0) {
      return { success: true, data: { players: [], pairs: [] } }
    }

    // 3. 按 roomId 分组（统一 String key，与 getRanking 对齐）
    const hanchanByRoom = {}
    for (const h of allHanchans) {
      const rid = String(h.roomId || '')
      if (!rid) continue
      if (!hanchanByRoom[rid]) hanchanByRoom[rid] = []
      hanchanByRoom[rid].push(h)
    }
    const roomIds = Object.keys(hanchanByRoom)

    // 4. 批量查房间（分页防 >100 截断；统一 String key）
    const roomMap = {}
    {
      const ROOM_PAGE = 1000
      for (let roff = 0; roff < roomIds.length; roff += ROOM_PAGE) {
        const roomsRes = await db.collection('rooms')
          .where({ _id: db.command.in(roomIds.slice(roff, roff + ROOM_PAGE)) })
          .field({ _id: true, bonusValues: true, rules: true })
          .limit(ROOM_PAGE)
          .get()
        for (const r of roomsRes.data) {
          roomMap[String(r._id)] = r
        }
      }
    }

    // 5. 聚合 pair 数据 + 每人综点合计（getRanking 口径）
    // pairKey = 小id + '|' + 大id；uid 统一 String()
    const pairMap = {}
    const ensurePair = (ua, ub) => {
      const key = ua < ub ? ua + '|' + ub : ub + '|' + ua
      if (!pairMap[key]) {
        pairMap[key] = { a: key.split('|')[0], b: key.split('|')[1], sa: 0, sb: 0, games: 0 }
      }
      return pairMap[key]
    }
    // getRanking 口径：每人综点 = Σ calculatedScore + 每房间一次 bonusValues×bonusRate
    const userTotalMap = {}   // uid -> { score, games }
    const roomDoneBonus = {}  // uid_roomId -> true（每房间每人只加一次 bonus）

    for (const roomId of roomIds) {
      const room = roomMap[roomId]
      const bonusRate = (room && room.rules && room.rules.bonus) || 0
      const bonusValues = (room && room.bonusValues) || {}
      const hanchans = hanchanByRoom[roomId] || []

      // 半庄级别：每场对局中每对玩家累计 calculatedScore
      const roomPairSet = new Set()

      for (const h of hanchans) {
        if (!h.calculatedScores) continue
        const scores = h.calculatedScores

        // getRanking 口径综点合计
        for (const cs of scores) {
          const uid = String(cs.userId || '')
          if (!uid) continue
          if (!userTotalMap[uid]) userTotalMap[uid] = { score: 0, games: 0 }
          userTotalMap[uid].score += cs.calculatedScore || 0
          userTotalMap[uid].games += 1
          if (bonusValues[uid] !== undefined) {
            const bkey = uid + '_' + roomId
            if (!roomDoneBonus[bkey]) {
              userTotalMap[uid].score += (bonusValues[uid] || 0) * bonusRate
              roomDoneBonus[bkey] = true
            }
          }
        }

        for (let i = 0; i < scores.length; i++) {
          for (let j = i + 1; j < scores.length; j++) {
            const ua = String(scores[i].userId || '')
            const ub = String(scores[j].userId || '')
            if (!ua || !ub || ua === ub) continue
            const pair = ensurePair(ua, ub)
            pair.games++
            if (ua === pair.a) {
              pair.sa += scores[i].calculatedScore || 0
              pair.sb += scores[j].calculatedScore || 0
            } else {
              pair.sb += scores[i].calculatedScore || 0
              pair.sa += scores[j].calculatedScore || 0
            }
            roomPairSet.add(pair)
          }
        }
      }

      // 房间级别 bonus：每对对手各加一次自己的 bonus（bonusValues key 为字符串）
      if (bonusRate !== 0) {
        for (const pair of roomPairSet) {
          pair.sa += (bonusValues[pair.a] || 0) * bonusRate
          pair.sb += (bonusValues[pair.b] || 0) * bonusRate
        }
      }
    }

    // 6. 查所有涉及用户的昵称
    const userIds = new Set()
    for (const pair of Object.values(pairMap)) {
      userIds.add(pair.a)
      userIds.add(pair.b)
    }
    for (const uid of Object.keys(userTotalMap)) userIds.add(uid)
    const profileRes = await db.collection('users')
      .where({ _id: db.command.in(Array.from(userIds)) })
      .field({ nickname: true })
      .get()
    const nicknameMap = {}
    for (const p of profileRes.data) {
      nicknameMap[String(p._id)] = p.nickname || '未知'
    }

    // 7. 输出
    const players = Array.from(userIds).map(uid => {
      const t = userTotalMap[uid] || {}
      return {
        userId: uid,
        nickname: nicknameMap[uid] || '未知',
        games: t.games || 0,
        // getRanking 口径综点合计，用于和综点榜交叉校验
        totalScore: parseFloat((t.score || 0).toFixed(1))
      }
    }).sort((x, y) => x.nickname.localeCompare(y.nickname, 'zh'))

    const pairs = Object.values(pairMap).map(p => ({
      a: p.a,
      b: p.b,
      sa: parseFloat(p.sa.toFixed(1)),
      sb: parseFloat(p.sb.toFixed(1)),
      games: p.games
    }))

    const payload = {
      version: 2,
      generatedAt: Date.now(),
      generatedAtStr: formatBJ(Date.now()),
      totalHanchans: allHanchans.length,
      totalPlayers: players.length,
      totalPairs: pairs.length,
      // 诊断用：房间总数（>100 时说明老代码的 .get() 有截断风险）+ 设置了 bonus 的房间数
      totalRooms: roomIds.length,
      roomsWithBonus: Object.keys(roomMap).filter(k => {
        const bv = (roomMap[k] && roomMap[k].bonusValues) || {}
        return Object.keys(bv).length > 0
      }).length,
      players,
      pairs
    }

    // ===== 模式 1：写入数据库（推荐，控制台可导出文件，不受返回长度限制）=====
    if (action === 'export') {
      await ensureCollection(collectionName)
      await db.collection(collectionName).doc('latest').set({ data: payload })
      // 只返回摘要 + 少量样本，保证返回体很小不截断
      return {
        success: true,
        action: 'export',
        collection: collectionName,
        docId: 'latest',
        message: '完整数据已写入 ' + collectionName + '/latest，请到「数据库」面板导出',
        summary: {
          totalHanchans: payload.totalHanchans,
          totalPlayers: payload.totalPlayers,
          totalPairs: payload.totalPairs,
          generatedAtStr: payload.generatedAtStr
        },
        playersSample: players.slice(0, 20),
        pairsSample: pairs.slice(0, 3)
      }
    }

    // ===== 模式 2：紧凑格式（players 用昵称数组，pairs 用索引数组）=====
    if (action === 'compact') {
      const idx = {}
      players.forEach((p, i) => { idx[p.userId] = i })
      return {
        success: true,
        action: 'compact',
        data: {
          generatedAtStr: payload.generatedAtStr,
          totalHanchans: payload.totalHanchans,
          players,
          // [ai, bi, sa, sb, games] —— ai/bi 为 players 数组下标
          p: pairs.map(x => [idx[x.a], idx[x.b], x.sa, x.sb, x.games])
        }
      }
    }

    // ===== 模式 3：完整格式 =====
    return { success: true, action: 'full', data: payload }
  } catch (err) {
    console.error('[getHeadToHeadStats]', err)
    return { success: false, message: err.message || '获取对战矩阵失败' }
  }
}

/** 集合不存在时自动创建（已存在则忽略错误） */
async function ensureCollection(name) {
  try {
    await db.createCollection(name)
  } catch (e) {
    // -501001 / 已存在：忽略
  }
}

/** 北京时间字符串 */
function formatBJ(ts) {
  const d = new Date(ts + 8 * 3600 * 1000)
  const p = n => String(n).padStart(2, '0')
  return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate()) +
    ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes())
}
