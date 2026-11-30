/**
 * grantHistoryAchievements 云函数
 * 一键补发历史房间中符合条件的成就（逃单小子、逃单王）
 *
 * 使用方式：
 *   - 模式A（dryRun: true）：只统计不写入，预览待补发列表
 *   - 模式B（dryRun: false）：正式补发
 *
 * 防重复：扫描前预加载所有 isEarned=true 的成就记录，
 *         已获得的 userId+achievementId 组合自动跳过，
 *         补发成功后下次检索不再重复显示。
 *
 * 参数：
 *   - dryRun: boolean（默认 true，安全起见）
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

// 逃单成就规则（与 dissolveRoom 逻辑一致）
const ROOM_ACHIEVEMENT_RULES = [
  {
    id: 'ach_room_zero',
    name: '逃单王',
    // 累计总分在 ±0.05 区间内（几乎完全打平）
    check: (total) => total > -0.05 && total < 0.05,
  },
  {
    id: 'ach_room_near_zero',
    name: '逃单小子',
    // 总分 > -1 且 < 1，但不包含 = 0（已由上面规则处理）
    check: (total) => total !== 0 && total > -1 && total < 1,
  },
]

/**
 * 授予成就（仅对尚未获得的成就写入，防重复）
 * 写入时记录 earnedHistory
 */
