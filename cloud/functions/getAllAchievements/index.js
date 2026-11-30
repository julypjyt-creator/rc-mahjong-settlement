/**
 * getAllAchievements 云函数
 * 返回全部成就定义，并标记当前用户是否已解锁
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
    // 1. 查当前用户
    const userRes = await db.collection('users').where({ _openid: OPENID }).limit(1).get()
    if (userRes.data.length === 0) {
      return { success: false, message: '用户不存在' }
    }
    const userId = userRes.data[0]._id

    // 2. 查用户成就进度 → Map<achievementId, record>
    //     包含 isEarned / maxStreak / currentStreak / count / earnedHistory
    const uaRes = await db.collection('user_achievements')
      .where({ userId })
      .field({
        achievementId: true,
        isEarned: true,
        maxStreak: true,
        currentStreak: true,
        earnedAt: true,
        count: true,
        earnedHistory: true,
      })
      .get()
    const earnedMap = {}
    for (const r of uaRes.data) {
      earnedMap[r.achievementId] = r
    }

    // 3. 取出所有成就定义
    const defRes = await db.collection('achievement_defs').get()
    const allDefs = defRes.data || []

    // 4. 组装：每个成就附加 earned / isEarned / streak / count / earnedHistory 状态
    const list = allDefs.map(function (def) {
      const rec = earnedMap[def._id]
      var isEarned = !!(rec && rec.isEarned)
      var maxStreak = rec ? (rec.maxStreak || 0) : 0
      var currentStreak = rec ? (rec.currentStreak || 0) : 0
      var earnedAt = rec ? rec.earnedAt : null
      var count = rec ? (rec.count || 1) : 0
      var earnedAtStr = ''
      if (earnedAt) {
        try {
          var d = earnedAt instanceof Date ? earnedAt : new Date(earnedAt)
          earnedAtStr = d.getFullYear() + '-' +
            String(d.getMonth() + 1).padStart(2, '0') + '-' +
            String(d.getDate()).padStart(2, '0')
        } catch (_) {}
      }
      // 格式化 earnedHistory
      var earnedHistory = []
      if (rec && rec.earnedHistory) {
        earnedHistory = rec.earnedHistory.map(function (h) {
          var dateStr = ''
          if (h.earnedAt) {
            try {
              var hd = h.earnedAt instanceof Date ? h.earnedAt : new Date(h.earnedAt)
              dateStr = hd.getFullYear() + '-' +
                String(hd.getMonth() + 1).padStart(2, '0') + '-' +
                String(hd.getDate()).padStart(2, '0')
            } catch (_) {}
          }
          return { earnedAt: h.earnedAt, earnedAtStr: dateStr }
        })
      }
      return Object.assign({}, def, {
        isEarned: isEarned,
        maxStreak: maxStreak,
        currentStreak: currentStreak,
        earnedAtStr: earnedAtStr,
        count: count,
        earnedHistory: earnedHistory,
      })
    })

    // 5. 排序：同类别 → 难度等级从低到高 → 名称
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

    return { success: true, data: list }
  } catch (err) {
    console.error('[getAllAchievements]', err)
    return { success: false, message: err.message || '获取成就库失败' }
  }
}
