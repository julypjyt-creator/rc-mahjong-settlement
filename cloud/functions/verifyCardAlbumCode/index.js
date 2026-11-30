/**
 * verifyCardAlbumCode 云函数
 * 校验卡牌收集的四位密码，通过后发放通行凭证（token）
 *
 * 入参：code  四位数字字符串
 * 返回：
 *   success
 *   token     给 getCardCollection 用，客户端只放内存，不持久化
 *   exp       过期时间戳（6 小时，客户端不持久化，仅本次页面使用）
 *
 * 说明：
 *   - 密码只存在于服务端，前端不出现明文（小程序包可被解包）
 *   - token = 时间戳 + HMAC(openid|时间戳|盐)，服务端无状态校验，不需要建表
 *   - 客户端不写 storage：每次进卡册都要重新输密码，退出页面即失效
 */

const cloud = require('wx-server-sdk')
const crypto = require('crypto')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

// 卡册密码（想改密码只改这里，改完重新上传本函数）
const CARD_ALBUM_CODE = '3165'
const TOKEN_SALT = 'rc-card-album-2026'
const TOKEN_HOURS = 6

function mac(openid, ts) {
  return crypto.createHash('sha256').update(openid + '|' + ts + '|' + TOKEN_SALT).digest('hex').slice(0, 32)
}

exports.main = async function (event) {
  const { OPENID } = cloud.getWXContext()
  if (!OPENID) {
    return { success: false, message: '无法获取用户信息' }
  }

  const code = String((event && event.code) || '').trim()
  if (!/^\d{4}$/.test(code)) {
    return { success: false, message: '请输入四位数字密码' }
  }

  if (code !== CARD_ALBUM_CODE) {
    // 轻微延时，抬高暴力尝试成本
    await new Promise(function (r) {
      setTimeout(r, 400)
    })
    return { success: false, message: '密码错误' }
  }

  const ts = String(Date.now())
  return {
    success: true,
    token: ts + '.' + mac(OPENID, ts),
    exp: Date.now() + TOKEN_HOURS * 3600 * 1000,
    hours: TOKEN_HOURS
  }
}
