/**
 * 加入房间云函数
 *
 * 流程：
 * 1. 获取调用者 OPENID
 * 2. 查找房间（支持 code 或 roomId）
 *    - 特殊房间码（如 1234）：始终开放，无活跃房间时自动创建
 * 3. 按序五层校验：房间存在 → active → 已是成员(直接进入) → 满员(历史参与者可绕过) → 单人单房
 * 4. 写入 rooms.memberUserIds
 * 5. 更新 users.activeRoomId
 * 6. 返回 { id, code }
 *
 * 参数：
 *   - code: 4位数字房间码（与 roomId 二选一）
 *   - roomId: 房间ID（与 code 二选一，用于从历史记录回到房间）
 *   - fromHistory: boolean（为 true 时，历史参与者可绕过满员限制重新加入）
 */

const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

// 特殊房间码：始终开放，不存在时自动创建
const ALWAYS_OPEN_CODES = ['1234']

// 默认规则（与 createRoom 保持一致）
const DEFAULT_RULES = {
  rankPoint1: 15000,
  rankPoint2: 5000,
  rankPoint3: -5000,
  rankPoint4: -15000,
  multiplier: 2,
  bonus: 2,
  totalPoint: 100000,
  seatBreakTie: false,
}

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext()

  if (!OPENID) {
    return { success: false, message: '未获取到用户身份' }
  }

  const { code: roomCode, roomId, fromHistory = false } = event

  // 查询当前用户
  const userRes = await db.collection('users').where({ _openid: OPENID }).get()
  if (userRes.data.length === 0) {
    return { success: false, message: '用户不存在，请先登录' }
  }

  const user = userRes.data[0]

  // 查找房间（支持 code 或 roomId）
  let room = null

  if (roomId) {
    // 通过 roomId 直接查找
    try {
      const roomDoc = await db.collection('rooms').doc(roomId).get()
      room = roomDoc.data
    } catch (e) {
      return { success: false, message: '房间不存在' }
    }
    if (!room) {
      return { success: false, message: '房间不存在' }
    }
  } else if (roomCode) {
    // 通过房间码查找
    if (!/^\d{4}$/.test(String(roomCode))) {
      return { success: false, message: '请输入 4 位数字房间码' }
    }

    const codeStr = String(roomCode)

    if (ALWAYS_OPEN_CODES.includes(codeStr)) {
      // 特殊房间（如 1234）：始终开放，不存在或已解散时自动创建
      const activeRes = await db
        .collection('rooms')
        .where({ code: codeStr, status: 'active' })
        .limit(1)
        .get()

      if (activeRes.data.length > 0) {
        // 找到活跃房间 → 走正常加入流程（下面的校验逻辑）
        room = activeRes.data[0]
      } else {
        // 不存在或已解散 → 自动创建
        // 先检查用户是否已在其他活跃房间（与正常加入流程一致）
        if (user.activeRoomId) {
          const currentRoom = await db
            .collection('rooms')
            .doc(user.activeRoomId)
            .get()
            .catch(() => ({ data: null }))

          if (currentRoom.data && currentRoom.data.status === 'active') {
            return {
              success: false,
              message: `你已在房间 ${currentRoom.data.code} 中，请先解散或退出当前房间`,
            }
          }
        }

        const now = Date.now()
        const addRes = await db.collection('rooms').add({
          data: {
            code: codeStr,
            status: 'active',
            ownerUserId: user._id,
            memberUserIds: [user._id],
            rules: { ...DEFAULT_RULES },
            ruleMode: 'default',
            seatMap: {},
            createdAt: now,
            updatedAt: now,
          },
        })

        await db.collection('users').doc(user._id).update({
          data: { activeRoomId: addRes._id, updatedAt: now },
        })

        return {
          success: true,
          data: { id: addRes._id, code: codeStr },
        }
      }
    } else {
      // 普通房间码查找
      const roomRes = await db
        .collection('rooms')
        .where({ code: codeStr })
        .limit(1)
        .get()

      if (roomRes.data.length === 0) {
        return { success: false, message: '房间不存在，请检查房间码' }
      }
      room = roomRes.data[0]
    }
  } else {
    return { success: false, message: '请提供房间码或房间ID' }
  }

  // 第 2 层：房间是否 active
  if (room.status !== 'active') {
    if (room.status === 'dissolved') {
      return { success: false, message: '该房间已解散' }
    }
    return { success: false, message: '该房间已关闭' }
  }

  // 第 3 层：用户是否已是该房间成员（已在房间 → 直接进入）
  if (room.memberUserIds && room.memberUserIds.includes(user._id)) {
    return {
      success: true,
      data: { id: room._id, code: room.code },
    }
  }

  // 第 4 层：房间是否已满
  if (room.memberUserIds && room.memberUserIds.length >= 4) {
    if (fromHistory) {
      // 从历史记录回到房间：检查该用户是否在本房间的半庄记录中出现过
      const hanchanRes = await db.collection('hanchan_records')
        .where({
          roomId: room._id,
          status: _.in(['confirmed', 'locked']),
        })
        .limit(50)
        .get()

      const isHistoryParticipant = (hanchanRes.data || []).some((h) =>
        (h.calculatedScores || []).some((s) => s.userId === user._id)
      )

      if (!isHistoryParticipant) {
        return { success: false, message: '你没有参与过该房间的对局，无法重新加入' }
      }
      // 历史参与者可以绕过满员限制，继续向下执行加入逻辑
    } else {
      return { success: false, message: '房间已满 4 人' }
    }
  }

  // 第 5 层：用户是否已在其他 active 房间
  if (user.activeRoomId) {
    const currentRoom = await db
      .collection('rooms')
      .doc(user.activeRoomId)
      .get()
      .catch(() => ({ data: null }))

    if (currentRoom.data && currentRoom.data.status === 'active') {
      // 如果就是同一个房间，直接返回
      if (currentRoom.data._id === room._id) {
        return {
          success: true,
          data: { id: room._id, code: room.code },
        }
      }

      return {
        success: false,
        message: `你已在房间 ${currentRoom.data.code} 中，请先解散或退出当前房间`,
      }
    }

    // 旧房间已解散，清除 activeRoomId
    await db.collection('users').doc(user._id).update({
      data: { activeRoomId: null, updatedAt: Date.now() },
    })
  }

  // 写入：重新加入不改变成员列表，仅更新 activeRoomId
  // 如果是历史参与者且房间已满，不追加到 memberUserIds（避免超过4人）
  // 只有房间未满时才追加
  const now = Date.now()
  const memberUserIds = room.memberUserIds || []
  const roomIsFull = memberUserIds.length >= 4

  if (!roomIsFull) {
    await db
      .collection('rooms')
      .doc(room._id)
      .update({
        data: {
          memberUserIds: [...memberUserIds, user._id],
          updatedAt: now,
        },
      })
  }
  // 房间满员时：已通过历史参与者校验，只更新 activeRoomId，不改变 memberUserIds

  await db.collection('users').doc(user._id).update({
    data: { activeRoomId: room._id, updatedAt: now },
  })

  return {
    success: true,
    alreadyFull: roomIsFull,
    data: { id: room._id, code: room.code },
  }
}
