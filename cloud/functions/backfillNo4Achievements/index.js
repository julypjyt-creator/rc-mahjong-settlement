/**
 * backfillNo4Achievements 云函数
 * 一键补发"连续N局不为4位"系列成就（ach_rank_no4_15/20/30/50）
 *
 * 适用场景：这些成就是后加的，之前的历史对局中可能已有人满足条件。
 * 本函数扫描全部已结算半庄，按用户聚合 rank 序列，检测连续不为4位的最大长度，
 * 对已达阈值的用户补发成就。
 *
 * 使用方式：
 *   - dryRun: true（默认）：只统计不写入，预览待补发列表
 *   - dryRun: false：正式补发
 *
 * 防重复：预加载所有 isEarned=true 的相关成就记录，已获得的跳过。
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

// 需要补发的 4 条规则
const NO4_RULES = [
  { id: 'ach_rank_no4_15', threshold: 15 },
  { id: 'ach_rank_no4_20', threshold: 20 },
  { id: 'ach_rank_no4_30', threshold: 30 },
  { id: 'ach_rank_no4_50', threshold: 50 },
]

/**
 * 扫描 rank 序列，返回每条规则的最大连续"不为4位"次数
 */
function scanNo4Streaks(rankHistory) {
  const results = {}
  for (const rule of NO4_RULES) {
    let maxStreak = 0
    let currentStreak = 0
    for (const item of rankHistory) {
      if (item.rank !== 4) {
        currentStreak++
        if (currentStreak > maxStreak) maxStreak = currentStreak
      } else {
        currentStreak = 0
      }
    }
    results[rule.id] = { maxStreak, currentStreak }
  }
  return results
}

/**
 * 补发成就（与 checkAchievements 的 upsertProgress 逻辑一致）
 * 如果已有进度记录但未标记 isEarned，则更新为已达成
 * 如果没有记录，则新建
 */
async function upsertNo4Progress(userId, achievementId, maxStreak, currentStreak, threshold) {
  const existRes = await db.collection('user_achievements')
    .where({ userId, achievementId })
    .limit(1)
    .get()

  const now = new Date()
  const isEarned = maxStreak >= threshold

  if (existRes.data.length > 0) {
    const record = existRes.data[0]
    const updateData = { maxStreak, currentStreak, updatedAt: now }

    if (isEarned && !record.isEarned) {
      updateData.isEarned = true
      updateData.earnedAt = now
      updateData.count = 1
      const earnedHistory = record.earnedHistory || []
      earnedHistory.push({ earnedAt: now })
      updateData.earnedHistory = earnedHistory
      await db.collection('user_achievements').doc(record._id).update({ data: updateData })

      // 自动佩戴
      await autoEquipIfPossible(userId, achievementId)
      return { action: 'newly_earned', userId, achievementId, maxStreak }
    }

    // 普通进度更新
    await db.collection('user_achievements').doc(record._id).update({ data: updateData })
    return { action: 'progress_updated', userId, achievementId, maxStreak }
  }

  // 首次创建
  const initData = {
    userId,
    achievementId,
    isEarned,
    maxStreak,
    currentStreak,
    earnedAt: isEarned ? now : null,
    updatedAt: now,
    createdAt: now,
  }
  if (isEarned) {
    initData.count = 1
    initData.earnedHistory = [{ earnedAt: now }]
  }
  await db.collection('user_achievements').add({ data: initData })

  if (isEarned) {
    await autoEquipIfPossible(userId, achievementId)
    return { action: 'newly_created_earned', userId, achievementId, maxStreak }
  }
  return { action: 'newly_created', userId, achievementId, maxStreak }
}

/**
 * 自动佩戴：佩戴位不足5个时自动加入
 */
async function autoEquipIfPossible(userId, achievementId) {
  try {
    const userRes = await db.collection('users').doc(userId).field({ equippedAchievementIds: true }).get()
    const equippedIds = (userRes.data && userRes.data.equippedAchievementIds) || []
    if (equippedIds.length >= 10) return
    const equippedIdSet = new Set(equippedIds.map(String))
    if (equippedIdSet.has(String(achievementId))) return
    equippedIds.push(String(achievementId))
    await db.collection('users').doc(userId).update({
      data: {
        equippedAchievementIds: equippedIds,
        updatedAt: db.serverDate(),
      },
    })
  } catch (err) {
    console.warn('[backfillNo4] autoEquip failed:', err)
  }
}

