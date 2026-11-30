/**
 * getTileCollection 云函数
 * 小游戏 — 获取用户麻将牌收集统计
 *
 * 返回：
 *   remaining:        剩余抽牌次数
 *   totalDraws:       累计抽牌总次数
 *   collectedCount:   已收集牌种数（去重，最多 37）
 *   tileCounts:       [{ id, name, emoji, suit, count, availableCount }] count=累计抽取, availableCount=可用(扣除和牌已用)
 *   suitStats:        [{ suit, suitName, collected, total }] 各花色收集进度
 *   handSubmissionCount: 和牌提交总次数
 *   pendingRewards:   未读奖励汇总（次日首次进入小游戏 tab 弹窗用），无则 null
 *                     { total, dailyScore:{points,count,items:[{day,score,points}]},
 *                       bigScore:{points,count,items:[{date,finalPoint,points}]} }
 *
 * 入参（可选）：
 *   ack: true         标记奖励提醒已读（把 lastRewardNoticeAt 推进到本次最大 grantedAt）
 */

const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command
const { TILES } = require('./tileData')

const SUIT_NAMES = { man: '万子', sou: '索子', pin: '饼子', honor: '字牌' }
const NOTICE_MAX_ITEMS = 5

/** 毫秒时间戳 → 北京时间日期字符串 */
function bjDate(ts) {
  const d = new Date(ts + 8 * 3600 * 1000)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`
}

/** 汇总 quota 中「尚未提醒过」的自动派发奖励 */
function buildPendingRewards(quotaDoc) {
  const lastAt = (quotaDoc && quotaDoc.lastRewardNoticeAt) || 0
  const history = quotaDoc && Array.isArray(quotaDoc.grantHistory) ? quotaDoc.grantHistory : []
  let maxGrantedAt = 0
  const dailyItems = []
  const bigItems = []

  for (const h of history) {
    if (!h || !h.grantedAt || h.grantedAt <= lastAt) continue
    if (h.grantedBy !== 'auto:dailyScore' && h.grantedBy !== 'auto:bigScore') continue
    if (h.grantedAt > maxGrantedAt) maxGrantedAt = h.grantedAt

    if (h.grantedBy === 'auto:dailyScore') {
      const day = h.day || bjDate(h.grantedAt)
      dailyItems.push({
        key: `${day}-${h.grantedAt}`,
        day,
        score: Math.round((h.dailyScore || 0) * 10) / 10,
        points: h.amount || 0,
      })
    } else {
      bigItems.push({
        key: h.hanchanId || String(h.grantedAt),
        date: bjDate(h.grantedAt),
        finalPoint: h.finalPoint || 0,
        points: h.amount || 0,
      })
    }
  }

  if (dailyItems.length === 0 && bigItems.length === 0) {
    return { pendingRewards: null, maxGrantedAt }
  }

  const sum = (arr) => arr.reduce((s, x) => s + (x.points || 0), 0)
  const dailyPoints = sum(dailyItems)
  const bigPoints = sum(bigItems)

  dailyItems.sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0))
  bigItems.sort((a, b) => b.finalPoint - a.finalPoint)

  return {
    pendingRewards: {
      total: dailyPoints + bigPoints,
      dailyScore: { points: dailyPoints, count: dailyItems.length, items: dailyItems.slice(0, NOTICE_MAX_ITEMS) },
      bigScore: { points: bigPoints, count: bigItems.length, items: bigItems.slice(0, NOTICE_MAX_ITEMS) },
    },
    maxGrantedAt,
  }
}

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext()

  // ① 获取 userId
  let userId
  try {
    const userRes = await db.collection('users').where({ openid: OPENID }).limit(1).get()
    if (userRes.data.length === 0) {
      const userRes2 = await db.collection('users').where({ _openid: OPENID }).limit(1).get()
      if (userRes2.data.length === 0) {
        return { success: false, message: '用户不存在' }
      }
      userId = userRes2.data[0]._id
    } else {
      userId = userRes.data[0]._id
    }
  } catch (err) {
    console.error('[getTileCollection] getUser error:', err)
    return { success: false, message: '获取用户信息失败' }
  }

  try {
    // ② 确保集合存在
    try { await db.createCollection('tile_draw_quota') } catch (e) { /* 已存在 */ }
    try { await db.createCollection('tile_draws') } catch (e) { /* 已存在 */ }
    try { await db.createCollection('tile_hand_submissions') } catch (e) { /* 已存在 */ }

    // ③ 查询剩余次数
    const quotaRes = await db.collection('tile_draw_quota')
      .where({ userId })
      .limit(1)
      .get()
    const quotaDoc = quotaRes.data.length > 0 ? quotaRes.data[0] : null
    const remaining = quotaDoc ? (quotaDoc.remaining || 0) : 0

    // ③b 未读奖励提醒（次日首次进入小游戏 tab 弹窗）
    const notice = buildPendingRewards(quotaDoc)

    // ③c 标记已读：把提醒游标推进到本次汇总的最大 grantedAt
    if (event && event.ack === true) {
      if (quotaDoc && notice.maxGrantedAt > ((quotaDoc.lastRewardNoticeAt) || 0)) {
        try {
          await db.collection('tile_draw_quota').doc(quotaDoc._id).update({
            data: { lastRewardNoticeAt: notice.maxGrantedAt, updatedAt: db.serverDate() },
          })
        } catch (e) {
          console.error('[getTileCollection] ack error:', e)
        }
      }
      return { success: true, ack: true }
    }

    // ④ 查询所有抽牌记录（分页获取全量）
    const allDraws = []
    const batchSize = 100
    let offset = 0
    while (true) {
      const batch = await db.collection('tile_draws')
        .where({ userId })
        .skip(offset)
        .limit(batchSize)
        .get()
      allDraws.push(...batch.data)
      if (batch.data.length < batchSize) break
      offset += batchSize
    }

    // ⑤ 按牌种聚合
    const countMap = {}
    for (const draw of allDraws) {
      const tid = draw.tileId
      if (!countMap[tid]) countMap[tid] = 0
      countMap[tid]++
    }

    // ⑤b 查询和牌提交记录 → usedCount（仅已通过的才扣减牌）
    const usedCount = {}
    let handSubmissionCount = 0  // 全部提交数（含待审核/驳回）
    offset = 0
    while (true) {
      const batch = await db.collection('tile_hand_submissions')
        .where({ userId })
        .skip(offset)
        .limit(batchSize)
        .get()
      handSubmissionCount += batch.data.length
      for (const sub of batch.data) {
        // 仅 approved 的才扣减牌
        if (sub.status !== 'approved') continue
        if (sub.tiles && Array.isArray(sub.tiles)) {
          for (const t of sub.tiles) {
            usedCount[t.tileId] = (usedCount[t.tileId] || 0) + (t.count || 0)
          }
        }
      }
      if (batch.data.length < batchSize) break
      offset += batchSize
    }

    // ⑥ 构建 tileCounts（按 TILES 顺序），含 availableCount
    const tileCounts = TILES.map(t => {
      const drawn = countMap[t.id] || 0
      const used = usedCount[t.id] || 0
      return {
        id: t.id,
        name: t.name,
        emoji: t.emoji,
        suit: t.suit,
        special: t.special || false,
        count: drawn,
        availableCount: Math.max(0, drawn - used),
      }
    })

    // ⑦ 各花色统计
    const suitOrder = ['man', 'sou', 'pin', 'honor']
    const suitStats = suitOrder.map(s => {
      const tilesInSuit = TILES.filter(t => t.suit === s)
      const collected = tilesInSuit.filter(t => (countMap[t.id] || 0) > 0).length
      return {
        suit: s,
        suitName: SUIT_NAMES[s],
        collected,
        total: tilesInSuit.length,
      }
    })

    // ⑧ 已收集牌种数
    const collectedCount = Object.keys(countMap).length

    return {
      success: true,
      remaining,
      totalDraws: allDraws.length,
      collectedCount,
      totalTypes: TILES.length,
      tileCounts,
      suitStats,
      handSubmissionCount,
      pendingRewards: notice.pendingRewards,
    }
  } catch (err) {
    console.error('[getTileCollection] error:', err)
    return { success: false, message: err.message }
  }
}
