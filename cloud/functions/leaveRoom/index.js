/**
 * 退出房间云函数
 *
 * 流程：
 * 1. 从 rooms.memberUserIds 移除当前用户
 * 2. 清除 users.activeRoomId
 * 3. 如果房间为空（0人），自动解散
 */

const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext()

  if (!OPENID) {
    return { success: false, message: '未获取到用户身份' }
  }

  const roomId = event.roomId
  if (!roomId) {
    return { success: false, message: '缺少房间 ID' }
  }

  // 查询用户
  const userRes = await db.collection('users').where({ _openid: OPENID }).get()
  if (userRes.data.length === 0) {
    return { success: false, message: '用户不存在' }
  }
  const user = userRes.data[0]

  // 查询房间
  const roomRes = await db.collection('rooms').doc(roomId).get().catch(() => ({ data: null }))
  if (!roomRes.data) {
    return { success: false, message: '房间不存在' }
  }

  const room = roomRes.data
  const newMembers = (room.memberUserIds || []).filter(uid => uid !== user._id)

  if (newMembers.length === 0) {
    // 无人了，解散房间
    await db.collection('rooms').doc(roomId).update({
      data: {
        memberUserIds: [],
        status: 'dissolved',
        updatedAt: Date.now(),
      },
    })
  } else {
    await db.collection('rooms').doc(roomId).update({
      data: {
        memberUserIds: newMembers,
        updatedAt: Date.now(),
      },
    })
  }

  // 清除用户 activeRoomId
  await db.collection('users').doc(user._id).update({
    data: { activeRoomId: null, updatedAt: Date.now() },
  })

  return { success: true, message: '已退出房间' }
}
