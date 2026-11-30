/**
 * revokeAchievementFromUser 云函数
 * 管理员收回某用户的某项成就
 * 权限：仅 ADMIN_OPENIDS 中的 openid 可调用
 *
 * 入参：
 *   userId:        目标用户 userId（users._id）
 *   achievementId: 成就 _id（achievement_defs._id）
 *   mode:          收回方式
 *                    'delete'    - 直接删除记录（默认）
 *                    'set_false' - 标记为 isEarned=false
 *                    'pop'       - 从 earnedHistory 弹出最近一次获得记录（count--）
 *
 * 返回：
 *   success: true/false
 *   message: 说明
 *   before:  操作前记录
 *   after:   操作后记录（若存在）
 *   removed: 被删除的记录数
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

  if (!ADMIN_OPENIDS.includes(OPENID)) {
    return { success: false, message: '无权限，仅管理员可操作' }
  }

  const { userId, achievementId, mode = 'delete' } = event
  if (!userId || !achievementId) {
    return { success: false, message: '参数缺失：userId 和 achievementId 必填' }
  }

  if (!['delete', 'set_false', 'pop'].includes(mode)) {
    return { success: false, message: 'mode 必须为 delete / set_false / pop' }
  }

  try {
    // 查找记录
    const existRes = await db.collection('user_achievements')
      .where({ userId, achievementId })
      .limit(1)
      .get()

    if (existRes.data.length === 0) {
      return { success: false, message: '该用户没有这项成就记录，无需收回' }
    }

    const rec = existRes.data[0]
    const before = { ...rec }

    if (mode === 'delete') {
      await db.collection('user_achievements').doc(rec._id).remove()
      await removeFromEquipped(userId, achievementId)
      return {
        success: true,
        message: '已彻底删除该成就记录',
        action: 'deleted',
        before,
        removed: 1,
      }
    }

    if (mode === 'set_false') {
      await db.collection('user_achievements').doc(rec._id).update({
        data: {
          isEarned: false,
          updatedAt: db.serverDate(),
        },
      })
      await removeFromEquipped(userId, achievementId)
      const afterRes = await db.collection('user_achievements').doc(rec._id).get()
      return {
        success: true,
        message: '已将该成就标记为未达成（isEarned=false）',
        action: 'marked_false',
        before,
        after: afterRes.data,
      }
    }

    if (mode === 'pop') {
      // 从 earnedHistory 弹出最近一次获得记录
      const history = (rec.earnedHistory || []).slice()
      if (history.length === 0) {
        // 没 history，直接退化为 set_false
        await db.collection('user_achievements').doc(rec._id).update({
          data: { isEarned: false, updatedAt: db.serverDate() },
        })
        return {
          success: true,
          message: '无 earnedHistory，已标记为未达成',
          action: 'marked_false_no_history',
          before,
        }
      }
      history.pop() // 弹出最近一次
      const newCount = Math.max(0, (rec.count || 1) - 1)
      // 若 count 归零且无 history，可选删除；这里保留记录但 isEarned=false
      const newEarnedAt = history.length > 0
        ? history[history.length - 1].earnedAt
        : null
      const updateData = {
        earnedHistory: history,
        count: newCount,
        updatedAt: db.serverDate(),
      }
      if (newCount === 0) {
        updateData.isEarned = false
        updateData.earnedAt = null
      } else if (newEarnedAt !== null) {
        updateData.earnedAt = newEarnedAt
      }
      await db.collection('user_achievements').doc(rec._id).update({ data: updateData })
      if (newCount === 0) {
        await removeFromEquipped(userId, achievementId)
      }
      const afterRes = await db.collection('user_achievements').doc(rec._id).get()
      return {
        success: true,
        message: newCount === 0
          ? '已收回（count 归零，记录仍保留但 isEarned=false）'
          : `已弹出最近一次获得记录，count=${newCount}`,
        action: 'popped',
        before,
        after: afterRes.data,
      }
    }

  } catch (err) {
    console.error('[revokeAchievementFromUser]', err)
    return { success: false, message: err.message }
  }
}

/**
 * 从用户的佩戴列表中移除指定成就
 */
async function removeFromEquipped(userId, achievementId) {
  try {
    const userRes = await db.collection('users').doc(userId).field({ equippedAchievementIds: true }).get()
    const equippedIds = (userRes.data && userRes.data.equippedAchievementIds) || []
    const idx = equippedIds.indexOf(achievementId)
    if (idx < 0) return
    equippedIds.splice(idx, 1)
    await db.collection('users').doc(userId).update({
      data: {
        equippedAchievementIds: equippedIds,
        updatedAt: db.serverDate(),
      },
    })
  } catch (err) {
    console.warn('[revokeAchievementFromUser] removeFromEquipped failed:', err)
  }
}
