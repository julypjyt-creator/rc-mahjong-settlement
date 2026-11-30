/**
 * grantTileDraws 云函数
 * 管理员给指定用户派发抽牌次数 + 全员配额查看/重置
 * 权限：仅 ADMIN_OPENIDS 中的 openid 可调用
 *
 * action 取值：
 *   'grant' (默认)：派发次数
 *     入参：users: [{userId, nickname}] 或 userId/nickname（兼容单用户）
 *           amount: 正整数
 *           reason: 可选
 *   'list'：列出全员配额（含昵称、剩余次数、累计派发）
 *   'reset'：重置配额
 *     入参：userId（单个重置）或 resetAll: true（全员清零）
 */

const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

// 管理员 openid 白名单：读云函数环境变量 ADMIN_OPENIDS（逗号分隔）
// 未配置时为空数组 —— 管理员功能全部关闭。开源版不写死任何 openid
const ADMIN_OPENIDS = (process.env.ADMIN_OPENIDS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext()

  // ① 权限校验
  if (!ADMIN_OPENIDS.includes(OPENID)) {
    return { success: false, message: '无权限，仅管理员可操作' }
  }

  const { action } = event
  if (action === 'list') return _listAllQuota()
  if (action === 'reset') return _resetQuota(event)
  if (action === 'history') return _history()
  return _grant(event, OPENID)
}

// ───────── 派发 ─────────
async function _grant(event, operatorOpenid) {
  const { userId, users, amount, reason, nickname } = event

  // 兼容多用户和单用户
  let targetUsers = []
  if (Array.isArray(users) && users.length > 0) {
    targetUsers = users
  } else if (userId) {
    targetUsers = [{ userId, nickname: nickname || '' }]
  } else {
    return { success: false, message: '参数缺失：userId 或 users 必填' }
  }

  const amt = parseInt(amount, 10)
  if (!amt || amt <= 0) {
    return { success: false, message: '派发次数必须为正整数' }
  }

  try {
    try { await db.createCollection('tile_draw_quota') } catch (e) { /* 已存在 */ }

    const grantEntry = {
      grantedAt: Date.now(),
      amount: amt,
      reason: reason || '管理员派发',
      grantedBy: operatorOpenid,
    }

    const targetIds = targetUsers.map(u => u.userId)

    // ① 一次性查出已存在的配额记录（按 50 一批）
    const IN_BATCH = 50
    const existingMap = {}
    for (let i = 0; i < targetIds.length; i += IN_BATCH) {
      const batchIds = targetIds.slice(i, i + IN_BATCH)
      const res = await db.collection('tile_draw_quota')
        .where({ userId: _.in(batchIds) })
        .limit(1000)
        .get()
      res.data.forEach(r => { existingMap[r.userId] = r })
    }

    // ② 拆分已有 / 新增，并并行写入
    const updateTasks = []
    const insertTasks = []
    const results = []

    for (const u of targetUsers) {
      const existing = existingMap[u.userId]
      if (existing) {
        updateTasks.push(
          db.collection('tile_draw_quota').doc(existing._id).update({
            data: {
              remaining: _.inc(amt),
              totalGranted: _.inc(amt),
              grantHistory: _.push(grantEntry),
              updatedAt: db.serverDate(),
            },
          }).then(() => {
            results.push({ userId: u.userId, nickname: u.nickname, ok: true })
          }).catch(err => {
            console.error('[grantTileDraws] update error:', u.userId, err)
            results.push({ userId: u.userId, nickname: u.nickname, ok: false, error: err.message })
          })
        )
      } else {
        insertTasks.push(
          db.collection('tile_draw_quota').add({
            data: {
              userId: u.userId,
              remaining: amt,
              totalGranted: amt,
              grantHistory: [grantEntry],
              createdAt: db.serverDate(),
              updatedAt: db.serverDate(),
            },
          }).then(() => {
            results.push({ userId: u.userId, nickname: u.nickname, ok: true })
          }).catch(err => {
            console.error('[grantTileDraws] insert error:', u.userId, err)
            results.push({ userId: u.userId, nickname: u.nickname, ok: false, error: err.message })
          })
        )
      }
    }

    // ③ 并行执行所有写入
    await Promise.all([...updateTasks, ...insertTasks])

    const okCount = results.filter(r => r.ok).length
    return {
      success: true,
      message: `成功派发 ${amt} 次抽牌给 ${okCount}/${targetUsers.length} 位用户`,
      results,
    }
  } catch (err) {
    console.error('[grantTileDraws] grant error:', err)
    return { success: false, message: err.message }
  }
}

