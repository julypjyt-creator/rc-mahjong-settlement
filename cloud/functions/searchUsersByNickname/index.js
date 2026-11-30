/**
 * searchUsersByNickname 云函数
 * 管理员按昵称模糊搜索用户，返回匹配的用户列表
 *
 * 入参：
 *   keyword: 搜索关键词（必填）
 *   limit:   最大返回条数，默认 20，最大 100
 *
 * 返回：
 *   success: true/false
 *   data:    { users: [{ userId, nickname, avatarUrl }] }
 *   message: 错误信息
 */

const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

// 管理员 openid 白名单
// 管理员 openid 白名单：读云函数环境变量 ADMIN_OPENIDS（逗号分隔）
// 未配置时为空数组 —— 管理员功能全部关闭。开源版不写死任何 openid
const ADMIN_OPENIDS = (process.env.ADMIN_OPENIDS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext()

  // ① 权限校验
  if (!ADMIN_OPENIDS.includes(OPENID)) {
    return { success: false, message: '无权限，仅管理员可操作' }
  }

  const { keyword } = event
  if (!keyword || typeof keyword !== 'string') {
    return { success: false, message: '缺少 keyword 参数' }
  }

  const safeLimit = Math.min(Math.max(parseInt(event.limit) || 20, 1), 100)

  try {
    const pattern = '.*' + escapeRegExp(keyword.trim()) + '.*'

    const userRes = await db.collection('users')
      .where({
        nickname: db.RegExp({
          regexp: pattern,
          options: 'i',
        }),
      })
      .field({ _id: true, nickname: true, avatarUrl: true })
      .limit(safeLimit)
      .get()

    const users = (userRes.data || []).map(function (u) {
      return {
        userId: u._id,
        nickname: u.nickname || '',
        avatarUrl: u.avatarUrl || '',
      }
    })

    return {
      success: true,
      data: { users: users },
    }
  } catch (err) {
    console.error('[searchUsersByNickname]', err)
    return { success: false, message: err.message || '搜索失败' }
  }
}
