/**
 * checkAchievements 云函数
 * 结算后自动判定并授予成就
 *
 * 调用时机：confirmHanchan 结算成功后由前端异步调用
 * 参数：{ userId } （可选，不传则从 OPENID 推断）
 *
 * 判定规则（跨房间，按 confirmedAt 时间顺序）：
 *   对局顺位：连续 N 次 rank=1/4/≠1/∈{2,3}
 *   对局分数：单局打点0/80000+/100000+、精准控分、三人同分
 *   活跃时间：凌晨2-5点完成对局
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

// ====== 对局顺位成就规则 ======
const CONSECUTIVE_RULES = [
  // 连续1位
  { id: 'ach_rank_1_4', match: (r) => r === 1, threshold: 4 },
  { id: 'ach_rank_1_6', match: (r) => r === 1, threshold: 6 },
  // 连续4位
  { id: 'ach_rank_4_4', match: (r) => r === 4, threshold: 4 },
  { id: 'ach_rank_4_6', match: (r) => r === 4, threshold: 6 },
  // 连续非1位
  { id: 'ach_rank_no1_10', match: (r) => r !== 1, threshold: 10 },
  { id: 'ach_rank_no1_15', match: (r) => r !== 1, threshold: 15 },
  { id: 'ach_rank_no1_20', match: (r) => r !== 1, threshold: 20 },
  { id: 'ach_rank_no1_30', match: (r) => r !== 1, threshold: 30 },
  { id: 'ach_rank_no1_50', match: (r) => r !== 1, threshold: 50 },
  // 连续非4位
  { id: 'ach_rank_no4_15', match: (r) => r !== 4, threshold: 15 },
  { id: 'ach_rank_no4_20', match: (r) => r !== 4, threshold: 20 },
  { id: 'ach_rank_no4_30', match: (r) => r !== 4, threshold: 30 },
  { id: 'ach_rank_no4_50', match: (r) => r !== 4, threshold: 50 },
  // 连续中庸（2位或3位）
  { id: 'ach_rank_23_10', match: (r) => r === 2 || r === 3, threshold: 10 },
  { id: 'ach_rank_23_15', match: (r) => r === 2 || r === 3, threshold: 15 },
  { id: 'ach_rank_23_20', match: (r) => r === 2 || r === 3, threshold: 20 },
]

// ====== 对局分数成就规则（单局判定） ======
// 每条规则接收 { finalPoint, rank, allScores } 返回是否达成
const SCORE_RULES = [
  // 0分
  {
    id: 'ach_score_0',
    check: (d) => d.finalPoint === 0,
  },
  // 精准控分：0分且非4位
  {
    id: 'ach_score_exact_no4',
    check: (d) => d.finalPoint === 0 && d.rank !== 4,
  },
  // 不诗人：80000+
  {
    id: 'ach_score_80k',
    check: (d) => d.finalPoint >= 80000,
  },
  // 你自己玩吧：100000+（且场上分数总计10w）
  {
    id: 'ach_score_100k',
    check: (d) => d.finalPoint >= 100000,
  },
  // 精准控分：≤27000拿1位
  {
    id: 'ach_score_27k_first',
    check: (d) => d.rank === 1 && d.finalPoint <= 27000,
  },
  // 精准控分king：≤26000拿1位
  {
    id: 'ach_score_26k_first',
    check: (d) => d.rank === 1 && d.finalPoint <= 26000,
  },
]

// ====== 三人同分（特殊规则，需要看全部4人分数） ======
const SCORE_3SAME_ID = 'ach_score_3same'

// ====== 活跃时间成就规则 ======
// 判定规则：confirmedAt（数字型 timestamp ms）对应的北京时间 02:00-05:00
const TIME_RULES = [
  {
    id: 'ach_late_night',
    check: (confirmedAt) => {
      // confirmedAt 是数字型 timestamp（毫秒），epoch 是 UTC
      // 正确做法：getUTCHours() + 8 得到北京小时
      const ts = typeof confirmedAt === 'number' ? confirmedAt : new Date(confirmedAt).getTime()
      if (!ts || ts < 1000000000000) return false
      const utcHours = new Date(ts).getUTCHours()
      const bjHour = (utcHours + 8) % 24
      return bjHour >= 2 && bjHour < 5
    },
  },
]

// ====== 对局数量成就规则（按自然月统计） ======
// 描述：单月（每月1日00:00 至 下月1日00:00）对局数
const MONTHLY_RULES = [
  { id: 'ach_month_100', threshold: 100 },
  { id: 'ach_month_150', threshold: 150 },
  { id: 'ach_month_200', threshold: 200 },
]

// ====== 长期留存成就规则（累计总对局数） ======
const TOTAL_RULES = [
  { id: 'ach_total_100', threshold: 100 },
  { id: 'ach_total_1000', threshold: 1000 },
]

// ====== cos🦀 成就规则（两次役满的时间间隔） ======
// 描述：两次和到役满的时间间隔不足 N 天/月
// 阈值单位：毫秒
const YAKUMAN_RULES = [
  { id: 'ach_yakuman_1w',  thresholdMs: 7 * 24 * 3600 * 1000 },   // 1周
  { id: 'ach_yakuman_1m',  thresholdMs: 30 * 24 * 3600 * 1000 },  // 1个月（按30天算）
]

/**
 * 查询用户所有已结算对局的 rank 序列（按时间正序：旧→新）
 * @param {string} userId
 * @returns {Promise<Array<{rank:number, finalPoint:number, hanchanId:string, confirmedAt:number, roomId:string, allScores:Array}>>}
 */
