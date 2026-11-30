const cloud = require('wx-server-sdk')

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
})

const db = cloud.database()

// 管理员 openid 白名单
// 管理员 openid 白名单：读云函数环境变量 ADMIN_OPENIDS（逗号分隔）
// 未配置时为空数组 —— 管理员功能全部关闭。开源版不写死任何 openid
const ADMIN_OPENIDS = (process.env.ADMIN_OPENIDS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)

/**
 * 微信云函数 login
 *
 * 利用云函数天然可获取 openid 的特性：
 * - 新用户：自动创建 UserProfile
 * - 老用户：返回已有档案
 */
exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext()

  if (!OPENID) {
    return {
      success: false,
      message: '无法获取用户 OpenID'
    }
  }

  try {
    // 查询是否已有该用户
    const userRes = await db
      .collection('users')
      .where({ _openid: OPENID })
      .get()

    if (userRes.data.length > 0) {
      // 老用户：更新最后活跃时间
      const user = userRes.data[0]
      await db
        .collection('users')
        .doc(user._id)
        .update({
          data: {
            updatedAt: Date.now()
          }
        })

      return {
        success: true,
        data: {
          id: user._id,
          nickname: user.nickname || '麻将玩家',
          avatarUrl: user.avatarUrl || '',
          avatarFrameId: user.avatarFrameId || '',
          activeRoomId: user.activeRoomId || '',
          isAdmin: ADMIN_OPENIDS.includes(OPENID),
          createdAt: user.createdAt,
          updatedAt: Date.now()
        }
      }
    }

    // 新用户：创建 UserProfile
    const now = Date.now()
    const nickname = generateNickname()
    const newUser = {
      _openid: OPENID,
      nickname,
      avatarUrl: '',
      activeRoomId: '',
      createdAt: now,
      updatedAt: now
    }

    const addRes = await db.collection('users').add({ data: newUser })

    return {
      success: true,
      data: {
        id: addRes._id,
        nickname,
        avatarUrl: '',
        avatarFrameId: '',
        activeRoomId: '',
        isAdmin: ADMIN_OPENIDS.includes(OPENID),
        createdAt: now,
        updatedAt: now
      }
    }
  } catch (err) {
    console.error('[login] 云函数执行失败:', err)
    return {
      success: false,
      message: '登录失败，请稍后再试'
    }
  }
}

/**
 * 生成随机昵称
 */
function generateNickname() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
  let result = '玩家_'
  for (let i = 0; i < 4; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length))
  }
  return result
}
