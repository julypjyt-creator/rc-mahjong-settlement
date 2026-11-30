/**
 * dissolveByCode 云函数
 * 按 房间码(code) 或 房间ID(roomId) 解散房间
 * 权限：管理员 / 房间成员 / 历史参与者 均可调用
 *
 * 参数（二选一）：
 *   - code:   4位数字房间码
 *   - roomId: 房间文档 _id
 *   - adminKey: 可选，控制台测试备用密钥
 *
 * 解散流程与 dissolveRoom 完全一致：
 *   1. 房间状态 → dissolved
 *   2. 成员 activeRoomId 清空
 *   3. 录入中半庄 → locked
 *   4. 触发房间分数 + bonus 成就判定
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
// 控制台测试备用密钥：读云函数环境变量 ADMIN_DISSOLVE_KEY
// 不写死在代码里 —— 否则代码一公开，任何人都能凭这个 key 解散别人的房间
// 未配置时为空字符串，key 通道自动关闭（返回空字符串永远匹配不上）
const ADMIN_KEY = process.env.ADMIN_DISSOLVE_KEY || ''

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext()
  const { code, roomId: inputRoomId, adminKey } = event

  if (!code && !inputRoomId) {
    return { success: false, message: '请提供房间码(code)或房间ID(roomId)' }
  }

  // 判断是否管理员
  const isAdminByOpenid = OPENID && ADMIN_OPENIDS.includes(OPENID)
  const isAdminByKey = !!ADMIN_KEY && adminKey === ADMIN_KEY
  const isAdmin = isAdminByOpenid || isAdminByKey

  try {
    // ── 1. 查找房间 ──
    let room = null

    if (inputRoomId) {
      try {
        const roomDoc = await db.collection('rooms').doc(inputRoomId).get()
        room = roomDoc.data
      } catch (e) {
        return { success: false, message: '房间不存在' }
      }
    } else {
      const roomRes = await db.collection('rooms')
        .where({ code: String(code) })
        .limit(1)
        .get()
      if (roomRes.data.length === 0) {
        return { success: false, message: `房间 ${code} 不存在` }
      }
      room = roomRes.data[0]
    }

    const roomId = room._id

    if (room.status === 'dissolved') {
      return { success: false, message: `房间 ${room.code || roomId} 已是解散状态` }
    }

    // ── 2. 权限校验 ──
    if (!isAdmin) {
      const userRes = await db.collection('users').where({ _openid: OPENID }).get()
      if (userRes.data.length === 0) {
        return { success: false, message: '用户不存在' }
      }
      const user = userRes.data[0]
      const isMember = (room.memberUserIds || []).includes(user._id)
      if (!isMember) {
        const hanchanRes = await db.collection('hanchan_records')
          .where({ roomId, status: _.in(['confirmed', 'locked']) })
          .limit(50)
          .get()
        const isHistoryParticipant = (hanchanRes.data || []).some(h =>
          (h.calculatedScores || []).some(s => s.userId === user._id)
        )
        if (!isHistoryParticipant) {
          return { success: false, message: '只有房间成员才能解散房间' }
        }
      }
    }

    // ── 3. 解散 ──
    const now = Date.now()

    await db.collection('rooms').doc(roomId).update({
      data: {
        status: 'dissolved',
        dissolvedAt: now,
        updatedAt: now,
      },
    })

    // ── 4. 清除成员 activeRoomId ──
    if (room.memberUserIds && room.memberUserIds.length > 0) {
      const promises = room.memberUserIds.map(uid =>
        db.collection('users').doc(uid).update({
          data: { activeRoomId: null, updatedAt: now },
        })
      )
      await Promise.all(promises)
    }

    // ── 5. 锁定录入中半庄 ──
    await db.collection('hanchan_records')
      .where({ roomId, status: 'inputting' })
      .update({
        data: { status: 'locked', lockedAt: now, updatedAt: now },
      })

    // ── 6. 成就判定 ──
    try {
      await checkRoomAchievements(roomId, room, now)
    } catch (e) {
      console.error('[dissolveByCode] 成就判定失败（不影响解散）:', e)
    }

    return {
      success: true,
      message: `房间 ${room.code || roomId}（${roomId}）已解散`,
      roomId,
      roomCode: room.code,
      memberCount: (room.memberUserIds || []).length,
    }
  } catch (err) {
    console.error('[dissolveByCode]', err)
    return { success: false, message: err.message }
  }
}

/**
 * 房间解散时检查房间分数和 bonus 类成就
 * （与 dissolveRoom 逻辑完全一致）
 */