async function fetchUserRankHistory(userId) {
  // 云数据库单次最多查 100 条，需要分页获取全部记录
  const LIMIT = 100
  let allRecords = []
  let lastConfirmedAt = null

  while (true) {
    const query = db.collection('hanchan_records')
      .where(_.or([
        { status: 'confirmed' },
        { status: 'locked' },
      ]))

    let base = query.orderBy('confirmedAt', 'asc').limit(LIMIT)

    if (lastConfirmedAt !== null) {
      base = base.where(_.and([
        _.or([{ status: 'confirmed' }, { status: 'locked' }]),
        { confirmedAt: _.gt(lastConfirmedAt) },
      ]))
    }

    const res = await base.get()

    if (!res.data || res.data.length === 0) break

    // 从每条记录中提取该用户的 rank 和分数
    const userRanks = []
    for (const rec of res.data) {
      const scores = rec.calculatedScores || []
      const selfScore = scores.find((s) => s.userId === userId)
      if (selfScore && selfScore.rank !== undefined) {
        userRanks.push({
          rank: selfScore.rank,
          finalPoint: selfScore.finalPoint || 0,
          hanchanId: rec._id,
          confirmedAt: rec.confirmedAt || rec.createdAt,
          roomId: rec.roomId,
          allScores: scores.map((s) => ({
            userId: s.userId,
            finalPoint: s.finalPoint || 0,
            rank: s.rank,
          })),
        })
      }
    }

    allRecords = allRecords.concat(userRanks)

    if (res.data.length < LIMIT) break // 已到末页
    lastConfirmedAt = res.data[res.data.length - 1].confirmedAt
  }

  return allRecords
}

/**
 * 查询用户所有役满记录的时间（按 confirmedAt 正序）
 * 从 hanchan_records 中筛选出该用户标记了 yakuman 的已结算对局
 * @param {string} userId
 * @returns {Promise<number[]>} 时间戳数组（毫秒），正序排列
 */
async function fetchYakumanHistory(userId) {
  const LIMIT = 100
  let allTimes = []
  let lastConfirmedAt = null

  while (true) {
    let base = db.collection('hanchan_records')
      .where(_.or([{ status: 'confirmed' }, { status: 'locked' }]))
      .orderBy('confirmedAt', 'asc')
      .limit(LIMIT)

    if (lastConfirmedAt !== null) {
      base = base.where(_.and([
        _.or([{ status: 'confirmed' }, { status: 'locked' }]),
        { confirmedAt: _.gt(lastConfirmedAt) },
      ]))
    }

    const res = await base.get()
    if (!res.data || res.data.length === 0) break

    for (const rec of res.data) {
      if (!rec.inputs) continue
      const hasYakuman = rec.inputs.some(
        (inp) => inp.userId === userId &&
          inp.limitTag && inp.limitTag.split(',').includes('yakuman')
      )
      if (hasYakuman && rec.confirmedAt) {
        // confirmedAt 可能是数字时间戳或 Date 对象，统一转成毫秒时间戳
        const t = new Date(rec.confirmedAt).getTime()
        if (!isNaN(t)) allTimes.push(t)
      }
    }

    if (res.data.length < LIMIT) break
    lastConfirmedAt = res.data[res.data.length - 1].confirmedAt
  }

  // 去重并排序（已经正序查询，但以防万一）
  const uniqueTimes = [...new Set(allTimes)].sort((a, b) => a - b)
  return uniqueTimes
}

