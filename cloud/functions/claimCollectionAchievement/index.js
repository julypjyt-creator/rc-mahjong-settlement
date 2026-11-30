/**
 * claimCollectionAchievement 云函数
 * 收集党成就 — 玩家主动兑换
 *
 * 参数：
 *   achievementId: 'ach_fortune_daji' | 'ach_fortune_bear'
 *
 * 逻辑：
 *   1. 查询 user_fortunes 中用户指定等级（大吉/大凶）的不同签题数量
 *   2. 不同签题 >= 10 → 授予成就（grantOnce，不可重复）
 *   3. 返回收集进度和兑换结果
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

// 成就 → 签运等级映射
const ACHIEVEMENT_MAP = {
  'ach_fortune_daji': { level: '大吉', name: '妲己王' },
  'ach_fortune_bear': { level: '大凶', name: '大熊王' },
}

const REQUIRED_COUNT = 10

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext()
  if (!OPENID) {
    return { success: false, message: '无法获取用户信息' }
  }

  const { achievementId } = event
  const config = ACHIEVEMENT_MAP[achievementId]
  if (!config) {
    return { success: false, message: '未知的成就ID' }
  }

  try {
    // 1. 获取用户
    const userRes = await db.collection('users').where({ _openid: OPENID }).limit(1).get()
    if (userRes.data.length === 0) {
      return { success: false, message: '用户不存在' }
    }
    const userId = userRes.data[0]._id

    // 2. 检查是否已获得该成就
    try { await db.createCollection('user_achievements') } catch (e) { /* 已存在 */ }
    const existRes = await db.collection('user_achievements')
      .where({ userId, achievementId })
      .limit(1)
      .get()

    if (existRes.data.length > 0 && existRes.data[0].isEarned) {
      // 已获得，返回当前进度
      const titles = await _countDistinctTitles(userId, config.level)
      return {
        success: true,
        alreadyEarned: true,
        message: '已获得「' + config.name + '」成就',
        collectedCount: titles.count,
        collectedTitles: titles.list,
        requiredCount: REQUIRED_COUNT,
      }
    }

    // 3. 查询签运收集情况
    const titles = await _countDistinctTitles(userId, config.level)

    // 4. 判定是否达标
    if (titles.count < REQUIRED_COUNT) {
      return {
        success: true,
        claimed: false,
        message: '收集' + config.level + '签不足' + REQUIRED_COUNT + '种（当前' + titles.count + '种），无法兑换',
        collectedCount: titles.count,
        collectedTitles: titles.list,
        requiredCount: REQUIRED_COUNT,
      }
    }

    // 5. 达标 → 授予成就
    const now = Date.now()
    const earnedAt = new Date(now + 8 * 3600 * 1000) // 北京时间

    if (existRes.data.length > 0) {
      // 有记录但未 earned（理论上不太可能，但兼容）
      await db.collection('user_achievements').doc(existRes.data[0]._id).update({
        data: {
          isEarned: true,
          earnedAt,
          count: 1,
          earnedHistory: [{ earnedAt }],
          updatedAt: db.serverDate(),
        },
      })
    } else {
      // 新建记录
      await db.collection('user_achievements').add({
        data: {
          userId,
          achievementId,
          isEarned: true,
          earnedAt,
          count: 1,
          earnedHistory: [{ earnedAt }],
          createdAt: db.serverDate(),
          updatedAt: db.serverDate(),
        },
      })
    }

    // 6. 自动佩戴（如果用户佩戴位未满）
    await _autoEquipIfPossible(userId, achievementId)

    return {
      success: true,
      claimed: true,
      message: '🎉 兑换成功！已获得「' + config.name + '」成就',
      collectedCount: titles.count,
      collectedTitles: titles.list,
      requiredCount: REQUIRED_COUNT,
    }
  } catch (err) {
    console.error('[claimCollectionAchievement]', err)
    return { success: false, message: err.message || '兑换失败' }
  }
}

/**
 * 统计用户在指定等级下收集到的不同签题数量
 */
async function _countDistinctTitles(userId, level) {
  try { await db.createCollection('user_fortunes') } catch (e) { /* 已存在 */ }

  const MAX_LIMIT = 100
  const countRes = await db.collection('user_fortunes')
    .where({ userId, level })
    .count()
  const total = countRes.total
  const batchTimes = Math.ceil(total / MAX_LIMIT)

  const titleSet = new Set()
  for (let i = 0; i < batchTimes; i++) {
    const res = await db.collection('user_fortunes')
      .where({ userId, level })
      .skip(i * MAX_LIMIT)
      .limit(MAX_LIMIT)
      .field({ title: true })
      .get()
    for (const rec of res.data) {
      if (rec.title) titleSet.add(rec.title)
    }
  }

  return {
    count: titleSet.size,
    list: Array.from(titleSet),
  }
}

/**
 * 自动佩戴成就（如果佩戴位未满 10 个）
 */
async function _autoEquipIfPossible(userId, achievementId) {
  try {
    const userRes = await db.collection('users').doc(userId).get()
    const user = userRes.data
    if (!user) return

    const equipped = user.equippedAchievementIds || []
    if (equipped.length >= 10) return
    if (equipped.includes(achievementId)) return

    equipped.push(achievementId)
    await db.collection('users').doc(userId).update({
      data: { equippedAchievementIds: equipped },
    })
  } catch (e) {
    console.log('[claimCollectionAchievement] autoEquip error:', e.message)
  }
}
