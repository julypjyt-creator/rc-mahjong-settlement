/**
 * grantCard 云函数
 * 给用户发卡（v1 只有管理员手动派发，后续「成就联动 / 结算掉落」直接复用本函数）
 *
 * 权限：仅 ADMIN_OPENIDS
 *
 * 入参：
 *   cardNos   卡号数组，如 ['008'] 或 ['001','033']（也可传字符串 cardNo）
 *   userId    目标用户 users._id，不传 = 发给自己
 *   source    来源标记，默认 'manual'
 *
 * 返回：success + granted[]（新发出去的）+ skipped[]（已经有了）
 *
 * 集合：user_cards（userId + cardNo）
 */

const cloud = require('wx-server-sdk')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

// 管理员 openid 白名单（与 grantAchievementToUser / dissolveRoom 一致）
// 管理员 openid 白名单：读云函数环境变量 ADMIN_OPENIDS（逗号分隔）
// 未配置时为空数组 —— 管理员功能全部关闭。开源版不写死任何 openid
const ADMIN_OPENIDS = (process.env.ADMIN_OPENIDS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)

// 卡号上限，和 cardData.js 的 TOTAL 保持一致
const MAX_CARD_NO = 36

function pad3(n) {
  let s = String(n)
  while (s.length < 3) s = '0' + s
  return s
}

function normalizeNos(event) {
  let raw = event.cardNos
  if (!raw) raw = event.cardNo
  if (!raw) return []
  if (!Array.isArray(raw)) raw = [raw]
  const out = []
  for (let i = 0; i < raw.length; i++) {
    const no = pad3(String(raw[i]).trim())
    if (!/^\d{3}$/.test(no)) return null
    const n = parseInt(no, 10)
    if (n < 1 || n > MAX_CARD_NO) return null
    if (out.indexOf(no) < 0) out.push(no)
  }
  return out
}

/** 集合不存在时自动创建（第一次发卡会走到） */
async function ensureCollection() {
  try {
    await db.createCollection('user_cards')
  } catch (e) {
    // 已存在会报错，忽略
    console.log('[grantCard] createCollection skipped:', e.errCode, e.message)
  }
}

async function addOne(doc) {
  try {
    await db.collection('user_cards').add({ data: doc })
    return true
  } catch (e) {
    if (e && (e.errCode === -502005 || String(e.message || '').indexOf('not exist') >= 0)) {
      await ensureCollection()
      await db.collection('user_cards').add({ data: doc })
      return true
    }
    throw e
  }
}

exports.main = async function (event) {
  const { OPENID } = cloud.getWXContext()

  if (!ADMIN_OPENIDS.includes(OPENID)) {
    return { success: false, message: '无权限，仅管理员可操作' }
  }

  const nos = normalizeNos(event || {})
  if (!nos || !nos.length) {
    return { success: false, message: '参数错误：cardNos 应为 001 ~ ' + pad3(MAX_CARD_NO) }
  }

  try {
    // 目标用户：不传则发给自己
    let userId = (event && event.userId) || ''
    if (!userId) {
      const self = await db.collection('users').where({ _openid: OPENID }).limit(1).get()
      if (!self.data.length) {
        return { success: false, message: '用户不存在' }
      }
      userId = self.data[0]._id
    }

    const source = (event && event.source) || 'manual'
    const now = Date.now()
    const granted = []
    const skipped = []

    // 先查已持有，避免重复
    let owned = []
    try {
      const res = await db
        .collection('user_cards')
        .where({ userId: userId, cardNo: db.command.in(nos) })
        .limit(100)
        .get()
      owned = res.data.map(function (r) {
        return r.cardNo
      })
    } catch (e) {
      if (!(e && (e.errCode === -502005 || String(e.message || '').indexOf('not exist') >= 0))) {
        throw e
      }
      await ensureCollection()
    }

    for (let i = 0; i < nos.length; i++) {
      const no = nos[i]
      if (owned.indexOf(no) >= 0) {
        skipped.push(no)
        continue
      }
      await addOne({
        userId: userId,
        cardNo: no,
        obtainedAt: now,
        source: source,
        isNew: true
      })
      granted.push(no)
    }

    return { success: true, userId: userId, granted: granted, skipped: skipped }
  } catch (e) {
    console.error('[grantCard] failed:', e)
    return { success: false, message: e.message || '发卡失败' }
  }
}