// ───────── 列出全员配额 ─────────
async function _listAllQuota() {
  try {
    try { await db.createCollection('tile_draw_quota') } catch (e) { /* 已存在 */ }

    const MAX_LIMIT = 100
    const countRes = await db.collection('tile_draw_quota').count()
    const total = countRes.total
    const batchTimes = Math.ceil(total / MAX_LIMIT)

    const allRecords = []
    for (let i = 0; i < batchTimes; i++) {
      const res = await db.collection('tile_draw_quota')
        .skip(i * MAX_LIMIT)
        .limit(MAX_LIMIT)
        .get()
      allRecords.push(...res.data)
    }

    // 批量查用户昵称（where in 每批最多 20）
    const userIds = allRecords.map(r => r.userId)
    const userMap = {}
    const BATCH = 20
    for (let i = 0; i < userIds.length; i += BATCH) {
      const batch = userIds.slice(i, i + BATCH)
      const userRes = await db.collection('users')
        .where({ _id: _.in(batch) })
        .get()
      userRes.data.forEach(u => {
        userMap[u._id] = u
      })
    }

    const list = allRecords.map(r => ({
      userId: r.userId,
      nickname: userMap[r.userId] ? userMap[r.userId].nickname : '未知用户',
      avatarUrl: userMap[r.userId] ? userMap[r.userId].avatarUrl : '',
      remaining: r.remaining || 0,
      totalGranted: r.totalGranted || 0,
      lastGrantAt: r.grantHistory && r.grantHistory.length > 0
        ? r.grantHistory[r.grantHistory.length - 1].grantedAt
        : null,
    })).sort((a, b) => b.remaining - a.remaining)

    return {
      success: true,
      data: { list, total: list.length },
    }
  } catch (err) {
    console.error('[grantTileDraws] list error:', err)
    return { success: false, message: err.message }
  }
}

// ───────── 派发历史（扁平化） ─────────
async function _history() {
  try {
    try { await db.createCollection('tile_draw_quota') } catch (e) { /* 已存在 */ }

    const MAX_LIMIT = 100
    const countRes = await db.collection('tile_draw_quota').count()
    const total = countRes.total
    const batchTimes = Math.ceil(total / MAX_LIMIT)

    const allRecords = []
    for (let i = 0; i < batchTimes; i++) {
      const res = await db.collection('tile_draw_quota')
        .skip(i * MAX_LIMIT)
        .limit(MAX_LIMIT)
        .get()
      allRecords.push(...res.data)
    }

    // 批量查用户昵称
    const userIds = [...new Set(allRecords.map(r => r.userId))]
    const userMap = {}
    const BATCH = 20
    for (let i = 0; i < userIds.length; i += BATCH) {
      const batch = userIds.slice(i, i + BATCH)
      const userRes = await db.collection('users')
        .where({ _id: _.in(batch) })
        .get()
      userRes.data.forEach(u => { userMap[u._id] = u })
    }

    // 扁平化所有 grantHistory
    const entries = []
    for (const r of allRecords) {
      const nickname = userMap[r.userId] ? userMap[r.userId].nickname : '未知用户'
      const history = r.grantHistory || []
      for (const h of history) {
        entries.push({
          grantedAt: h.grantedAt,
          amount: h.amount,
          reason: h.reason || '',
          grantedBy: h.grantedBy || '',
          userId: r.userId,
          nickname,
        })
      }
    }

    // 按时间降序
    entries.sort((a, b) => (b.grantedAt || 0) - (a.grantedAt || 0))

    return {
      success: true,
      data: {
        entries,
        total: entries.length,
        totalAmount: entries.reduce((s, e) => s + (e.amount || 0), 0),
        uniqueUsers: userIds.length,
      },
    }
  } catch (err) {
    console.error('[grantTileDraws] history error:', err)
    return { success: false, message: err.message }
  }
}

// ───────── 重置配额 ─────────
async function _resetQuota(event) {
  const { userId, resetAll } = event

  if (resetAll) {
    try {
      const countRes = await db.collection('tile_draw_quota').count()
      const total = countRes.total
      const MAX_LIMIT = 100
      const batchTimes = Math.ceil(total / MAX_LIMIT)

      // 收集所有 _id 后用 update where 一次性批量改
      const allIds = []
      for (let i = 0; i < batchTimes; i++) {
        const res = await db.collection('tile_draw_quota')
          .skip(i * MAX_LIMIT)
          .limit(MAX_LIMIT)
          .field({ _id: true })
          .get()
        res.data.forEach(r => allIds.push(r._id))
      }

      if (allIds.length === 0) {
        return { success: true, message: '暂无配额记录', resetCount: 0 }
      }

      // 并行批量更新（按 50 一批避免单次 _id 过多）
      const UPDATE_BATCH = 50
      const updateTasks = []
      for (let i = 0; i < allIds.length; i += UPDATE_BATCH) {
        const batchIds = allIds.slice(i, i + UPDATE_BATCH)
        updateTasks.push(
          db.collection('tile_draw_quota')
            .where({ _id: _.in(batchIds) })
            .update({
              data: {
                remaining: 0,
                updatedAt: db.serverDate(),
              },
            })
        )
      }
      await Promise.all(updateTasks)

      return {
        success: true,
        message: `已将 ${allIds.length} 位用户的剩余次数清零`,
        resetCount: allIds.length,
      }
    } catch (err) {
      console.error('[grantTileDraws] reset all error:', err)
      return { success: false, message: err.message }
    }
  } else if (userId) {
    try {
      const quotaRes = await db.collection('tile_draw_quota')
        .where({ userId })
        .limit(1)
        .get()
      if (quotaRes.data.length === 0) {
        return { success: false, message: '用户配额记录不存在' }
      }
      await db.collection('tile_draw_quota').doc(quotaRes.data[0]._id).update({
        data: {
          remaining: 0,
          updatedAt: db.serverDate(),
        },
      })
      return { success: true, message: '已将该用户剩余次数清零' }
    } catch (err) {
      console.error('[grantTileDraws] reset one error:', err)
      return { success: false, message: err.message }
    }
  } else {
    return { success: false, message: '参数缺失：userId 或 resetAll 必填' }
  }
}
