const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext()
  if (!OPENID) {
    return { success: false, message: '无法获取用户信息' }
  }

  const { equippedIds } = event
  if (!Array.isArray(equippedIds)) {
    return { success: false, message: '参数错误：equippedIds 必须是数组' }
  }

  // 去重并限制最多10个
  const uniqueIds = [...new Set(equippedIds.map(String))]
  if (uniqueIds.length > 10) {
    return { success: false, message: '最多只能佩戴 10 个成就' }
  }

  try {
    const userRes = await db.collection('users').where({ _openid: OPENID }).limit(1).get()
    if (userRes.data.length === 0) {
      return { success: false, message: '用户不存在' }
    }
    const userId = userRes.data[0]._id

    // 校验所有 ID 都是当前用户已获得的真实成就
    if (uniqueIds.length > 0) {
      const uaRes = await db.collection('user_achievements')
        .where({
          userId,
          achievementId: _.in(uniqueIds),
          isEarned: true,
        })
        .field({ achievementId: true })
        .get()
      const earnedIdSet = new Set(uaRes.data.map(r => r.achievementId))
      const invalidIds = uniqueIds.filter(id => !earnedIdSet.has(id))
      if (invalidIds.length > 0) {
        return { success: false, message: '存在未获得或非法的成就' }
      }
    }

    await db.collection('users').doc(userId).update({
      data: {
        equippedAchievementIds: uniqueIds,
        updatedAt: db.serverDate(),
      },
    })

    return { success: true, data: { equippedIds: uniqueIds } }
  } catch (err) {
    console.error('[updateEquippedAchievements]', err)
    return { success: false, message: err.message || '保存失败' }
  }
}
