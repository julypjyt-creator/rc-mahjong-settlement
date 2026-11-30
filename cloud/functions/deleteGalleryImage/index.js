/**
 * deleteGalleryImage 云函数
 * 删除集锦图片：仅上传者或房主可删
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext()
  const { roomId, imageId } = event

  if (!roomId || !imageId) {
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
    const gallery = room.gallery || []

    // 3. 找到目标图片
    const idx = gallery.findIndex(item => item.id === imageId)
    if (idx === -1) {
      return { success: false, message: '图片不存在' }
    }
    const image = gallery[idx]

    // 4. 权限校验：上传者 or 房主
    const isUploader = image.uploaderId === userId
    const isOwner = room.ownerUserId === userId
    if (!isUploader && !isOwner) {
      return { success: false, message: '仅上传者或房主可以删除' }
    }

    // 5. 从云存储删除
    try {
      await cloud.deleteFile({ fileList: [image.fileId] })
    } catch (e) {
      console.warn('[deleteGalleryImage] cloud storage delete failed:', e.message)
      // 继续删除 DB 记录，避免残留
    }

    // 6. 从 rooms.gallery 数组中移除
    const updatedGallery = gallery.filter(item => item.id !== imageId)
    await db.collection('rooms').doc(roomId).update({
      data: { gallery: updatedGallery }
    })

    return { success: true }
  } catch (err) {
    console.error('[deleteGalleryImage]', err)
    return { success: false, message: err.message || '删除失败' }
  }
}