async function checkRoomAchievements(roomId, room, now) {
  const bonusValues = room.bonusValues || {}
  const bonusRate = (room.rules && room.rules.bonus) || 0

  // 1. 查该房间所有已结算的半庄
  const hanchanRes = await db.collection('hanchan_records')
    .where({
      roomId,
      status: _.in(['confirmed', 'locked']),
    })
    .get()

  const hanchans = hanchanRes.data || []
  const hanchanCount = hanchans.length

  // 需要至少4局才有资格
  if (hanchanCount < 4) return

  // 2. 从半庄记录中提取所有参与者（不依赖 memberUserIds，已退出的玩家也算）
  const participantIds = new Set()
  const totalScoreMap = {}

  for (const h of hanchans) {
    const scores = h.calculatedScores || []
    for (const s of scores) {
      if (!participantIds.has(s.userId)) {
        participantIds.add(s.userId)
        totalScoreMap[s.userId] = 0
      }
      totalScoreMap[s.userId] += s.calculatedScore || 0
    }
  }

  // 3. 加上 bonus 分
  for (const uid of participantIds) {
    const bv = bonusValues[uid] || 0
    totalScoreMap[uid] += bv * bonusRate
  }

  // 4. 房间分数成就判定
  for (const uid of participantIds) {
    const raw = totalScoreMap[uid]
    const total = Math.round(raw) // 四舍五入消除浮点误差
    // 逃单小子：>-1且<1
    if (raw > -1 && raw < 1) {
      await grantRoomAchievement(uid, 'ach_room_near_zero')
    }
    // 逃单王：刚好为0
    if (total === 0) {
      await grantRoomAchievement(uid, 'ach_room_zero')
    }
  }

  // 5. Bonus 成就判定
  const bonusCount = Object.values(bonusValues).filter(v => v !== 0).length
  const BONUS_RULES = [
    { id: 'ach_bonus_25', threshold: 25 },
    { id: 'ach_bonus_30', threshold: 30 },
    { id: 'ach_bonus_40', threshold: 40 },
    { id: 'ach_bonus_50', threshold: 50 },
  ]
  if (bonusCount > 0) {
    for (const rule of BONUS_RULES) {
      if (bonusCount >= rule.threshold) {
        // 所有参与者都获得
        for (const uid of participantIds) {
          await grantRoomAchievement(uid, rule.id)
        }
      }
    }
  }
}

/**
 * 授予房间成就（简单授予，已达成则 count+1）
 */
async function grantRoomAchievement(userId, achievementId) {
  const existRes = await db.collection('user_achievements')
    .where({ userId, achievementId })
    .limit(1)
    .get()

  if (existRes.data.length > 0) {
    const record = existRes.data[0]
    if (record.isEarned) {
      await db.collection('user_achievements').doc(record._id).update({
        data: {
          count: (record.count || 1) + 1,
          updatedAt: new Date(),
        },
      })
    } else {
      await db.collection('user_achievements').doc(record._id).update({
        data: { isEarned: true, earnedAt: new Date(), updatedAt: new Date() },
      })
    }
    return
  }

  await db.collection('user_achievements').add({
    data: {
      userId,
      achievementId,
      isEarned: true,
      count: 1,
      earnedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  })
}
