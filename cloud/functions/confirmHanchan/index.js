const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

/** 排名映射：1-4 → rules.rankPoint1-4 */
const RANK_POINT_KEY = { 1: 'rankPoint1', 2: 'rankPoint2', 3: 'rankPoint3', 4: 'rankPoint4' }

/** 单局分数达标线：≥ 50000 分派发 1 次小游戏抽奖次数 */
const TILE_DRAW_BIG_SCORE = 50000
const TILE_DRAW_REASON = '单局超过5w分'

/**
 * 单局 ≥5w 分自动派发小游戏抽奖次数（每人 1 次）
 * 幂等保障：hanchan.tileDrawGrantedAt 已有值则跳过；本函数只在 inputting→confirmed 时执行一次
 * @returns {Array} [{ userId, nickname, finalPoint }]
 */
async function grantTileDrawsForBigScore({ room, hanchan, calculatedScores }) {
  try {
    // 测试房不派发，避免滥刷
    if (room && room.isTest === true) return []
    // 已派发过 → 跳过（防重复补发）
    if (hanchan && hanchan.tileDrawGrantedAt) return []

    const winners = (calculatedScores || []).filter(
      (s) => s && s.userId && (s.finalPoint || 0) >= TILE_DRAW_BIG_SCORE
    )
    if (winners.length === 0) return []

    try { await db.createCollection('tile_draw_quota') } catch (e) { /* 已存在 */ }

    const grantedAt = Date.now()
    const granted = []

    for (const w of winners) {
      const entry = {
        grantedAt,
        amount: 1,
        reason: TILE_DRAW_REASON,
        grantedBy: 'auto:bigScore',
        hanchanId: hanchan._id,
        roomId: room._id,
        finalPoint: w.finalPoint,
      }

      const quotaRes = await db.collection('tile_draw_quota')
        .where({ userId: w.userId })
        .limit(1)
        .get()

      if (quotaRes.data.length > 0) {
        await db.collection('tile_draw_quota').doc(quotaRes.data[0]._id).update({
          data: {
            remaining: _.inc(1),
            totalGranted: _.inc(1),
            grantHistory: _.push(entry),
            updatedAt: db.serverDate(),
          },
        })
      } else {
        await db.collection('tile_draw_quota').add({
          data: {
            userId: w.userId,
            remaining: 1,
            totalGranted: 1,
            grantHistory: [entry],
            createdAt: db.serverDate(),
            updatedAt: db.serverDate(),
          },
        })
      }
      granted.push({ userId: w.userId, finalPoint: w.finalPoint })
    }

    // 回写标记，防止重复派发
    await db.collection('hanchan_records').doc(hanchan._id).update({
      data: {
        tileDrawGrantedAt: grantedAt,
        tileDrawGrantedCount: granted.length,
        updatedAt: Date.now(),
      },
    })

    // 补昵称（仅用于前端提示）
    try {
      const userRes = await db.collection('users')
        .where({ _id: _.in(granted.map(g => g.userId)) })
        .field({ _id: true, nickname: true })
        .get()
      const nameMap = {}
      userRes.data.forEach(u => { nameMap[u._id] = u.nickname || '' })
      granted.forEach(g => { g.nickname = nameMap[g.userId] || '' })
    } catch (e) { /* 昵称失败不影响派发 */ }

    return granted
  } catch (err) {
    // 派发失败不能影响结算本身
    console.error('[confirmHanchan] grantTileDraws error:', err)
    return []
  }
}