/**
 * 扫描 rank 序列，返回每种匹配规则的最大连续次数和当前连续次数
 * @param {Array} rankHistory - 按 confirmedAt 正序的 rank 记录数组
 * @returns {Map<string, {maxStreak:number, currentStreak:number}>}
 */
function scanStreaks(rankHistory) {
  const results = new Map()

  for (const rule of CONSECUTIVE_RULES) {
    let maxStreak = 0
    let currentStreak = 0
    let completedStreaks = 0 // 达到阈值的独立连续段数

    for (const item of rankHistory) {
      if (rule.match(item.rank)) {
        currentStreak++
        if (currentStreak > maxStreak) {
          maxStreak = currentStreak
        }
      } else {
        if (currentStreak >= rule.threshold) {
          completedStreaks++
        }
        currentStreak = 0
      }
    }
    // 末尾仍在进行的连续段也计入
    if (currentStreak >= rule.threshold) {
      completedStreaks++
    }

    results.set(rule.id, {
      maxStreak,
      currentStreak, // 序列末尾的连续次数（断档则为0）
      completedStreaks,
    })
  }

  return results
}

/**
 * 更新或插入成就进度（每次结算都更新，达成时标记 isEarned）
 * 已获得后，若 completedStreaks 增加，则同步 count + earnedHistory
 * @param {string} userId
 * @param {string} achievementId
 * @param {number} maxStreak  - 历史最大连续
 * @param {number} currentStreak - 当前连续
 * @param {number} threshold   - 达成阈值
 * @param {number} completedStreaks - 达到阈值的独立连续段数
 * @returns {Promise<{isNew:boolean, justEarned:boolean, reGranted:number}>}
 */
async function upsertProgress(userId, achievementId, maxStreak, currentStreak, threshold, completedStreaks) {
  try {
    const existRes = await db.collection('user_achievements')
      .where({ userId, achievementId })
      .limit(1)
      .get()

    const now = new Date()
    const isEarned = maxStreak >= threshold

    if (existRes.data.length > 0) {
      const record = existRes.data[0]
      const updateData = {
        maxStreak,
        currentStreak,
        updatedAt: now,
      }

      // 从未达成 → 现在达成：标记 earnedAt，首次获得
      if (isEarned && !record.isEarned) {
        const targetCount = completedStreaks || 1
        updateData.isEarned = true
        updateData.earnedAt = now
        updateData.count = targetCount
        const earnedHistory = record.earnedHistory || []
        for (let i = 0; i < targetCount; i++) {
          earnedHistory.push({ earnedAt: now })
        }
        updateData.earnedHistory = earnedHistory
        await db.collection('user_achievements').doc(record._id).update({ data: updateData })
        console.log(`[checkAchievements] 成就达成！${achievementId}, maxStreak=${maxStreak}, completedStreaks=${completedStreaks}`)
        await autoEquipIfPossible(userId, achievementId)
        return { isNew: false, justEarned: true, reGranted: 0 }
      }

      // 已达成，检查是否有新的连续段
      if (isEarned && record.isEarned && completedStreaks > (record.count || 1)) {
        const newCount = completedStreaks - (record.count || 1)
        updateData.count = completedStreaks
        updateData.earnedAt = now
        const earnedHistory = record.earnedHistory || []
        for (let i = 0; i < newCount; i++) {
          earnedHistory.push({ earnedAt: now })
        }
        updateData.earnedHistory = earnedHistory
        console.log(`[checkAchievements] 成就再次达成！${achievementId}, completedStreaks=${completedStreaks}, +${newCount}`)
      }

      // 普通进度更新
      await db.collection('user_achievements').doc(record._id).update({ data: updateData })
      return { isNew: false, justEarned: false, reGranted: 0 }
    }

    // 首次创建进度记录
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
      const targetCount = completedStreaks || 1
      initData.count = targetCount
      const earnedHistory = []
      for (let i = 0; i < targetCount; i++) {
        earnedHistory.push({ earnedAt: now })
      }
      initData.earnedHistory = earnedHistory
    }

    await db.collection('user_achievements').add({ data: initData })

    if (isEarned) {
      console.log(`[checkAchievements] 首次达成成就！${achievementId}, maxStreak=${maxStreak}, completedStreaks=${completedStreaks}`)
      await autoEquipIfPossible(userId, achievementId)
      return { isNew: true, justEarned: true, reGranted: 0 }
    }
    return { isNew: true, justEarned: false, reGranted: 0 }
  } catch (err) {
    console.error(`[checkAchievements] upsertProgress error for ${achievementId}:`, err)
    return { isNew: false, justEarned: false, reGranted: 0 }
  }
}

