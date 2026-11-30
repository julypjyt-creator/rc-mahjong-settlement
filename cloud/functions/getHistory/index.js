/**
 * getHistory 云函数
 * 通过 hanchan_records + 用户 activeRoomId 反推房间，避免慢查询
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext()
  if (!OPENID) {
    return { success: false, message: '无法获取用户信息' }
  }

  try {
    console.log('[getHistory] OPENID:', OPENID)

    // 1. 找到当前用户
    const userRes = await db.collection('users').where({ _openid: OPENID }).limit(1).get()
    if (userRes.data.length === 0) {
      return { success: false, message: '用户不存在' }
    }
    const user = userRes.data[0]
    const userId = user._id
    console.log('[getHistory] userId:', userId, 'activeRoomId:', user.activeRoomId)

    // 2. 排除测试房间
    const testRoomsRes = await db.collection('rooms').where({ isTest: true }).field({ _id: true }).get()
    const testRoomIds = testRoomsRes.data.map(r => r._id)

    // 3. 查半庄记录（用户参与过的，排除测试房间）
    const whereCond = {
      'calculatedScores.userId': userId,
      status: db.command.in(['confirmed', 'locked'])
    }
    if (testRoomIds.length > 0) {
      whereCond.roomId = db.command.nin(testRoomIds)
    }
    const hanchanRes = await db
      .collection('hanchan_records')
      .where(whereCond)
      .orderBy('createdAt', 'desc')
      .limit(100)
      .get()

    console.log('[getHistory] hanchan count:', hanchanRes.data.length)

    // 4. 合并房间 ID：半庄记录中的 + 用户当前 activeRoomId
    const roomIdSet = new Set()
    for (const h of hanchanRes.data) {
      if (h.roomId) roomIdSet.add(h.roomId)
    }
    if (user.activeRoomId) roomIdSet.add(user.activeRoomId)
    const roomIds = [...roomIdSet]
    console.log('[getHistory] total roomIds:', roomIds)

    if (roomIds.length === 0) {
      return { success: true, data: [] }
    }

    // 5. 查房间信息
    const roomsRes = await db.collection('rooms').where({
      _id: db.command.in(roomIds)
    }).get()

    // 6. 从半庄记录中收集所有历史参与玩家ID
    const historyUserIdSet = new Set()
    for (const h of hanchanRes.data) {
      if (h.inputs) {
        for (const inp of h.inputs) {
          if (inp.userId) historyUserIdSet.add(inp.userId)
        }
      }
      if (h.calculatedScores) {
        for (const s of h.calculatedScores) {
          if (s.userId) historyUserIdSet.add(s.userId)
        }
      }
    }
    const currentMemberIds = new Set(roomsRes.data.flatMap(r => r.memberUserIds || []))
    const allUserIds = [...new Set([...currentMemberIds, ...historyUserIdSet])]
    console.log('[getHistory] allUserIds:', allUserIds)

    // 7. 查所有相关玩家档案
    let userMap = {}
    if (allUserIds.length > 0) {
      const usersRes = await db.collection('users').where({
        _id: db.command.in(allUserIds)
      }).get()
      for (const u of usersRes.data) {
        userMap[u._id] = u
      }
    }

    // 8. 按房间聚合半庄记录，计算每人累计得分
    const hanchanByRoom = {}
    for (const h of hanchanRes.data) {
      if (!hanchanByRoom[h.roomId]) hanchanByRoom[h.roomId] = []
      hanchanByRoom[h.roomId].push(h)
    }

    const historyItems = roomsRes.data.map(room => {
      const hanchans = hanchanByRoom[room._id] || []
      const memberUserIds = room.memberUserIds || []

      // 收集该房间所有历史参与玩家（当前成员 + 半庄记录中出现的）
      const roomHistoryIds = new Set(memberUserIds)
      for (const h of hanchans) {
        if (h.inputs) {
          for (const inp of h.inputs) {
            if (inp.userId) roomHistoryIds.add(inp.userId)
          }
        }
        if (h.calculatedScores) {
          for (const s of h.calculatedScores) {
            if (s.userId) roomHistoryIds.add(s.userId)
          }
        }
      }

      // 按 memberUserIds 顺序排列（当前成员在前），已离开的玩家在后
      const orderedUserIds = [...memberUserIds]
      for (const uid of roomHistoryIds) {
        if (!orderedUserIds.includes(uid)) orderedUserIds.push(uid)
      }

      const scoreMap = {}
      const yakumanSet = {}
      for (const uid of orderedUserIds) scoreMap[uid] = 0
      for (const h of hanchans) {
        // 检查役满标记
        if (h.inputs) {
          for (const inp of h.inputs) {
            if (inp.limitTag && inp.limitTag.split(',').includes('yakuman')) {
              yakumanSet[inp.userId] = true
            }
          }
        }
        if (h.calculatedScores) {
          for (const s of h.calculatedScores) {
            if (scoreMap.hasOwnProperty(s.userId)) {
              scoreMap[s.userId] += s.calculatedScore
            }
          }
        }
      }

      // 加入 bonus：bonusValue × room.rules.bonus
      if (room.bonusValues) {
        const bonusRate = (room.rules && room.rules.bonus) || 0
        for (const uid of orderedUserIds) {
          const bv = room.bonusValues[uid] || 0
          scoreMap[uid] += bv * bonusRate
        }
      }

      const memberScores = orderedUserIds.map(uid => ({
        userId: uid,
        nickname: (userMap[uid] && userMap[uid].nickname) || ('玩家_' + uid.slice(0, 4)),
        totalScore: scoreMap[uid] || 0,
        hasYakuman: !!yakumanSet[uid],
      })).sort((a, b) => b.totalScore - a.totalScore)

      // 兜底: createdAt 可能缺失
      let created = room.createdAt || room.updatedAt
      if (!created || typeof created !== 'number' || created <= 0) {
        // 尝试从 MongoDB ObjectId 提取时间戳
        try {
          if (room._id && typeof room._id === 'object' && room._id.generationTime) {
            created = room._id.generationTime * 1000
          } else if (room._id && typeof room._id.getTimestamp === 'function') {
            created = room._id.getTimestamp().getTime()
          }
        } catch (_) { /* ignore */ }
        if (!created || created <= 0) created = Date.now()
      }

      return {
        id: room._id,
        code: room.code,
        status: room.status,
        createdAt: created,
        dissolvedAt: room.dissolvedAt || null,
        updatedAt: room.updatedAt,
        memberCount: orderedUserIds.length,
        memberScores,
        userTotalScore: scoreMap[userId] || 0,
        hanchanCount: hanchans.length,
      }
    })

    // 按创建时间从晚到早排序
    historyItems.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))

    console.log('[getHistory] result count:', historyItems.length)
    return { success: true, data: historyItems }
  } catch (err) {
    console.error('[getHistory]', err)
    return { success: false, message: err.message || '获取历史记录失败' }
  }
}
