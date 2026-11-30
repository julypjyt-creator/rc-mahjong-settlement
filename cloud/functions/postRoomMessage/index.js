/**
 * 发表留言
 * 权限：仅房间成员可留言；房间解散后不可留言
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext()
  if (!OPENID) return { success: false, message: '未获取到用户身份' }

  const { roomId, content } = event
  if (!roomId) return { success: false, message: '缺少 roomId' }
  if (!content || typeof content !== 'string' || content.trim().length === 0) {
    return { success: false, message: '留言内容不能为空' }
  }
  if (content.length > 200) {
    return { success: false, message: '留言不能超过 200 字' }
  }

  try {
    // 1. 查用户
    const userRes = await db.collection('users').where({ _openid: OPENID }).get()
    if (userRes.data.length === 0) return { success: false, message: '用户不存在' }
    const user = userRes.data[0]

    // 2. 查房间状态
    const roomRes = await db.collection('rooms').doc(roomId).get().catch(() => null)
    if (!roomRes || !roomRes.data) return { success: false, message: '房间不存在' }
    const room = roomRes.data
    if (room.status !== 'active') {
      return { success: false, message: '房间已解散，不可留言' }
    }

    // 3. 权限：用户必须在房间成员中
    if (!room.memberUserIds || !room.memberUserIds.includes(user._id)) {
      return { success: false, message: '你不是该房间成员' }
    }

    // 4. 写入留言（集合不存在则自动创建）
    const now = Date.now()
    try {
      await db.collection('room_messages').add({
        data: {
          roomId,
          userId: user._id,
          nickname: user.nickname || '玩家',
          avatarUrl: user.avatarUrl || '',
          content: content.trim(),
          createdAt: now,
        },
      })
    } catch (addErr) {
      if (addErr && addErr.errCode === -502005) {
        await db.createCollection('room_messages')
        await db.collection('room_messages').add({
          data: {
            roomId,
            userId: user._id,
            nickname: user.nickname || '玩家',
            avatarUrl: user.avatarUrl || '',
            content: content.trim(),
            createdAt: now,
          },
        })
      } else {
        throw addErr
      }
    }

    return { success: true }
  } catch (err) {
    console.error('[postRoomMessage]', err)
    return { success: false, message: '发送失败' }
  }
}
