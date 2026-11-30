/**
 * getSimpleAchievements 云函数（修复版）
 * 
 * 只用 userId 字段查询（已确认所有 user_achievements 记录都有 userId 字段）
 * 并从 users 表做映射，同时支持 openid 匹配
 */

const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

exports.main = async (event, context) => {
  const { userIds, limit = 5 } = event
  
  if (!Array.isArray(userIds) || userIds.length === 0) {
    return { success: true, data: {} }
  }
  
  const N = Math.min(Math.max(parseInt(limit) || 5, 1), 20)
  
  try {
    console.log('[getSimpleAchievements] 收到 userIds:', userIds.length, '个')
    console.log('[getSimpleAchievements] 前3个:', JSON.stringify(userIds.slice(0, 3)))
    
    // ① 直接按 userId 字段查（主要路径）
    const achRes = await db.collection('user_achievements')
      .where({
        isEarned: true,
        userId: _.in(userIds)
      })
      .limit(1000)
      .get()
    
    let records = achRes.data || []
    console.log('[getSimpleAchievements] 按 userId 查到', records.length, '条')
    
    // ② 如果没查到，尝试通过 users 表做 openid→_id 映射后再查
    if (records.length === 0) {
      console.log('[getSimpleAchievements] 主路径无结果，尝试查 users 表做映射...')
      
      // 看看 userIds 是不是 openid 格式（微信 openid 通常是28位左右字符串）
      const possibleOpenids = userIds.filter(id => typeof id === 'string' && id.length > 20)
      
      if (possibleOpenids.length > 0) {
        const userRes = await db.collection('users')
          .where({
            _openid: _.in(possibleOpenids)
          })
          .limit(100)
          .get()
        
        console.log('[getSimpleAchievements] users 表匹配到', userRes.data.length, '个用户')
        
        if (userRes.data.length > 0) {
          const mappedIds = userRes.data.map(u => u._id)
          const achRes2 = await db.collection('user_achievements')
            .where({
              isEarned: true,
              userId: _.in(mappedIds)
            })
            .limit(1000)
            .get()
          
          records = achRes2.data || []
          console.log('[getSimpleAchievements] 映射后查到', records.length, '条')
          
          // 建立 openid → _id 映射，用于后面分组
          const openidToId = {}
          userRes.data.forEach(u => {
            if (u._openid) openidToId[u._openid] = u._id
          })
          // 把这个映射存起来给后面用
          event.__openidToId = openidToId
        }
      }
    }
    
    if (records.length > 0) {
      console.log('[getSimpleAchievements] 样本记录 (前2条):')
      records.slice(0, 2).forEach(r => {
        console.log('  userId:', r.userId, '| achievementId:', r.achievementId, '| isEarned:', r.isEarned)
      })
    } else {
      console.log('[getSimpleAchievements] ⚠️ 全部查询路径均无结果')
      // 做一个采样：随便拿一个 userId，看看 user_achievements 里有没有
      if (userIds.length > 0) {
        const sample = await db.collection('user_achievements').limit(3).get()
        console.log('[getSimpleAchievements] user_achievements 表样本 userId 值:', 
          sample.data.map(r => r.userId))
        console.log('[getSimpleAchievements] getRanking 传来的 userId 样本:', userIds[0])
      }
    }
    
    // 查成就定义
    const achIds = [...new Set(records.map(r => r.achievementId).filter(Boolean))]
    const defRes = await db.collection('achievement_defs')
      .where({ _id: _.in(achIds) })
      .get()
    
    const defMap = {}
    for (const d of (defRes.data || [])) {
      defMap[d._id] = d
    }
    
    // 按用户分组
    const grouped = {}
    userIds.forEach(uid => grouped[uid] = [])
    
    // 如果有 openid→_id 映射，也填进去
    const openidToId = (event && event.__openidToId) || {}
    
    for (const r of records) {
      // 优先直接匹配 userId
      let uid = null
      if (r.userId && userIds.includes(r.userId)) {
        uid = r.userId
      } else if (r._openid && userIds.includes(r._openid)) {
        uid = r._openid
      } else if (openidToId[r.userId]) {
        // r.userId 是 users._id，需要找到对应的 openid
        // 反向查找
        const matchedOpenid = Object.keys(openidToId).find(k => openidToId[k] === r.userId)
        if (matchedOpenid && userIds.includes(matchedOpenid)) {
          uid = matchedOpenid
        }
      }
      
      if (!uid) continue
      
      const def = defMap[r.achievementId]
      // 成就定义不存在或 name 为空 → 跳过，不显示"未知成就"
      if (!def || !def.name) continue
      
      const ts = getTime(r.earnedAt)
      
      const historyMs = (r.earnedHistory || [])
        .map(h => getTime(h.earnedAt))
        .filter(ms => ms > 0)
      const recentMs = historyMs.length > 0 ? Math.max(...historyMs) : ts
      
      grouped[uid].push({
        achievementId: r.achievementId,
        emoji: def.icon || '🏆',
        name: def.name,
        desc: def.desc || '',
        earnedAt: ts,
        earnedAtStr: formatDate(ts),
        count: r.count || 1,
        recentEarnedAtStr: formatDate(recentMs)
      })
    }
    
    // 排序 + 截取
    const result = {}
    for (const uid of userIds) {
      grouped[uid].sort((a, b) => b.earnedAt - a.earnedAt)
      result[uid] = grouped[uid].slice(0, N)
    }
    
    const totalWithAch = Object.values(result).filter(v => v.length > 0).length
    console.log('[getSimpleAchievements] 返回:', totalWithAch, '个用户有成就 /', userIds.length, '总计')
    
    return { success: true, data: result }
    
  } catch (err) {
    console.error('[getSimpleAchievements] 错误:', err)
    return { success: false, message: err.message }
  }
}

function getTime(d) {
  if (!d) return 0
  if (d instanceof Date) return d.getTime()
  if (typeof d === 'number') return d
  const t = new Date(d).getTime()
  return isNaN(t) ? 0 : t
}

function formatDate(ts) {
  if (!ts) return ''
  const bj = new Date(ts + 8 * 3600 * 1000)
  const y = bj.getUTCFullYear()
  const m = String(bj.getUTCMonth() + 1).padStart(2, '0')
  const d = String(bj.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}