/**
 * 授予一次性成就（仅获得一次，不可重复）
 * 已获得则跳过，未获得则首次授予
 * @param {string} userId
 * @param {string} achievementId
 * @returns {Promise<{justEarned:boolean}>}
 */
async function grantOnce(userId, achievementId) {
  try {
    const existRes = await db.collection('user_achievements')
      .where({ userId, achievementId })
      .limit(1)
      .get()

    if (existRes.data.length > 0 && existRes.data[0].isEarned) {
      return { justEarned: false }
    }

    return grantSimple(userId, achievementId)
  } catch (err) {
    console.error(`[checkAchievements] grantOnce error for ${achievementId}:`, err)
    return { justEarned: false }
  }
}

/**
 * 授予每月一次成就（同一个月内不可重复获得，跨月可再次获得）
 * @param {string} userId
 * @param {string} achievementId
 * @param {string} monthKey - 当前月份键，如 "2026-07"（北京时间）
 * @returns {Promise<{justEarned:boolean}>}
 */
async function grantMonthlyOnce(userId, achievementId, monthKey) {
  try {
    const existRes = await db.collection('user_achievements')
      .where({ userId, achievementId })
      .limit(1)
      .get()

    const now = new Date()

    if (existRes.data.length > 0) {
      const record = existRes.data[0]

      // 已获得过，检查本月是否已获得
      if (record.isEarned) {
        const earnedHistory = record.earnedHistory || []
        const alreadyEarnedThisMonth = earnedHistory.some((entry) => {
          if (!entry.earnedAt) return false
          const ts = new Date(entry.earnedAt).getTime()
          if (isNaN(ts)) return false
          const bjTime = new Date(ts + 8 * 3600 * 1000)
          const earnedMonthKey = `${bjTime.getUTCFullYear()}-${String(bjTime.getUTCMonth() + 1).padStart(2, '0')}`
          return earnedMonthKey === monthKey
        })
        if (alreadyEarnedThisMonth) {
          return { justEarned: false }
        }

        // 本月未获得，重新授予
        earnedHistory.push({ earnedAt: now })
        await db.collection('user_achievements').doc(record._id).update({
          data: {
            count: _.inc(1),
            earnedAt: now,
            earnedHistory: earnedHistory,
            updatedAt: now,
          },
        })
        return { justEarned: true }
      }

      // 未获得过，首次授予
      const earnedHistory = record.earnedHistory || []
      earnedHistory.push({ earnedAt: now })
      await db.collection('user_achievements').doc(record._id).update({
        data: {
          isEarned: true,
          earnedAt: now,
          count: 1,
          earnedHistory: earnedHistory,
          updatedAt: now,
        },
      })
      await autoEquipIfPossible(userId, achievementId)
      return { justEarned: true }
    }

    // 从未创建记录，首次授予
    await db.collection('user_achievements').add({
      data: {
        userId,
        achievementId,
        isEarned: true,
        count: 1,
        earnedAt: now,
        earnedHistory: [{ earnedAt: now }],
        createdAt: now,
        updatedAt: now,
      },
    })
    await autoEquipIfPossible(userId, achievementId)
    return { justEarned: true }
  } catch (err) {
    console.error(`[checkAchievements] grantMonthlyOnce error for ${achievementId}:`, err)
    return { justEarned: false }
  }
}

/**
 * 授予简单成就（非连续性，达成即授予，可重复获得）
 * 每次获得记录时间到 earnedHistory，count +1
 * @param {string} userId
 * @param {string} achievementId
 * @returns {Promise<{justEarned:boolean}>}
 */