exports.main = async (event, context) => {
  const dryRun = event.dryRun !== false // 默认 true

  console.log(`[backfillNo4] dryRun=${dryRun} 开始扫描...`)

  try {
    // ── 0. 预加载已获得的相关成就，构建防重复 Set ──
    const earnedSet = new Set()
    for (const rule of NO4_RULES) {
      let lastId = null
      while (true) {
        let q = db.collection('user_achievements').where({
          achievementId: rule.id,
          isEarned: true,
        })
        if (lastId) {
          q = db.collection('user_achievements').where({
            achievementId: rule.id,
            isEarned: true,
            _id: _.gt(lastId),
          })
        }
        const res = await q.orderBy('_id', 'asc').limit(100).get()
        if (!res.data || res.data.length === 0) break
        for (const rec of res.data) {
          earnedSet.add(`${rec.userId}:${rule.id}`)
        }
        if (res.data.length < 100) break
        lastId = res.data[res.data.length - 1]._id
      }
    }
    console.log(`[backfillNo4] 已加载 ${earnedSet.size} 条已获得记录用于防重复`)

    // ── 1. 获取全部已结算半庄，按 confirmedAt 正序 ──
    const LIMIT = 100
    let lastConfirmedAt = null
    // userId -> [{rank, hanchanId, confirmedAt, roomId}]
    const userRankMap = {}

    while (true) {
      let base = db.collection('hanchan_records')
        .where(_.or([{ status: 'confirmed' }, { status: 'locked' }]))
        .orderBy('confirmedAt', 'asc')
        .limit(LIMIT)

      if (lastConfirmedAt !== null) {
        base = db.collection('hanchan_records')
          .where(_.and([
            _.or([{ status: 'confirmed' }, { status: 'locked' }]),
            { confirmedAt: _.gt(lastConfirmedAt) },
          ]))
          .orderBy('confirmedAt', 'asc')
          .limit(LIMIT)
      }

      const res = await base.get()
      if (!res.data || res.data.length === 0) break

      for (const rec of res.data) {
        const scores = rec.calculatedScores || []
        for (const s of scores) {
          if (!s.userId || s.rank === undefined) continue
          if (!userRankMap[s.userId]) userRankMap[s.userId] = []
          userRankMap[s.userId].push({
            rank: s.rank,
            hanchanId: rec._id,
            confirmedAt: rec.confirmedAt || rec.createdAt,
            roomId: rec.roomId,
          })
        }
      }

      if (res.data.length < LIMIT) break
      lastConfirmedAt = res.data[res.data.length - 1].confirmedAt
    }

    const userIds = Object.keys(userRankMap)
    console.log(`[backfillNo4] 共 ${userIds.length} 位用户有对局记录`)

    // ── 2. 逐用户扫描连续不为4位的 streak ──
    const grantLog = []
    const alreadyEarned = []
    let totalScanned = 0

    for (const userId of userIds) {
      const rankHistory = userRankMap[userId]
      totalScanned++

      const streaks = scanNo4Streaks(rankHistory)

      for (const rule of NO4_RULES) {
        const info = streaks[rule.id]
        if (info.maxStreak >= rule.threshold) {
          const earnedKey = `${userId}:${rule.id}`

          if (earnedSet.has(earnedKey)) {
            alreadyEarned.push({
              userId,
              achievementId: rule.id,
              maxStreak: info.maxStreak,
            })
            continue
          }

          if (dryRun) {
            grantLog.push({
              userId,
              achievementId: rule.id,
              maxStreak: info.maxStreak,
              threshold: rule.threshold,
              totalGames: rankHistory.length,
              result: 'would_grant',
            })
          } else {
            const result = await upsertNo4Progress(
              userId, rule.id, info.maxStreak, info.currentStreak, rule.threshold
            )
            grantLog.push({
              userId,
              achievementId: rule.id,
              maxStreak: info.maxStreak,
              threshold: rule.threshold,
              totalGames: rankHistory.length,
              result: result.action,
            })
            if (result.action !== 'progress_updated') {
              earnedSet.add(earnedKey)
            }
          }
        }
      }
    }

    return {
      success: true,
      dryRun,
      totalUsers: userIds.length,
      totalScanned,
      alreadyEarnedCount: alreadyEarned.length,
      grantCount: grantLog.length,
      grantLog,
      alreadyEarnedLog: alreadyEarned,
      message: dryRun
        ? `【预览模式】找到 ${grantLog.length} 条待补发记录，${alreadyEarned.length} 条已获得跳过。设置 dryRun:false 后重新调用以正式补发。`
        : `【已执行】成功补发 ${grantLog.length} 条成就，${alreadyEarned.length} 条已获得跳过。`,
    }
  } catch (err) {
    console.error('[backfillNo4]', err)
    return { success: false, message: err.message }
  }
}