exports.main = async (event, context) => {
  const wxContext = cloud.getWXContext()
  const OPENID = wxContext.OPENID
  const { roomId } = event

  if (!roomId) {
    return { success: false, message: '缺少房间 ID' }
  }

  try {
    // 0. 通过 OPENID 查出用户 _id（memberUserIds 存的是 _id 不是 OPENID）
    const userRes = await db.collection('users').where({ _openid: OPENID }).get()
    if (!userRes.data || userRes.data.length === 0) {
      return { success: false, message: '用户不存在' }
    }
    const userId = userRes.data[0]._id

    // 1. 获取房间 + 当前半庄
    const [roomRes, hanchanRes] = await Promise.all([
      db.collection('rooms').doc(roomId).get(),
      db.collection('hanchan_records').where({
        roomId,
        status: 'inputting',
      }).orderBy('createdAt', 'asc').limit(10).get(),
    ])

    if (!roomRes.data) {
      return { success: false, message: '房间不存在' }
    }
    const room = roomRes.data

    if (room.status !== 'active') {
      return { success: false, message: '房间已解散，无法结算' }
    }

    // 校验当前用户是房间成员
    const memberUserIds = room.memberUserIds || []
    if (!memberUserIds.includes(userId)) {
      return { success: false, message: '你不是该房间的成员' }
    }

    if (!hanchanRes.data || hanchanRes.data.length === 0) {
      return { success: false, message: '没有待结算的半庄记录' }
    }

    // 多条 inputting（历史竞态脏数据）：优先结算已有人提交的那条，其次最早创建
    let hanchan = hanchanRes.data[0]
    if (hanchanRes.data.length > 1) {
      hanchan = hanchanRes.data.reduce((best, cur) => {
        const bestN = (best.inputs || []).filter(i => i.submittedAt).length
        const curN = (cur.inputs || []).filter(i => i.submittedAt).length
        return curN > bestN ? cur : best
      }, hanchanRes.data[0])
    }
    const inputs = hanchan.inputs || []
    const rules = room.rules || {}

    // 2. 校验：4 人全部提交
    const submitted = inputs.filter((i) => i.seat && i.finalPoint !== undefined && i.submittedAt)
    if (submitted.length !== 4) {
      return { success: false, message: `仅有 ${submitted.length}/4 人提交，无法结算` }
    }

    // 3. 校验：四座各一人
    const seats = submitted.map((i) => i.seat)
    if (new Set(seats).size !== 4) {
      const validationErrors = ['座位冲突：四人座位必须各不同（東南西北各一人）']
      await db.collection('hanchan_records').doc(hanchan._id).update({
        data: { validationErrors, updatedAt: Date.now() },
      })
      return { success: false, message: '座位冲突：四人座位未覆盖東南西北各一人' }
    }

    // 4. 校验：总分 = totalPoint
    const sum = submitted.reduce((acc, i) => acc + (i.finalPoint || 0), 0)
    const totalPoint = rules.totalPoint || 100000
    if (sum !== totalPoint) {
      const validationErrors = [`总分不符：四人合计 ${sum}，应为 ${totalPoint}（差 ${sum - totalPoint} 分）`]
      await db.collection('hanchan_records').doc(hanchan._id).update({
        data: { validationErrors, updatedAt: Date.now() },
      })
      return { success: false, message: `总分未通过：${sum} ≠ ${totalPoint}` }
    }

    // 5. 排名：按 finalPoint 降序，处理同分顺位规则
    const basePoint = totalPoint / 4
    const multiplier = rules.multiplier || 2
    const seatBreakTie = rules.seatBreakTie === true

    /**
     * 对同分者分配折顺位分
     * @param {Array} group - 同分玩家数组（已按 finalPoint 降序）
     * @param {Array<number>} rankPointList - 原始顺位分 [rp1, rp2, rp3, rp4]
     * @param {number} startRank - 当前起始顺位（1-based）
     * @returns {Array} [{ userId, seat, finalPoint, rank, rankPoint, ... }]
     */
    function assignTiedRanks(group, rankPointList, startRank) {
      const len = group.length
      // 共享顺位：顺位分取平均
      const avgRankPoint =
        rankPointList.slice(startRank - 1, startRank - 1 + len)
          .reduce((a, b) => a + b, 0) / len
      return group.map((input, i) => ({
        userId: input.userId,
        seat: input.seat,
        finalPoint: input.finalPoint || 0,
        rank: startRank, // 共享顺位显示为同一位
        rankPoint: avgRankPoint,
        pointDiff: (input.finalPoint || 0) - basePoint,
        multiplier,
        calculatedScore: (avgRankPoint + (input.finalPoint || 0) - basePoint) / 1000 * multiplier,
        limitTag: input.limitTag || 'none',
      }))
    }

    /**
     * 按座位顺序排序同分者（seatBreakTie=true 时使用）
     */
    const SEAT_ORDER = { east: 0, south: 1, west: 2, north: 3 }
    function sortBySeat(inputs) {
      return [...inputs].sort((a, b) => SEAT_ORDER[a.seat] - SEAT_ORDER[b.seat])
    }

    // 按 finalPoint 分组（降序）
    const sorted = [...submitted].sort((a, b) => (b.finalPoint || 0) - (a.finalPoint || 0))

    const rankPoints = [
      rules.rankPoint1 || 15000,
      rules.rankPoint2 || 5000,
      rules.rankPoint3 || -5000,
      rules.rankPoint4 || -15000,
    ]

    const calculatedScores = []
    let rankIndex = 0 // 实际顺位索引（0-based，用于取顺位分）

    if (seatBreakTie) {
      // 模式 A：同分时按东南西北顺序决定顺位
      // 先按分数降序，同分者按座位排序
      const grouped = []
      let i = 0
      while (i < sorted.length) {
        let j = i + 1
        while (j < sorted.length && sorted[j].finalPoint === sorted[i].finalPoint) j++
        // 同分段按座位排序
        const group = sortBySeat(sorted.slice(i, j))
        grouped.push(...group)
        i = j
      }
      // 此时 grouped 已经是最终顺序，直接分配顺位
      grouped.forEach((input, idx) => {
        const rank = idx + 1
        const rankPoint = rankPoints[idx]
        const finalPoint = input.finalPoint || 0
        calculatedScores.push({
          userId: input.userId,
          seat: input.seat,
          finalPoint,
          rank,
          rankPoint,
          pointDiff: finalPoint - basePoint,
          multiplier,
          calculatedScore: (rankPoint + finalPoint - basePoint) / 1000 * multiplier,
          limitTag: input.limitTag || 'none',
        })
      })
    } else {
      // 模式 B：同分共享顺位，顺位分按平均折算
      let i = 0
      while (i < sorted.length) {
        let j = i + 1
        while (j < sorted.length && sorted[j].finalPoint === sorted[i].finalPoint) j++

        const group = sorted.slice(i, j)
        const len = group.length
        const startRank = rankIndex + 1 // 1-based 起始顺位

        if (len === 1) {
          // 无同分，直接分配
          const input = group[0]
          const rankPoint = rankPoints[rankIndex]
          const finalPoint = input.finalPoint || 0
          calculatedScores.push({
            userId: input.userId,
            seat: input.seat,
            finalPoint,
            rank: startRank,
            rankPoint,
            pointDiff: finalPoint - basePoint,
            multiplier,
            calculatedScore: (rankPoint + finalPoint - basePoint) / 1000 * multiplier,
            limitTag: input.limitTag || 'none',
          })
          rankIndex += 1
        } else {
          // 同分：共享顺位，顺位分取平均
          const avgRankPoint =
            rankPoints.slice(rankIndex, rankIndex + len)
              .reduce((a, b) => a + b, 0) / len
          group.forEach((input) => {
            const finalPoint = input.finalPoint || 0
            calculatedScores.push({
              userId: input.userId,
              seat: input.seat,
              finalPoint,
              rank: startRank, // 共享同一顺位
              rankPoint: avgRankPoint,
              pointDiff: finalPoint - basePoint,
              multiplier,
              calculatedScore: (avgRankPoint + finalPoint - basePoint) / 1000 * multiplier,
              limitTag: input.limitTag || 'none',
            })
          })
          rankIndex += len // 跳过已占用的顺位
        }
        i = j
      }
    }

    // 7. 写入结算结果（含参与者列表，方便成就判定）
    const participantUserIds = calculatedScores.map(s => s.userId)
    await db.collection('hanchan_records').doc(hanchan._id).update({
      data: {
        status: 'confirmed',
        calculatedScores,
        participantUserIds,
        validationErrors: [],
        confirmedAt: Date.now(),
        updatedAt: Date.now(),
      },
    })

    // 结算完成后，前端应调用 checkAchievements 触发成就判定
    // （见结算结果页 /confirmHanchan 成功后的回调处理）

    // 7b. 单局 ≥5w 分 → 自动派发小游戏抽奖次数（每人 1 次），备注「单局超过5w分」
    const tileDrawGrants = await grantTileDrawsForBigScore({
      room,
      hanchan,
      calculatedScores,
    })

    return {
      success: true,
      data: {
        hanchanId: hanchan._id,
        calculatedScores,
        tileDrawGrants,
      },
    }
  } catch (err) {
    console.error('[confirmHanchan] error:', err)
    return { success: false, message: '结算失败，请重试' }
  }
}
