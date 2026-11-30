const cloud = require('wx-server-sdk')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

// 需要清除 isTest 标记的房间码
const ROOM_CODES = ['6849', '9898', '3112']

exports.main = async () => {
  const results = []

  for (const code of ROOM_CODES) {
    const res = await db.collection('rooms').where({ code }).get()
    if (res.data.length === 0) {
      results.push({ code, status: 'not_found' })
      continue
    }

    const room = res.data[0]

    // 清除 isTest 标记（remove 会删除该字段）
    await db.collection('rooms').doc(room._id).update({
      data: { isTest: _.remove() }
    })

    results.push({
      code,
      roomId: room._id,
      status: 'cleared',
      wasTest: !!room.isTest
    })
  }

  return { success: true, results }
}
