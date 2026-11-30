'use strict'
const cloud = require('wx-server-sdk')
cloud.init()
const db = cloud.database()
const _ = db.command

/**
 * dissolveRoom 云函数
 * 房主 / 房间成员 / 历史参与者 / 管理员 均可解散房间
 */
// 管理员 openid 白名单：读云函数环境变量 ADMIN_OPENIDS（逗号分隔）
// 未配置时为空数组 —— 管理员功能全部关闭。开源版不写死任何 openid
const ADMIN_OPENIDS = (process.env.ADMIN_OPENIDS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)

exports.main = async (event, context) => {
  const wxContext = cloud.getWXContext()
  const openid = wxContext.OPENID
  const { roomId } = event

  if (!roomId) {
    return { success: false, message: '参数缺失' }
  }

  try {
    // 获取房间
    const roomRes = await db.collection('rooms').doc(roomId).get()
    const room = roomRes.data
    if (!room) return { success: false, message: '房间不存在' }
    if (room.status === 'dissolved') return { success: false, message: '房间已解散' }

    // 管理员直接放行
    const isAdmin = ADMIN_OPENIDS.includes(openid)

    if (!isAdmin) {
      // 非管理员：验证权限（房间成员 或 历史参与者）
      const userRes = await db.collection('users').where({ _openid: openid }).get()
      if (userRes.data.length === 0) return { success: false, message: '用户不存在' }
      const user = userRes.data[0]

      const isMember = (room.memberUserIds || []).includes(user._id)

      if (!isMember) {
        // 不是当前成员，检查是否是历史参与者（登记过成绩）
        const hanchanRes = await db.collection('hanchan_records')
          .where({
            roomId,
            status: _.in(['confirmed', 'locked']),
          })
          .limit(50)
          .get()

        const isHistoryParticipant = (hanchanRes.data || []).some((h) =>
          (h.calculatedScores || []).some((s) => s.userId === user._id)
        )

        if (!isHistoryParticipant) {
          return { success: false, message: '只有房间成员才能解散房间' }
        }
      }
    }

    const now = Date.now()

    // 1. 更新房间状态
    await db.collection('rooms').doc(roomId).update({
      data: {
        status: 'dissolved',
        dissolvedAt: now,
        updatedAt: now,
      },
    })

    // 2. 清除所有成员的 activeRoomId（uid 是 user._id，直接用 doc）
    if (room.memberUserIds && room.memberUserIds.length > 0) {
      const promises = room.memberUserIds.map((uid) =>
        db.collection('users').doc(uid).update({
          data: { activeRoomId: null, updatedAt: now },
        })
      )
      await Promise.all(promises)
    }

    // 3. 只锁定仍在录入中的半庄记录（已确认的保持 confirmed，历史才能查到）
    await db
      .collection('hanchan_records')
      .where({ roomId, status: 'inputting' })
      .update({
        data: { status: 'locked', lockedAt: now, updatedAt: now },
      })

    // 4. 房间分数 + bonus 成就判定
    try {
      await checkRoomAchievements(roomId, room, now)
    } catch (e) {
      console.error('[dissolveRoom] 成就判定失败（不影响解散）:', e)
    }

    return {
      success: true,
      message: '房间已解散',
    }
  } catch (err) {
    console.error('[dissolveRoom]', err)
    return { success: false, message: '解散失败，请重试' }
  }
}

/**
 * 房间解散时检查房间分数和 bonus 类成就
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
    // 逃单小子：>-1且<1
    if (raw > -1 && raw < 1) {
      await grantRoomAchievement(uid, 'ach_room_near_zero')
    }
    // 逃单王：raw 在 ±0.05 区间内（更严格的"几乎完全打平"）
    if (raw > -0.05 && raw < 0.05) {
      await grantRoomAchievement(uid, 'ach_room_zero')
    }
  }

  // 5. Bonus 成就判定
  const bonusCount = Object.values(bonusValues).filter((v) => v !== 0).length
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
