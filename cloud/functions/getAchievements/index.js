/**
 * getAchievements 云函数
 * 获取当前用户已获得的成就列表
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext()
  if (!OPENID) {
    return { success: false, message: '无法获取用户信息' }
  }

  try {
    // 1. 找到当前用户
    const userRes = await db.collection('users').where({ _openid: OPENID }).limit(1).get()
    if (userRes.data.length === 0) {
      return { success: false, message: '用户不存在' }
    }
    const userId = userRes.data[0]._id
    const equippedIds = userRes.data[0].equippedAchievementIds || []
    const equippedIdSet = new Set(equippedIds.map(String))

    // 2. 查询用户成就记录，按获得时间倒序
    //     同时取出 maxStreak / currentStreak / isEarned
    const uaRes = await db.collection('user_achievements')
      .where({ userId })
      .orderBy('earnedAt', 'desc')
      .get()

    // 1.5 统计 achievement_defs 总数（提前到这里，确保任何 early return 都带上）
    let totalAchievementCount = 0
    try {
      const defCountRes = await db.collection('achievement_defs').count()
      totalAchievementCount = (defCountRes && defCountRes.total) || 0
    } catch (e) {
      console.warn('[getAchievements] count achievement_defs failed:', e)
    }

    if (uaRes.data.length === 0) {
      return { success: true, data: [], totalAchievementCount: totalAchievementCount }
    }

    // 3. 批量查成就定义
    const achIds = [...new Set(uaRes.data.map(r => r.achievementId))]
    const achRes = await db.collection('achievement_defs')
      .where({ _id: db.command.in(achIds) })
      .get()
    const achMap = {}
    for (const a of achRes.data) {
      achMap[a._id] = a
    }

    // 4. 组装返回数据（跳过找不到定义的孤儿记录，不显示"未知成就"）
    const orphanIds = []
    const list = uaRes.data
      .filter(r => {
        const def = achMap[r.achievementId]
        if (!def || !def.name) {
          orphanIds.push(r.achievementId)
          return false
        }
        return true
      })
      .map(r => {
        const def = achMap[r.achievementId]
        // 格式化 earnedHistory
        const earnedHistory = (r.earnedHistory || []).map(function (h) {
          return { earnedAt: h.earnedAt, earnedAtStr: formatDate(h.earnedAt) }
        })
        return {
          id: r._id,
          achievementId: r.achievementId,
          name: def.name,
          desc: def.desc || '',
          type: def.type || '',
          difficulty: def.difficulty || '',
          difficultyLevel: def.difficultyLevel || 0,
          icon: def.icon || '🏆',
          earnedAt: r.earnedAt,
          earnedAtStr: formatDate(r.earnedAt),
          isEarned: !!r.isEarned,
          count: r.count || 1,
          earnedHistory: earnedHistory,
          maxStreak: r.maxStreak || 0,
          currentStreak: r.currentStreak || 0,
          isEquipped: equippedIdSet.has(String(r.achievementId)),
        }
      })

    if (orphanIds.length > 0) {
      console.warn('[getAchievements] 跳过孤儿成就记录（achievement_defs 中无定义）:', [...new Set(orphanIds)])
    }

    // 5. 按类别分组，同类别内按难度等级从低到高，再按名称排序
    var TYPE_ORDER = [
      '开门大吉', '对局分数', '房间分数', 'cos🦀', '对局顺位',
      '对局数量', '长期留存', '判定赏', 'Bonus', '活跃时间', '头衔', '收集党',
    ]
    list.sort(function (a, b) {
      var ta = TYPE_ORDER.indexOf(a.type)
      var tb = TYPE_ORDER.indexOf(b.type)
      if (ta === -1) ta = 999
      if (tb === -1) tb = 999
      if (ta !== tb) return ta - tb
      // 同类别内按难度等级从低到高
      var da = a.difficultyLevel || 0
      var db = b.difficultyLevel || 0
      if (da !== db) return da - db
      // 同难度内按名称排序
      return (a.name || '').localeCompare(b.name || '', 'zh-CN')
    })

    // 5. 返回数据（totalAchievementCount 已在 1.5 步统计完成）
    return { success: true, data: list, totalAchievementCount: totalAchievementCount, equippedIds: equippedIds }
  } catch (err) {
    console.error('[getAchievements]', err)
    return { success: false, message: err.message || '获取成就失败' }
  }
}

function formatDate(d) {
  if (!d) return ''
  const dt = d instanceof Date ? d : new Date(d)
  const y = dt.getFullYear()
  const m = String(dt.getMonth() + 1).padStart(2, '0')
  const day = String(dt.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}
