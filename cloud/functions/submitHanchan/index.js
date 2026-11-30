const cloud = require('wx-server-sdk')
cloud.init()
const db = cloud.database()
const _ = db.command

/** 单个玩家提交/修改半庄分数。仅校验整数和座位，无上下限。 */
exports.main = async (event) => {
  const { roomId, finalPoint, seat, limitTag } = event
  const wxContext = cloud.getWXContext()
  const OPENID = wxContext.OPENID

  // 1. 参数校验
  if (!roomId || finalPoint === undefined || !seat) {
    return { success: false, message: '参数不完整' }
  }

  const validSeats = ['east', 'south', 'west', 'north']
  if (!validSeats.includes(seat)) {
    return { success: false, message: '无效的座位' }
  }

  const point = parseInt(finalPoint, 10)
  if (isNaN(point)) {
    return { success: false, message: '点数必须是数字' }
  }

  try {
    // 2. 通过 OPENID 查出用户 _id（memberUserIds 存的是 _id 不是 OPENID）
    const userRes = await db.collection('users').where({ _openid: OPENID }).get()
    if (!userRes.data || userRes.data.length === 0) {
      return { success: false, message: '用户不存在' }
    }
    const userId = userRes.data[0]._id

    // 3. 查找房间，获取规则
    const roomRes = await db.collection('rooms').doc(roomId).get()
    const room = roomRes.data
    if (!room) {
      return { success: false, message: '房间不存在' }
    }
    if (room.status !== 'active') {
      return { success: false, message: '房间已解散' }
    }
    if (!room.memberUserIds || !room.memberUserIds.includes(userId)) {
      return { success: false, message: '你不在这个房间里' }
    }

    // 4. 查找当前 inputting 状态的半庄
    //    优先用前端传入的 hanchanId 定向落库（防止并发创建出多条 inputting 时提交错记录）
    //    未传时 fallback：取提交数最多、其次最早创建的一条（与 confirmHanchan 口径一致）
    let hanchan = null
    if (event.hanchanId) {
      const docRes = await db.collection('hanchan_records').doc(event.hanchanId).get()
      const doc = docRes.data
      if (doc && doc.roomId === roomId && doc.status === 'inputting') {
        hanchan = doc
      }
    }
    if (!hanchan) {
      const hanchanRes = await db.collection('hanchan_records')
        .where({ roomId, status: 'inputting' })
        .orderBy('createdAt', 'asc')
        .limit(10)
        .get()
      if (hanchanRes.data.length === 0) {
        return { success: false, message: '没有进行中的半庄记录' }
      }
      hanchan = hanchanRes.data[0]
      if (hanchanRes.data.length > 1) {
        // 多条 inputting（历史竞态脏数据）：优先落到已有人提交的那条
        hanchan = hanchanRes.data.reduce((best, cur) => {
          const bestN = (best.inputs || []).filter(i => i.submittedAt).length
          const curN = (cur.inputs || []).filter(i => i.submittedAt).length
          return curN > bestN ? cur : best
        }, hanchanRes.data[0])
      }
    }
    const hanchanId = hanchan._id

    // 5. 允许多人选同座，结算时统一校验
    const existingInputs = hanchan.inputs || []

    // 6. 更新或新增该玩家的输入
    const now = Date.now()
    const existingIndex = existingInputs.findIndex((input) => input.userId === userId)

    const newInput = {
      userId,
      seat,
      finalPoint: point,
      limitTag: limitTag || '',
      submittedAt: now,
      updatedAt: now,
    }

    let updatedInputs
    if (existingIndex >= 0) {
      // 更新已有输入
      updatedInputs = [...existingInputs]
      updatedInputs[existingIndex] = newInput
    } else {
      // 新增输入
      updatedInputs = [...existingInputs, newInput]
    }

    // 7. 原子更新
    await db.collection('hanchan_records').doc(hanchanId).update({
      data: {
        inputs: updatedInputs,
        updatedAt: now,
      },
    })

    return {
      success: true,
      data: { inputs: updatedInputs },
      message: '提交成功',
    }
  } catch (err) {
    console.error('[submitHanchan] error:', err)
    return {
      success: false,
      message: '提交失败，请稍后再试',
    }
  }
}
