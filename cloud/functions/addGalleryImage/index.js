/**
 * addGalleryImage 云函数
 * 将上传到云存储的图片记录到房间 gallery 数组中
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

const MAX_GALLERY = 5

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext()
  const { roomId, fileId, fileName, size } = event

  if (!roomId || !fileId) {
    return { success: false, message: '缺少参数' }
  }

  try {
    // 1. 查找用户
    const userRes = await db.collection('users').where({ _openid: OPENID }).limit(1).get()
    if (userRes.data.length === 0) {
      return { success: false, message: '用户不存在' }
    }
    const user = userRes.data[0]
    const userId = user._id

    // 2. 读取房间
    const roomRes = await db.collection('rooms').doc(roomId).get()
    if (!roomRes.data) {
      return { success: false, message: '房间不存在' }
    }
    const room = roomRes.data

    // 3. 校验：已解散的房间也可上传（仅成员）

    // 4. 校验：必须是房间成员
    const memberUserIds = room.memberUserIds || []
    if (!memberUserIds.includes(userId)) {
      return { success: false, message: '你不是该房间的成员' }
    }

    // 5. 校验：最多 5 张
    const gallery = room.gallery || []
    if (gallery.length >= MAX_GALLERY) {
      return { success: false, message: '集锦最多上传 5 张图片' }
    }

    // 6. 校验：单张不超过 10MB
    if (size && size > 10 * 1024 * 1024) {
      return { success: false, message: '单张图片不能超过 10MB' }
    }

    // 7. 写入记录
    const imageEntry = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      fileId,
      fileName: fileName || 'image',
      uploaderId: userId,
      uploaderName: user.nickname || '玩家',
      uploadedAt: Date.now(),
      size: size || 0,
    }

    await db.collection('rooms').doc(roomId).update({
      data: {
        gallery: db.command.push(imageEntry)
      }
    })

    return {
      success: true,
      data: { image: imageEntry }
    }
  } catch (err) {
    console.error('[addGalleryImage]', err)
    return { success: false, message: err.message || '上传失败' }
  }
}
