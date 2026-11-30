/**
 * drawTile 云函数
 * 小游戏 — 抽一张麻将牌（37 种等概率，可重复抽到）
 *
 * 流程：
 *   1. 获取当前用户 userId
 *   2. 查询 tile_draw_quota 中剩余次数
 *   3. 若 remaining <= 0 → 返回无次数
 *   4. 随机抽取 1 张牌（Math.floor(Math.random() * TILES.length)）
 *   5. 扣减 remaining +1
 *   6. 写入 tile_draws 记录
 *   7. 返回抽到的牌 + 更新后的剩余次数
 */

const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command
const { TILES } = require('./tileData')

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext()

  // ① 获取 userId
  let userId
  try {
    const userRes = await db.collection('users').where({ openid: OPENID }).limit(1).get()
    if (userRes.data.length === 0) {
      // 兼容 _openid 字段
      const userRes2 = await db.collection('users').where({ _openid: OPENID }).limit(1).get()
      if (userRes2.data.length === 0) {
        return { success: false, message: '用户不存在' }
      }
      userId = userRes2.data[0]._id
    } else {
      userId = userRes.data[0]._id
    }
  } catch (err) {
    console.error('[drawTile] getUser error:', err)
    return { success: false, message: '获取用户信息失败' }
  }

  try {
    // ② 确保集合存在
    try { await db.createCollection('tile_draw_quota') } catch (e) { /* 已存在 */ }
    try { await db.createCollection('tile_draws') } catch (e) { /* 已存在 */ }

    // ③ 查询剩余次数
    const quotaRes = await db.collection('tile_draw_quota')
      .where({ userId })
      .limit(1)
      .get()

    let quota
    if (quotaRes.data.length === 0) {
      // 新用户，初始化为 0
      const addRes = await db.collection('tile_draw_quota').add({
        data: {
          userId,
          remaining: 0,
          totalGranted: 0,
          grantHistory: [],
          createdAt: db.serverDate(),
          updatedAt: db.serverDate(),
        },
      })
      quota = { _id: addRes._id, remaining: 0, totalGranted: 0 }
    } else {
      quota = quotaRes.data[0]
    }

    if (quota.remaining <= 0) {
      return { success: false, message: '抽牌次数不足', remaining: 0 }
    }

    // ④ 随机抽一张牌（37 种等概率）
    const tile = TILES[Math.floor(Math.random() * TILES.length)]

    // ⑤ 扣减次数
    await db.collection('tile_draw_quota').doc(quota._id).update({
      data: {
        remaining: _.inc(-1),
        updatedAt: db.serverDate(),
      },
    })

    // ⑥ 写入抽牌记录
    const now = Date.now()
    const tsStr = new Date(now + 8 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19)
    await db.collection('tile_draws').add({
      data: {
        userId,
        tileId: tile.id,
        tileName: tile.name,
        emoji: tile.emoji,
        suit: tile.suit,
        drawnAt: now,
        drawnAtStr: tsStr,
      },
    })

    return {
      success: true,
      tile: {
        id: tile.id,
        name: tile.name,
        emoji: tile.emoji,
        suit: tile.suit,
      },
      remaining: quota.remaining - 1,
    }
  } catch (err) {
    console.error('[drawTile] error:', err)
    return { success: false, message: err.message }
  }
}
