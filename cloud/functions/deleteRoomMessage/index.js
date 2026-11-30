/**
 * 删除自己的留言
 * 权限：只能删自己的留言
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext()
  if (!OPENID) return { success: false, message: '未获取到用户身份' }

  const { messageId } = event
  if (!messageId) return { success: false, message: '缺少 messageId' }

  try {
    const userRes = await db.collection('users').where({ _openid: OPENID }).get()
    if (userRes.data.length === 0) return { success: false, message: '用户不存在' }
    const user = userRes.data[0]

    const msgRes = await db.collection('room_messages').doc(messageId).get().catch(() => null)
    if (!msgRes || !msgRes.data) return { success: false, message: '留言不存在' }

    const msg = msgRes.data
    if (msg.userId !== user._id) {
      return { success: false, message: '只能删除自己的留言' }
    }

    await db.collection('room_messages').doc(messageId).remove()
    return { success: true }
  } catch (err) {
    console.error('[deleteRoomMessage]', err)
    return { success: false, message: '删除失败' }
  }
}
