/**
 * updateBonus 云函数
 * 更新房间中用户的 bonus 值
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext()
  const { roomId, userId, value } = event

  if (!roomId || !userId || value === undefined) {
    return { success: false, message: '缺少参数' }
  }

  try {
    // 校验 value 必须是整数
    if (!Number.isInteger(value)) {
      return { success: false, message: 'Bonus 值必须为整数' }
    }

    // 读取房间
    const roomRes = await db.collection('rooms').doc(roomId).get()
    if (!roomRes.data) {
      return { success: false, message: '房间不存在' }
    }

    const room = roomRes.data

    // 权限校验：必须是房间成员
    const memberUserIds = room.memberUserIds || []
    const userRes = await db.collection('users').where({ openid: OPENID }).get()
    const currentUserId = userRes.data.length > 0 ? userRes.data[0]._id : null
    if (!currentUserId || !memberUserIds.includes(currentUserId)) {
      return { success: false, message: '仅房间成员可修改 Bonus' }
    }

    const bonusValues = room.bonusValues || {}

    // 只允许修改自己的 bonus
    bonusValues[userId] = value

    await db.collection('rooms').doc(roomId).update({
      data: { bonusValues }
    })

    return { success: true, data: { bonusValues } }
  } catch (err) {
    console.error('[updateBonus]', err)
    return { success: false, message: err.message || '更新失败' }
  }
}