async function grantSimple(userId, achievementId) {
  try {
    const existRes = await db.collection('user_achievements')
      .where({ userId, achievementId })
      .limit(1)
      .get()

    const now = new Date()

    if (existRes.data.length > 0) {
      const record = existRes.data[0]
      if (record.isEarned) {
        // 已达成，再次获得：count +1，追加 earnedHistory
        await db.collection('user_achievements').doc(record._id).update({
          data: {
            count: _.inc(1),
            earnedAt: now,
            earnedHistory: _.push({ earnedAt: now }),
            updatedAt: now,
          },
        })
        return { justEarned: false }
      }
      // 未达成 → 标记达成，首次获得
      const earnedHistory = record.earnedHistory || []
      earnedHistory.push({ earnedAt: now })
        await db.collection('user_achievements').doc(record._id).update({
          data: {
            isEarned: true,
            earnedAt: now,
            count: 1,
            earnedHistory: earnedHistory,
            updatedAt: now,
          },
        })
        await autoEquipIfPossible(userId, achievementId)
        return { justEarned: true }
    }

    // 首次授予
    await db.collection('user_achievements').add({
      data: {
        userId,
        achievementId,
        isEarned: true,
        count: 1,
        earnedAt: now,
        earnedHistory: [{ earnedAt: now }],
        createdAt: now,
        updatedAt: now,
      },
    })
    await autoEquipIfPossible(userId, achievementId)
    return { justEarned: true }
  } catch (err) {
    console.error(`[checkAchievements] grantSimple error for ${achievementId}:`, err)
    return { justEarned: false }
  }
}

/**
 * 按实际合格次数同步 count（适用于条件可重复达成的成就）
 * qualifyingCount 为当前历史中达标的总次数，与存储的 count 对比：
 *   - qualifyingCount > count → 更新 count，补 earnedHistory
 *   - qualifyingCount <= count → 不变
 * @param {string} userId
 * @param {string} achievementId
 * @param {number} qualifyingCount
 * @returns {Promise<{justEarned:boolean}>}
 */
async function syncAchievementCount(userId, achievementId, qualifyingCount) {
  try {
    const existRes = await db.collection('user_achievements')
      .where({ userId, achievementId })
      .limit(1)
      .get()

    const now = new Date()

    if (existRes.data.length > 0) {
      const record = existRes.data[0]
      const currentCount = record.count || 0

      if (qualifyingCount > currentCount) {
        const newCount = qualifyingCount - currentCount
        const earnedHistory = record.earnedHistory || []
        for (let i = 0; i < newCount; i++) {
          earnedHistory.push({ earnedAt: now })
        }
        await db.collection('user_achievements').doc(record._id).update({
          data: {
            isEarned: true,
            count: qualifyingCount,
            earnedAt: now,
            earnedHistory: earnedHistory,
            updatedAt: now,
          },
        })
        if (!record.isEarned) {
          await autoEquipIfPossible(userId, achievementId)
        }
        console.log(`[checkAchievements] syncCount ${achievementId}: ${currentCount} → ${qualifyingCount}`)
        return { justEarned: !record.isEarned }
      }
      return { justEarned: false }
    }

    // 首次创建
    if (qualifyingCount > 0) {
      const earnedHistory = []
      for (let i = 0; i < qualifyingCount; i++) {
        earnedHistory.push({ earnedAt: now })
      }
      await db.collection('user_achievements').add({
        data: {
          userId,
          achievementId,
          isEarned: true,
          count: qualifyingCount,
          earnedAt: now,
          earnedHistory,
          createdAt: now,
          updatedAt: now,
        },
      })
      await autoEquipIfPossible(userId, achievementId)
      return { justEarned: true }
    }
    return { justEarned: false }
  } catch (err) {
    console.error(`[checkAchievements] syncAchievementCount error for ${achievementId}:`, err)
    return { justEarned: false }
  }
}

