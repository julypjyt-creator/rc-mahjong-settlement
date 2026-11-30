/**
 * 获取房间留言墙
 * 所有人可见，无需权限校验
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

exports.main = async (event) => {
  const { roomId } = event
  if (!roomId) return { success: false, message: '缺少 roomId' }

  try {
    // 查留言，按时间倒序
    const res = await db.collection('room_messages')
      .where({ roomId })
      .orderBy('createdAt', 'desc')
      .limit(100)
      .get()

    return {
      success: true,
      data: { messages: res.data },
    }
  } catch (err) {
    // 集合不存在则返回空
    if (err && err.errCode === -502005) {
      return { success: true, data: { messages: [] } }
    }
    console.error('[getRoomMessages]', err)
    return { success: false, message: '查询失败' }
  }
}
