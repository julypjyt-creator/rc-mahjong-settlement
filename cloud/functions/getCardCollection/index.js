/**
 * getCardCollection 云函数
 * 卡牌图鉴数据（VOL.01）
 *
 * 入参：
 *   token     通行凭证（verifyCardAlbumCode 返回）。不带或失效时只返回统计，不返回卡面数据
 *
 * 返回：
 *   success
 *   volume         'VOL.01'
 *   totalTypes     图鉴总格数
 *   totalOwned     已收录数
 *   percent        收集度百分比
 *   rarityStat     [{ rarity, owned, total }]
 *   unlocked       token 是否有效
 *   cards          仅在 unlocked=true 时返回：[{ no, rarity, made, owned, obtainedAt, source, title, sub, art, story, obtainHint }]
 *
 * 集合：user_cards（userId + cardNo 唯一）
 */

const cloud = require('wx-server-sdk')
const crypto = require('crypto')
const cardData = require('./cardData')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

// 与 verifyCardAlbumCode 保持一致
const TOKEN_SALT = 'rc-card-album-2026'
// 凭证不落本地存储，只在当前页面实例内有效；服务端再压一道 6 小时上限
const TOKEN_MAX_AGE = 6 * 3600 * 1000

function mac(openid, ts) {
  return crypto.createHash('sha256').update(openid + '|' + ts + '|' + TOKEN_SALT).digest('hex').slice(0, 32)
}

function verifyToken(openid, token) {
  if (!openid || !token || typeof token !== 'string') return false
  const parts = token.split('.')
  if (parts.length !== 2) return false
  const ts = parts[0]
  if (!/^\d{10,}$/.test(ts)) return false
  if (mac(openid, ts) !== parts[1]) return false
  if (Date.now() - Number(ts) > TOKEN_MAX_AGE) return false
  return true
}

/** 集合不存在时（错误码 -502005）当成空表处理，第一次发卡才会真正建表 */
async function fetchOwned(userId) {
  const pageSize = 500
  let offset = 0
  let list = []
  try {
    while (true) {
      const res = await db
        .collection('user_cards')
        .where({ userId: userId })
        .skip(offset)
        .limit(pageSize)
        .get()
      list = list.concat(res.data)
      if (res.data.length < pageSize) break
      offset += pageSize
      if (offset > 5000) break
    }
  } catch (e) {
    if (e && (e.errCode === -502005 || String(e.message || '').indexOf('not exist') >= 0)) {
      return []
    }
    throw e
  }
  return list
}

exports.main = async function (event) {
  const { OPENID } = cloud.getWXContext()
  if (!OPENID) {
    return { success: false, message: '无法获取用户信息' }
  }

  try {
    event = event || {}
    const unlocked = verifyToken(OPENID, event.token)

    // 1. 当前用户
    const userRes = await db.collection('users').where({ _openid: OPENID }).limit(1).get()
    if (!userRes.data.length) {
      return { success: false, message: '用户不存在' }
    }
    const userId = userRes.data[0]._id

    // 2. 已收录记录
    const ownedList = await fetchOwned(userId)
    const ownedMap = {}
    for (let i = 0; i < ownedList.length; i++) {
      const rec = ownedList[i]
      ownedMap[rec.cardNo] = rec
    }

    // 3. 合并图鉴
    const skeleton = cardData.buildSkeleton()
    const rarityStatMap = {}
    let totalOwned = 0
    const cards = []

    for (let i = 0; i < skeleton.length; i++) {
      const item = skeleton[i]
      const rec = ownedMap[item.no]
      // 卡牌下架（定义里删掉）后，残留的持有记录不再算已收录，
      // 否则会出现「已拥有但没图」的坏卡面
      const owned = !!rec && item.made

      if (!rarityStatMap[item.rarity]) {
        rarityStatMap[item.rarity] = { rarity: item.rarity, owned: 0, total: 0 }
      }
      rarityStatMap[item.rarity].total += 1
      if (owned) {
        rarityStatMap[item.rarity].owned += 1
        totalOwned += 1
      }

      if (unlocked) {
        // 未收录的卡只返回编号与稀有度，标题/卡面/文案一律不下发（防止抓包剧透）
        const out = {
          no: item.no,
          rarity: item.rarity,
          made: item.made,
          owned: owned
        }
        if (owned) {
          out.obtainedAt = rec.obtainedAt || 0
          out.source = rec.source || ''
          out.title = item.title || ''
          out.sub = item.sub || ''
          out.art = item.art || ''
          out.story = item.story || ''
          out.obtainHint = item.obtainHint || ''
        }
        cards.push(out)
      }
    }

    // 4. 稀有度顺序固定：SSR > SR > R
    const order = ['SSR', 'SR', 'R']
    const rarityStat = []
    for (let i = 0; i < order.length; i++) {
      const s = rarityStatMap[order[i]]
      if (s) rarityStat.push(s)
    }
    // 兜底：万一以后加了别的等级
    Object.keys(rarityStatMap).forEach(function (k) {
      if (order.indexOf(k) < 0) rarityStat.push(rarityStatMap[k])
    })

    const totalTypes = cardData.TOTAL
    return {
      success: true,
      volume: cardData.VOLUME,
      totalTypes: totalTypes,
      totalOwned: totalOwned,
      percent: totalTypes > 0 ? Math.round((totalOwned / totalTypes) * 100) : 0,
      rarityStat: rarityStat,
      unlocked: unlocked,
      cards: unlocked ? cards : []
    }
  } catch (e) {
    console.error('[getCardCollection] failed:', e)
    return { success: false, message: e.message || '查询失败' }
  }
}
