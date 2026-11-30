/**
 * 确保半庄记录存在（轻量级，仅 2 读 + 0/1 写）
 *
 * 由房间页在 navigateTo hanchanInput 之前调用，
 * 返回 hanchanId，避免 hanchanInput 页面做重调用导致超时。
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

exports.main = async (event, context) => {
  const { roomId } = event
  const { OPENID } = cloud.getWXContext()

  try {
    // 0. 查出当前用户（成员校验需要 user._id，不是 OPENID）
    const userRes = await db.collection('users').where({ _openid: OPENID }).get()
    if (userRes.data.length === 0) {
      return { success: false, message: '用户不存在，请先登录' }
    }
    const userId = userRes.data[0]._id

    // 1. 验证房间
    const roomRes = await db.collection('rooms').doc(roomId).get()
    const room = roomRes.data
    if (!room) return { success: false, message: '房间不存在' }
    if (room.status !== 'active') return { success: false, message: '房间已解散' }
    if (!room.memberUserIds || room.memberUserIds.length !== 4) {
      return { success: false, message: '需要4名成员全部加入' }
    }
    if (!room.memberUserIds.some(uid => uid === userId)) {
      return { success: false, message: '你不在这个房间里' }
    }

    // 2. 查找已有进行中的半庄
    const existingRes = await db.collection('hanchan_records')
      .where({ roomId, status: 'inputting' })
      .orderBy('createdAt', 'asc')
      .limit(10)
      .get()

    if (existingRes.data.length > 0) {
      // 多条历史脏数据时优先返回已有人提交的那条
      const canonical = existingRes.data.length > 1
        ? existingRes.data.reduce((best, cur) => {
            const bestN = (best.inputs || []).filter(i => i.submittedAt).length
            const curN = (cur.inputs || []).filter(i => i.submittedAt).length
            return curN > bestN ? cur : best
          }, existingRes.data[0])
        : existingRes.data[0]
      return { success: true, data: { hanchanId: canonical._id } }
    }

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

    // 4. 写后自愈：并发创建可能产生多条 inputting，保留提交数最多的，其余标记 cancelled
    try {
      const recheckRes = await db.collection('hanchan_records')
        .where({ roomId, status: 'inputting' })
        .get()
      if (recheckRes.data.length > 1) {
        const sorted = [...recheckRes.data].sort((a, b) => {
          const aN = (a.inputs || []).filter(i => i.submittedAt).length
          const bN = (b.inputs || []).filter(i => i.submittedAt).length
          if (aN !== bN) return bN - aN
          return (a.createdAt || 0) - (b.createdAt || 0)
        })
        for (const dup of sorted.slice(1)) {
          await db.collection('hanchan_records').doc(dup._id).update({
            data: {
              status: 'cancelled',
              cancelledReason: 'duplicate-inputting-selfheal',
              updatedAt: Date.now(),
            },
          })
        }
        return { success: true, data: { hanchanId: sorted[0]._id } }
      }
    } catch (healErr) {
      console.error('[ensureHanchan] self-heal error:', healErr)
    }

    return { success: true, data: { hanchanId: addRes._id } }
  } catch (err) {
    console.error('[ensureHanchan] error:', err)
    return { success: false, message: '操作失败，请重试' }
  }
}
