/**
 * getActiveRooms 云函数
 * 返回所有进行中的房间（不限于当前用户）
 * 含成员昵称、累计分数（含 bonus）、半庄数、创建时间
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

exports.main = async (event, context) => {
  try {
    // 1. 查询所有进行中的房间（排除测试房间）
    const roomsRes = await db.collection('rooms')
      .where({
        status: 'active',
        isTest: db.command.neq(true)
      })
      .orderBy('createdAt', 'desc')
      .limit(50)
      .get()

    const rooms = roomsRes.data
    console.log('[getActiveRooms] active rooms:', rooms.length)

    if (rooms.length === 0) {
      return { success: true, data: [] }
    }

    const roomIds = rooms.map(r => r._id)

    // 2. 查所有关联的半庄记录
    const hanchanRes = await db.collection('hanchan_records')
      .where({
        roomId: db.command.in(roomIds),
        status: db.command.in(['confirmed', 'locked'])
      })
      .get()

    console.log('[getActiveRooms] hanchan count:', hanchanRes.data.length)

    // 按 roomId 分组
    const hanchanByRoom = {}
    for (const h of hanchanRes.data) {
      if (!hanchanByRoom[h.roomId]) hanchanByRoom[h.roomId] = []
      hanchanByRoom[h.roomId].push(h)
    }

    // 3. 收集所有 player userId
    const allUserIds = new Set()
    for (const room of rooms) {
      for (const uid of (room.memberUserIds || [])) {
        allUserIds.add(uid)
      }
    }
    // 也从半庄记录中收集
    for (const h of hanchanRes.data) {
      if (h.calculatedScores) {
        for (const s of h.calculatedScores) {
          if (s.userId) allUserIds.add(s.userId)
        }
      }
    }

    // 4. 查用户档案
    let userMap = {}
    if (allUserIds.size > 0) {
      const usersRes = await db.collection('users')
        .where({ _id: db.command.in([...allUserIds]) })
        .get()
      for (const u of usersRes.data) {
        userMap[u._id] = u
      }
    }

    // 5. 组装每个房间的数据
    const items = rooms.map(room => {
      const hanchans = hanchanByRoom[room._id] || []
      const memberUserIds = room.memberUserIds || []

      // 计算每人累计分数
      const scoreMap = {}
      const yakumanSet = {}
      for (const uid of memberUserIds) scoreMap[uid] = 0

      for (const h of hanchans) {
        // 役满检测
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

      // 加入 bonus
      if (room.bonusValues) {
        const bonusRate = (room.rules && room.rules.bonus) || 0
        for (const uid of memberUserIds) {
          const bv = room.bonusValues[uid] || 0
          scoreMap[uid] += bv * bonusRate
        }
      }

      const memberScores = memberUserIds.map(uid => ({
        userId: uid,
        nickname: (userMap[uid] && userMap[uid].nickname) || ('玩家_' + uid.slice(0, 4)),
        totalScore: scoreMap[uid] || 0,
        hasYakuman: !!yakumanSet[uid],
        // 3D 小人形象；未选择则回落 default
        characterId: (userMap[uid] && userMap[uid].characterId) || 'default',
      }))

      // createdAt 兜底
      let created = room.createdAt || room.updatedAt
      if (!created || typeof created !== 'number' || created <= 0) {
        try {
          if (room._id && typeof room._id === 'object' && room._id.getTimestamp) {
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
        updatedAt: room.updatedAt,
        memberCount: memberUserIds.length,
        memberScores,
        hanchanCount: hanchans.length,
        ruleMode: room.ruleMode || null,
      }
    })

    // 按创建时间从晚到早
    items.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))

    console.log('[getActiveRooms] result count:', items.length)
    return { success: true, data: items }
  } catch (err) {
    console.error('[getActiveRooms]', err)
    return { success: false, message: err.message || '获取进行中房间失败' }
  }
}