async function grantAchievement(userId, achievementId, achievementName) {
  const now = db.serverDate()

  // 查找已有记录
  const existing = await db.collection('user_achievements')
    .where({ userId, achievementId })
    .limit(1)
    .get()

  if (existing.data.length > 0) {
    const rec = existing.data[0]
    if (rec.isEarned) {
      // 已达成，不再重复授予
      return { action: 'already_earned', userId, achievementId }
    } else {
      // 有进度记录但未达成，标记为已达成
      await db.collection('user_achievements').doc(rec._id).update({
        data: {
          isEarned: true,
          earnedAt: now,
          count: 1,
          earnedHistory: [{ earnedAt: now }],
          updatedAt: now,
        },
      })
      return { action: 'newly_earned', userId, achievementId }
    }
  } else {
    // 没有记录，新建
    await db.collection('user_achievements').add({
      data: {
        userId,
        achievementId,
        isEarned: true,
        earnedAt: now,
        count: 1,
        earnedHistory: [{ earnedAt: now }],
        createdAt: now,
        updatedAt: now,
      },
    })
    return { action: 'newly_created', userId, achievementId }
  }
}

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext()

  // 权限校验：仅管理员可操作
  if (!ADMIN_OPENIDS.includes(OPENID)) {
    return { success: false, message: '无权限，仅管理员可操作' }
  }

  const dryRun = event.dryRun !== false // 默认 true（安全模式）

  console.log(`[grantHistoryAchievements] dryRun=${dryRun} 开始扫描...`)

  try {
    // ── 0. 预加载所有已获得的成就，构建防重复 Set ──
    const earnedSet = new Set() // key: `${userId}:${achievementId}`
    let earnedLastId = null
    const EARNED_LIMIT = 100

    while (true) {
      let earnedQuery = db.collection('user_achievements').where({ isEarned: true })
      if (earnedLastId) {
        earnedQuery = db.collection('user_achievements').where({
          isEarned: true,
          _id: _.gt(earnedLastId),
        })
      }
      const earnedRes = await earnedQuery.orderBy('_id', 'asc').limit(EARNED_LIMIT).get()
      if (!earnedRes.data || earnedRes.data.length === 0) break
      for (const rec of earnedRes.data) {
        earnedSet.add(`${rec.userId}:${rec.achievementId}`)
      }
      if (earnedRes.data.length < EARNED_LIMIT) break
      earnedLastId = earnedRes.data[earnedRes.data.length - 1]._id
    }

    console.log(`[grantHistoryAchievements] 已加载 ${earnedSet.size} 条已获得成就记录用于防重复`)

    // ── 1. 获取所有已解散房间 ──
    const allRooms = []
    let lastId = null
    const LIMIT = 100

    while (true) {
      let query = db.collection('rooms').where({ status: 'dissolved' })
      if (lastId) {
        query = db.collection('rooms').where({
          status: 'dissolved',
          _id: _.gt(lastId),
        })
      }
      const res = await query.orderBy('_id', 'asc').limit(LIMIT).get()
      if (!res.data || res.data.length === 0) break
      allRooms.push(...res.data)
      if (res.data.length < LIMIT) break
      lastId = res.data[res.data.length - 1]._id
    }

    console.log(`[grantHistoryAchievements] 共 ${allRooms.length} 个已解散房间`)

    const grantLog = []   // 成功授予/模拟记录
    const skipped = []    // 跳过（不足4局）
    const alreadyEarned = [] // 跳过（已获得，防重复）

    // ── 2. 逐房间处理 ──
    for (const room of allRooms) {
      const roomId = room._id
      const bonusValues = room.bonusValues || {}
      const bonusRate = (room.rules && room.rules.bonus) || 0

      // 查该房间已结算的半庄
      const hanchanRes = await db.collection('hanchan_records')
        .where({
          roomId,
          status: _.in(['confirmed', 'locked']),
        })
        .get()

      const hanchans = hanchanRes.data || []
      const hanchanCount = hanchans.length

      // 不足 4 局跳过
      if (hanchanCount < 4) {
        skipped.push({ roomId, hanchanCount })
        continue
      }

      // 从半庄记录中提取所有参与者（不依赖 memberUserIds）
      const participantIds = new Set()
      const totalScoreMap = {}

      for (const h of hanchans) {
        for (const s of (h.calculatedScores || [])) {
          if (!participantIds.has(s.userId)) {
            participantIds.add(s.userId)
            totalScoreMap[s.userId] = 0
          }
          totalScoreMap[s.userId] += s.calculatedScore || 0
        }
      }
      for (const uid of participantIds) {
        totalScoreMap[uid] += (bonusValues[uid] || 0) * bonusRate
      }

      // 对每个参与者检查成就条件
      for (const uid of participantIds) {
        const total = totalScoreMap[uid]

        for (const rule of ROOM_ACHIEVEMENT_RULES) {
          if (rule.check(total)) {
            const earnedKey = `${uid}:${rule.id}`

            // 防重复：已获得的成就不再计入
            if (earnedSet.has(earnedKey)) {
              alreadyEarned.push({
                roomId,
                userId: uid,
                achievementId: rule.id,
                achievementName: rule.name,
                totalScore: total,
              })
              continue
            }

            console.log(
              `[grant] roomId=${roomId} userId=${uid} total=${total} → ${rule.id} (${rule.name})`
            )

            if (dryRun) {
              // 预览模式：只记录，不写入
              grantLog.push({
                roomId,
                userId: uid,
                totalScore: total,
                achievementId: rule.id,
                achievementName: rule.name,
                result: 'would_grant',
              })
            } else {
              // 正式补发：写入数据库
              const result = await grantAchievement(uid, rule.id, rule.name)
              grantLog.push({
                roomId,
                userId: uid,
                totalScore: total,
                achievementId: rule.id,
                achievementName: rule.name,
                result: result.action,
              })
              // 写入成功后，立即加入已获得 Set，防止同一用户在不同房间重复补发同一成就
              if (result.action !== 'already_earned') {
                earnedSet.add(earnedKey)
              }
            }
          }
        }
      }
    }

    return {
      success: true,
      dryRun,
      totalDissolvedRooms: allRooms.length,
      skippedRooms: skipped.length,
      alreadyEarnedCount: alreadyEarned.length,
      grantCount: grantLog.length,
      grantLog,
      alreadyEarnedLog: alreadyEarned,
      message: dryRun
        ? `【预览模式】找到 ${grantLog.length} 条待补发记录，${alreadyEarned.length} 条已获得跳过。设置 dryRun:false 后重新调用以正式补发。`
        : `【已执行】成功补发 ${grantLog.length} 条成就，${alreadyEarned.length} 条已获得跳过。`,
    }
  } catch (err) {
    console.error('[grantHistoryAchievements]', err)
    return { success: false, message: err.message }
  }
}