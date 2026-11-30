/**
 * grantAchievementToUser 云函数
 * 管理员手动授予成就
 * 权限：仅 ADMIN_OPENIDS 中的 openid 可调用
 *
 * 入参：
 *   userId:       目标用户 userId（users._id）
 *   nickname:     目标用户昵称（用于日志，可选）
 *   achievementId: 成就 _id（achievement_defs._id）
 *   earnedAt:     授予日期字符串（YYYY-MM-DD），默认为今天
 */

const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

// 管理员 openid 白名单（与 dissolveRoom / grantHistoryAchievements 一致）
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

  const { userId, achievementId, earnedAt: earnedAtStr } = event
  if (!userId || !achievementId) {
    return { success: false, message: '参数缺失：userId 和 achievementId 必填' }
  }

  try {
    // ② 计算 earnedAt 时间戳（北京时间 00:00:00）
    let earnedAtTs
    if (earnedAtStr) {
      // 解析 YYYY-MM-DD，当作北京时间（UTC+8）
      const parts = earnedAtStr.split('-').map(Number)
      // 构造 UTC 时间 = 北京时间 - 8h
      earnedAtTs = Date.UTC(parts[0], parts[1] - 1, parts[2]) - 8 * 3600 * 1000
    } else {
      earnedAtTs = Date.now()
    }

    // ③ 防重复：查该用户是否已有此成就
    const existRes = await db.collection('user_achievements')
      .where({ userId, achievementId })
      .limit(1)
      .get()

    if (existRes.data.length > 0) {
      const rec = existRes.data[0]
      // 已有记录（无论是否已达成），再次授予 → 次数 +1，记录追加
      await db.collection('user_achievements').doc(rec._id).update({
        data: {
          isEarned: true,
          earnedAt: earnedAtTs,
          count: _.inc(1),
          earnedHistory: _.push({ earnedAt: earnedAtTs }),
          updatedAt: db.serverDate(),
        },
      })
      await autoEquipIfPossible(userId, achievementId)
      return {
        success: true,
        message: rec.isEarned ? '已再次授予，获得次数+1' : '已更新历史记录为已达成',
        recordId: rec._id,
        action: rec.isEarned ? 're-granted' : 'updated',
      }
    }

    // ④ 新建记录
    const now = db.serverDate()
    const addRes = await db.collection('user_achievements').add({
      data: {
        userId,
        achievementId,
        isEarned: true,
        earnedAt: earnedAtTs,
        count: 1,
        earnedHistory: [{ earnedAt: earnedAtTs }],
        createdAt: now,
        updatedAt: now,
      },
    })
    await autoEquipIfPossible(userId, achievementId)

    return {
      success: true,
      message: '授予成功',
      recordId: addRes._id,
      action: 'created',
    }

  } catch (err) {
    console.error('[grantAchievementToUser]', err)
    return { success: false, message: err.message }
  }
}

/**
 * 新获得成就时，若佩戴位未满 5 个，则自动加入佩戴列表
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
    console.warn('[grantAchievementToUser] autoEquipIfPossible failed:', err)
  }
}
