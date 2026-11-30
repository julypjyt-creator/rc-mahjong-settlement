'use strict'
/**
 * manualDissolve 手动解散超时房间
 * 
 * 调用方式：在云开发控制台中手动调用此函数
 * 功能：扫描所有 status='active' 且创建超过 24 小时的房间，自动解散
 */

const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

// 24 小时（毫秒）
const MAX_ROOM_AGE = 24 * 60 * 60 * 1000

exports.main = async (event, context) => {
  const now = Date.now()
  const threshold = now - MAX_ROOM_AGE

  console.log('[manualDissolve] 开始执行，当前时间:', new Date(now).toLocaleString())
  console.log('[manualDissolve] 阈值时间:', new Date(threshold).toLocaleString())

  // 1. 查找所有活跃且超时的房间
  // 注意：如果 createdAt 是字符串格式，需要先转换为时间戳
  const roomsRes = await db
    .collection('rooms')
    .where({
      status: 'active',
    })
    .get()

  // 在代码中过滤（避免 createdAt 格式问题）
  const rooms = roomsRes.data.filter(room => {
    const createdAt = room.createdAt
    let createdTime
    
    if (typeof createdAt === 'number') {
      createdTime = createdAt
    } else if (typeof createdAt === 'string') {
      createdTime = new Date(createdAt).getTime()
    } else if (createdAt instanceof Date) {
      createdTime = createdAt.getTime()
    } else {
      console.warn(`[manualDissolve] 未知的 createdAt 格式:`, createdAt)
      return false
    }
    
    return createdTime < threshold
  })

  if (rooms.length === 0) {
    console.log('[manualDissolve] 无需解散的房间')
    return { success: true, dissolvedCount: 0, message: '没有需要解散的房间' }
  }

  console.log(`[manualDissolve] 发现 ${rooms.length} 个超时房间:`, rooms.map(r => r.code || r._id))

  let dissolvedCount = 0
  const errors = []

  for (const room of rooms) {
    try {
      await dissolveOneRoom(room, now)
      dissolvedCount++
      console.log(`[manualDissolve] 已解散房间 ${room.code || room._id}`)
    } catch (err) {
      console.error(`[manualDissolve] 解散失败 ${room._id}:`, err)
      errors.push({ roomId: room._id, roomCode: room.code, error: err.message })
    }
  }

  return {
    success: true,
    dissolvedCount,
    dissolvedRooms: rooms.map(r => ({ id: r._id, code: r.code })),
    errors: errors.length > 0 ? errors : undefined,
  }
}

/**
 * 解散单个房间
 */
async function dissolveOneRoom(room, now) {
  // 1. 更新房间状态
  await db.collection('rooms').doc(room._id).update({
    data: {
      status: 'dissolved',
      dissolvedAt: now,
      dissolvedReason: 'auto_24h',
      updatedAt: now,
    },
  })

  // 2. 清除所有成员的 activeRoomId
  if (room.memberUserIds && room.memberUserIds.length > 0) {
    const promises = room.memberUserIds.map((uid) =>
      db.collection('users').doc(uid).update({
        data: { activeRoomId: null, updatedAt: now },
      })
    )
    await Promise.all(promises)
  }

  // 3. 锁定仍在录入中的半庄记录
  await db
    .collection('hanchan_records')
    .where({ roomId: room._id, status: 'inputting' })
    .update({
      data: { status: 'locked', lockedAt: now, updatedAt: now },
    })
}