/**
 * 新获得成就时，若佩戴位未满 5 个，则自动加入佩戴列表
 * @param {string} userId
 * @param {string} achievementId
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
    console.warn('[checkAchievements] autoEquipIfPossible failed:', err)
  }
}

exports.main = async (event, context) => {
  const wxContext = cloud.getWXContext()
  const OPENID = wxContext.OPENID
  const { userId: inputUserId } = event

  try {
    // 1. 确定目标用户
    let userId = inputUserId
    if (!userId) {
      if (!OPENID) {
        return { success: false, message: '无法获取用户身份' }
      }
      const userRes = await db.collection('users')
        .where({ _openid: OPENID })
        .limit(1)
        .get()
      if (!userRes.data || userRes.data.length === 0) {
        return { success: false, message: '用户不存在' }
      }
      userId = userRes.data[0]._id
    }

    // 2. 获取用户的 rank 历史
    const rankHistory = await fetchUserRankHistory(userId)

    if (rankHistory.length === 0) {
      return { success: true, message: '暂无结算记录', checked: 0, granted: [] }
    }

    // 3. 扫描连续性（返回 {maxStreak, currentStreak, completedStreaks}）
    const streaks = scanStreaks(rankHistory)

    // 4. 更新每条连续顺位规则的进度
    const granted = []
    const progressList = []

    for (const rule of CONSECUTIVE_RULES) {
      const streakInfo = streaks.get(rule.id) || { maxStreak: 0, currentStreak: 0, completedStreaks: 0 }
      const { maxStreak, currentStreak, completedStreaks } = streakInfo

      const result = await upsertProgress(
        userId,
        rule.id,
        maxStreak,
        currentStreak,
        rule.threshold,
        completedStreaks
      )

      progressList.push({
        achievementId: rule.id,
        maxStreak,
        currentStreak,
        threshold: rule.threshold,
        isEarned: maxStreak >= rule.threshold,
      })

      if (result.justEarned) {
        granted.push({
          achievementId: rule.id,
          maxStreak,
          currentStreak,
          threshold: rule.threshold,
        })
      }
    }

    // 5. 对局分数成就（取最近一场结算判定）
    if (rankHistory.length > 0) {
      const latestRec = rankHistory[rankHistory.length - 1]

      // 构造分数判定数据
      const scoreData = {
        finalPoint: latestRec.finalPoint || 0,
        rank: latestRec.rank,
        allScores: latestRec.calculatedScores || latestRec.allScores || [],
      }

      for (const rule of SCORE_RULES) {
        if (rule.check(scoreData)) {
          const result = await grantSimple(userId, rule.id)
          if (result.justEarned) {
            granted.push({ achievementId: rule.id, category: 'score' })
          }
        }
      }

      // 三人同分（特殊）
      if (latestRec.calculatedScores && latestRec.calculatedScores.length === 4) {
        const points = latestRec.calculatedScores.map((s) => s.finalPoint)
        const pointCounts = {}
        for (const p of points) {
          pointCounts[p] = (pointCounts[p] || 0) + 1
        }
        const hasThreeSame = Object.values(pointCounts).some((c) => c >= 3)
        if (hasThreeSame) {
          // 授予三人同分的所有玩家
          for (const s of (latestRec.calculatedScores || latestRec.allScores || [])) {
            if (pointCounts[s.finalPoint] >= 3) {
              await grantSimple(s.userId, SCORE_3SAME_ID)
              if (s.userId === userId) {
                granted.push({ achievementId: SCORE_3SAME_ID, category: 'score' })
              }
            }
          }
        }
      }

      // 活跃时间成就（夜猫子：房间内所有成员均获得）
      for (const rule of TIME_RULES) {
        if (rule.check(latestRec.confirmedAt)) {
          // 用 hanchan 记录里的 roomId 查 rooms 集合，拿 memberUserIds 给整桌人发成就
          // 这是最权威的"这一桌有哪些人"数据源，避免 calculatedScores 字段缺失问题
          let allPlayerIds = []
          if (latestRec.roomId) {
            const roomRes = await db.collection('rooms')
              .doc(latestRec.roomId)
              .field({ memberUserIds: true })
              .get()
              .catch(() => ({ data: null }))
            if (roomRes.data && Array.isArray(roomRes.data.memberUserIds)) {
              allPlayerIds = roomRes.data.memberUserIds.filter(Boolean)
              console.log(`[checkAchievements] 夜猫子命中 hanchan=${latestRec.hanchanId} roomId=${latestRec.roomId} 房间成员=${allPlayerIds.length}人`)
            }
          }

          // 降级链1：房间不存在或无 memberUserIds，用 calculatedScores
          if (allPlayerIds.length === 0) {
            const fullRecRes = await db.collection('hanchan_records')
              .doc(latestRec.hanchanId)
              .field({ calculatedScores: true, participantUserIds: true })
              .get()
              .catch(() => ({ data: null }))
            const fullRec = fullRecRes.data
            if (fullRec) {
              allPlayerIds = fullRec.participantUserIds
                || (fullRec.calculatedScores || []).map(s => s.userId).filter(Boolean)
            }
          }

          // 降级链2：都没有，只发给当前用户
          if (allPlayerIds.length === 0) {
            allPlayerIds = [userId]
          }

          for (const pid of allPlayerIds) {
            await grantSimple(pid, rule.id)
          }
          if (allPlayerIds.includes(userId)) {
            granted.push({
              achievementId: rule.id,
              category: 'time',
              multiPlayer: allPlayerIds.length > 1,
              playerCount: allPlayerIds.length,
              source: latestRec.roomId ? 'room.members' : 'fallback',
            })
          }
        }
      }
    }

    // 6. 对局数量成就（按月统计，每月仅一次）
    if (rankHistory.length > 0) {
      // 按自然月分组统计（北京时间 UTC+8）
      const monthCountMap = {}
      for (const rec of rankHistory) {
        const ts = typeof rec.confirmedAt === 'number'
          ? rec.confirmedAt
          : new Date(rec.confirmedAt).getTime()
        if (isNaN(ts)) continue
        const bjTime = new Date(ts + 8 * 3600 * 1000)
        const monthKey = `${bjTime.getUTCFullYear()}-${String(bjTime.getUTCMonth() + 1).padStart(2, '0')}`
        monthCountMap[monthKey] = (monthCountMap[monthKey] || 0) + 1
      }

      // 取最近一场对局所在的月份作为"当前月"
      const latestRec = rankHistory[rankHistory.length - 1]
      const latestTs = typeof latestRec.confirmedAt === 'number'
        ? latestRec.confirmedAt
        : new Date(latestRec.confirmedAt).getTime()
      const bjLatest = new Date(latestTs + 8 * 3600 * 1000)
      const currentMonthKey = `${bjLatest.getUTCFullYear()}-${String(bjLatest.getUTCMonth() + 1).padStart(2, '0')}`
      const currentMonthCount = monthCountMap[currentMonthKey] || 0

      for (const rule of MONTHLY_RULES) {
        if (currentMonthCount >= rule.threshold) {
          const result = await grantMonthlyOnce(userId, rule.id, currentMonthKey)
          if (result.justEarned) {
            granted.push({ achievementId: rule.id, category: 'monthly', month: currentMonthKey })
          }
        }
      }
    }

    // 7. 长期留存成就（累计总对局数 — 里程碑型，仅获得一次）
    const totalGames = rankHistory.length
    for (const rule of TOTAL_RULES) {
      if (totalGames >= rule.threshold) {
        const result = await grantOnce(userId, rule.id)
        if (result.justEarned) {
          granted.push({ achievementId: rule.id, category: 'total' })
        }
      }
    }

    // 8. cos🦀 成就（两次役满的时间间隔）
    const yakumanTimes = await fetchYakumanHistory(userId)
    if (yakumanTimes.length >= 2) {
      // 统计每个阈值下合格的相邻对数（避免每次调用都 count+1）
      for (const rule of YAKUMAN_RULES) {
        let qualifyingPairs = 0
        for (let i = 1; i < yakumanTimes.length; i++) {
          const gap = yakumanTimes[i] - yakumanTimes[i - 1]
          if (gap <= rule.thresholdMs) qualifyingPairs++
        }
        if (qualifyingPairs > 0) {
          const result = await syncAchievementCount(userId, rule.id, qualifyingPairs)
          if (result.justEarned) {
            granted.push({ achievementId: rule.id, category: 'yakuman' })
          }
        }
      }
    }

    console.log(`[checkAchievements] userId=${userId} 完成, 总对局=${rankHistory.length}, 新达成=${granted.length}`)

    return {
      success: true,
      data: {
        totalGames: rankHistory.length,
        checked: CONSECUTIVE_RULES.length + SCORE_RULES.length + TIME_RULES.length + MONTHLY_RULES.length + TOTAL_RULES.length + YAKUMAN_RULES.length + 1,
        progress: progressList,
        granted,
      },
    }
  } catch (err) {
    console.error('[checkAchievements]', err)
    return { success: false, message: err.message }
  }
}
