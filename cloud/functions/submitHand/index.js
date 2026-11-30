/**
 * submitHand 云函数
 * 小游戏 — 提交和牌（14 张牌）
 *
 * 输入：
 *   tiles: [{ tileId, count }]  — 选中的牌，count 之和必须 = 14
 *
 * 流程：
 *   1. 获取 userId
 *   2. 校验 tiles 总数 = 14
 *   3. 查询用户所有抽牌记录 → drawnCount[tileId]
 *   4. 查询用户所有未驳回的和牌提交 → usedCount[tileId]
 *   5. 校验每种牌 availableCount = drawnCount - usedCount >= 请求数量
 *   6. 写入 tile_hand_submissions 记录（status: pending）
 *   7. 返回成功
 */

const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command
const { TILES } = require('./tileData')

const TILE_MAP = {}
TILES.forEach(t => { TILE_MAP[t.id] = t })

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext()
  const { tiles } = event

  // ① 参数校验
  if (!tiles || !Array.isArray(tiles) || tiles.length === 0) {
    return { success: false, message: '请选择牌' }
  }

  let totalCount = 0
  for (const item of tiles) {
    if (!item.tileId || !item.count || item.count < 1) {
      return { success: false, message: '牌数据格式错误' }
    }
    if (!TILE_MAP[item.tileId]) {
      return { success: false, message: '未知牌种: ' + item.tileId }
    }
    totalCount += item.count
  }

  if (totalCount !== 14) {
    return { success: false, message: '和牌必须恰好 14 张，当前 ' + totalCount + ' 张' }
  }

  // ② 获取 userId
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
    console.error('[submitHand] getUser error:', err)
    return { success: false, message: '获取用户信息失败' }
  }

  try {
    // ③ 确保集合存在
    try { await db.createCollection('tile_draws') } catch (e) { /* 已存在 */ }
    try { await db.createCollection('tile_hand_submissions') } catch (e) { /* 已存在 */ }

    // ④ 查询所有抽牌记录 → drawnCount
    const drawnCount = {}
    let offset = 0
    const batchSize = 100
    while (true) {
      const batch = await db.collection('tile_draws')
        .where({ userId })
        .skip(offset)
        .limit(batchSize)
        .get()
      for (const draw of batch.data) {
        drawnCount[draw.tileId] = (drawnCount[draw.tileId] || 0) + 1
      }
      if (batch.data.length < batchSize) break
      offset += batchSize
    }

    // ⑤ 查询已通过的和牌提交 → usedCount（仅 approved 扣减，pending 不占牌）
    const usedCount = {}
    offset = 0
    while (true) {
      const batch = await db.collection('tile_hand_submissions')
        .where({ userId, status: 'approved' })
        .skip(offset)
        .limit(batchSize)
        .get()
      for (const sub of batch.data) {
        if (sub.tiles && Array.isArray(sub.tiles)) {
          for (const t of sub.tiles) {
            usedCount[t.tileId] = (usedCount[t.tileId] || 0) + (t.count || 0)
          }
        }
      }
      if (batch.data.length < batchSize) break
      offset += batchSize
    }

    // ⑥ 校验每种牌可用数量
    const submissionTiles = []
    for (const item of tiles) {
      const drawn = drawnCount[item.tileId] || 0
      const used = usedCount[item.tileId] || 0
      const available = drawn - used
      if (available < item.count) {
        const tileName = TILE_MAP[item.tileId].name
        return {
          success: false,
          message: tileName + ' 可用 ' + available + ' 张，不足 ' + item.count + ' 张',
        }
      }
      // 累加 usedCount 防止同一提交内重复计算
      usedCount[item.tileId] = used + item.count

      const tile = TILE_MAP[item.tileId]
      submissionTiles.push({
        tileId: item.tileId,
        name: tile.name,
        emoji: tile.emoji,
        suit: tile.suit,
        count: item.count,
      })
    }

    // ⑦ 写入提交记录
    const now = Date.now()
    const tsStr = new Date(now + 8 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19)
    const addRes = await db.collection('tile_hand_submissions').add({
      data: {
        userId,
        tiles: submissionTiles,
        totalCount: 14,
        status: 'pending',
        submittedAt: now,
        submittedAtStr: tsStr,
        reviewedAt: null,
        reviewedBy: null,
        reviewNote: '',
      },
    })

    return {
      success: true,
      submissionId: addRes._id,
      message: '提交成功，等待审核',
    }
  } catch (err) {
    console.error('[submitHand] error:', err)
    return { success: false, message: err.message }
  }
}
