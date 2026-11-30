'use strict'
/**
 * getAvatarFrames — 获取所有头像框
 * 返回当前用户已选中的 frameId
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext()

  try {
    // 获取所有头像框，按 sort 排序
    const framesRes = await db.collection('avatar_frames')
      .orderBy('sort', 'asc')
      .get()

    // 获取当前用户选中的头像框
    let currentFrameId = ''
    if (OPENID) {
      const userRes = await db.collection('users')
        .where({ _openid: OPENID })
        .field({ avatarFrameId: true })
        .limit(1)
        .get()
      if (userRes.data.length > 0 && userRes.data[0].avatarFrameId) {
        currentFrameId = userRes.data[0].avatarFrameId
      }
    }

    return {
      success: true,
      data: {
        frames: framesRes.data,
        currentFrameId,
      }
    }
  } catch (err) {
    console.error('[getAvatarFrames]', err)
    return { success: false, message: err.message || '获取头像框失败' }
  }
}
