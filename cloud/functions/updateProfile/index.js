const cloud = require('wx-server-sdk')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

const db = cloud.database()

// 必须与 miniprogram/utils/characters.js 的 CHARACTERS 保持同步
const VALID_CHARACTER_IDS = [
  'default', 'fox', 'panda', 'scholar', 'cat', 'grandma', 'robot', 'tiger',
]

/**
 * updateProfile 云函数
 * 更新当前登录用户的昵称和头像
 */
exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext()

  if (!OPENID) {
    return { success: false, message: '无法获取用户标识' }
  }

  const { nickname, avatarUrl, avatarFrameId, characterId } = event

  // 局部校验：只校验传入的字段
  if (nickname !== undefined) {
    if (typeof nickname !== 'string' || nickname.trim().length === 0) {
      return { success: false, message: '昵称不能为空' }
    }
  }

  // 3D 小人形象：只接受白名单 id，防止客户端塞任意字符串
  if (characterId !== undefined) {
    if (typeof characterId !== 'string' || !VALID_CHARACTER_IDS.includes(characterId)) {
      return { success: false, message: '无效的角色形象' }
    }
  }

  // 至少有一个字段要更新
  if (nickname === undefined && avatarUrl === undefined && avatarFrameId === undefined && characterId === undefined) {
    return { success: false, message: '没有需要更新的字段' }
  }

  const trimmedNickname = nickname !== undefined ? nickname.trim().slice(0, 20) : undefined

  try {
    // 查找用户记录
    const userRes = await db
      .collection('users')
      .where({ _openid: OPENID })
      .get()

    if (!userRes.data || userRes.data.length === 0) {
      return { success: false, message: '用户不存在' }
    }

    const user = userRes.data[0]
    const userId = user._id
    const now = Date.now()

    // 构造更新数据
    const updateData = {
      updatedAt: now,
    }

    if (trimmedNickname !== undefined) {
      updateData.nickname = trimmedNickname
    }

    // avatarUrl 只在传入时更新（避免清空已有头像）
    if (avatarUrl !== undefined && avatarUrl !== null) {
      updateData.avatarUrl = avatarUrl
    }

    // avatarFrameId 只在传入时更新（支持清空）
    if (avatarFrameId !== undefined) {
      updateData.avatarFrameId = avatarFrameId
    }

    // 3D 小人形象
    if (characterId !== undefined) {
      updateData.characterId = characterId
    }

    await db.collection('users').doc(userId).update({ data: updateData })

    // 返回完整的最新用户数据
    return {
      success: true,
      data: {
        id: userId,
        nickname: trimmedNickname !== undefined ? trimmedNickname : (user.nickname || ''),
        avatarUrl: avatarUrl !== undefined ? avatarUrl : (user.avatarUrl || ''),
        avatarFrameId: avatarFrameId !== undefined ? avatarFrameId : (user.avatarFrameId || ''),
        characterId: characterId !== undefined ? characterId : (user.characterId || 'default'),
        activeRoomId: user.activeRoomId || '',
        createdAt: user.createdAt,
        updatedAt: now,
      },
    }
  } catch (err) {
    console.error('[updateProfile] 失败:', err)
    return { success: false, message: '更新失败，请重试' }
  }
}
