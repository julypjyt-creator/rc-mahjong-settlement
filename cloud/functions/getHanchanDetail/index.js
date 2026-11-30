/**
 * 获取半庄详情云函数
 *
 * 两种调用方式：
 *   - { hanchanId } → 读已有半庄 + 房间 + 成员
 *   - { roomId }    → 查找或创建该房间的进行中半庄，然后同上
 *
 * 替代 createHanchan + 前端三表直读
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

exports.main = async (event, context) => {
  const { hanchanId, roomId } = event
  const { OPENID } = cloud.getWXContext()

  // 提前查出用户 _id（memberUserIds 存的是 users 集合 _id，不是 OPENID）
  let userId = ''
  if (OPENID) {
    const selfRes = await db.collection('users').where({ _openid: OPENID }).get()
    if (selfRes.data.length > 0) userId = selfRes.data[0]._id
  }

  let targetHanchanId = hanchanId

  try {
    // ========== 模式 A：通过 roomId 查找/创建半庄 ==========
    if (!targetHanchanId && roomId) {
      // 1. 验证房间
      const roomRes = await db.collection('rooms').doc(roomId).get()
      const room = roomRes.data
      if (!room) {
        return { success: false, message: '房间不存在' }
      }
      if (room.status !== 'active') {
        return { success: false, message: '房间已解散，无法新增半庄' }
      }
      if (!room.memberUserIds || room.memberUserIds.length !== 4) {
        return { success: false, message: '需要4名成员全部加入' }
      }
      if (!userId || !room.memberUserIds.some(uid => uid === userId)) {
        return { success: false, message: '你不在这个房间里' }
      }

      // 2. 查找已有进行中的半庄
      const existingRes = await db.collection('hanchan_records')
        .where({ roomId, status: 'inputting' })
        .orderBy('createdAt', 'desc')
        .limit(1)
        .get()

      if (existingRes.data.length > 0) {
        targetHanchanId = existingRes.data[0]._id
      } else {
        // 3. 创建新半庄
        const now = Date.now()
        const addRes = await db.collection('hanchan_records').add({
          data: {
            roomId,
            status: 'inputting',
            inputs: [],
            validationErrors: [],
            createdAt: now,
            updatedAt: now,
          }
        })
        targetHanchanId = addRes._id
      }
    }

    // ========== 模式 B：读半庄详情 ==========
    if (!targetHanchanId) {
      return { success: false, message: '缺少 hanchanId 或 roomId' }
    }

    // 读半庄记录
    const hanchanRes = await db.collection('hanchan_records').doc(targetHanchanId).get()
    if (!hanchanRes.data) {
      return { success: false, message: '半庄记录不存在' }
    }
    const hanchan = hanchanRes.data
    hanchan.id = hanchan._id

    // 读关联房间
    const rid = hanchan.roomId
    const rRes = await db.collection('rooms').doc(rid).get()
    const room = rRes.data
    if (room) room.id = room._id

    // 读成员档案
    const memberIds = (room && room.memberUserIds) || []
    let profiles = []
    if (memberIds.length > 0) {
      const userRes = await db.collection('users').where({
        _id: db.command.in(memberIds)
      }).get()
      profiles = (userRes.data || []).map(u => ({
        id: u._id,
        nickname: u.nickname || '',
        avatarUrl: u.avatarUrl || '',
      }))
    }

    return {
      success: true,
      data: { hanchan, room: room || null, profiles }
    }
  } catch (err) {
    console.error('[getHanchanDetail] error:', err)
    return { success: false, message: '数据读取失败' }
  }
}
