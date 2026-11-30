const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

exports.main = async (event, context) => {
  const { startTime, endTime, ruleModes } = event

  try {
    // 1. 排除测试房间
    const testRoomsRes = await db.collection('rooms').where({ isTest: true }).field({ _id: true }).get()
    const testRoomIds = testRoomsRes.data.map(r => r._id)

    // 规则模式筛选：获取匹配的房间 ID 集合
    // 注意：旧房间可能没有 ruleMode 字段，缺失时视为 'default'
    let allowedRoomIds = null
    if (ruleModes && Array.isArray(ruleModes) && ruleModes.length > 0) {
      var includeDefault = ruleModes.indexOf('default') >= 0

      // 查询有明确 ruleMode 且匹配的房间
      var modeWhere = {
        status: _.in(['active', 'dissolved']),
        isTest: _.neq(true),
      }
      if (includeDefault) {
        var explicitModes = ruleModes.filter(function(m) { return m !== 'default' })
        if (explicitModes.length > 0) {
          modeWhere.ruleMode = _.in(explicitModes)
        }
      } else {
        modeWhere.ruleMode = _.in(ruleModes)
      }

      var modeRoomsRes = await db.collection('rooms')
        .where(modeWhere)
        .field({ _id: true, ruleMode: true })
        .limit(100)
        .get()

      var roomIdSet = new Set(modeRoomsRes.data.map(function(r) { return String(r._id) }))

      // 如果包含 default，额外查没有 ruleMode 字段的旧房间 + 显式 'default' 的房间
      if (includeDefault) {
        // 显式 ruleMode === 'default' 的房间
        try {
          var defaultRes = await db.collection('rooms')
            .where({
              status: _.in(['active', 'dissolved']),
              ruleMode: 'default',
              isTest: _.neq(true),
            })
            .field({ _id: true })
            .limit(100)
            .get()
          defaultRes.data.forEach(function(r) { roomIdSet.add(String(r._id)) })
        } catch(e) { /* ignore */ }

        // ruleMode 字段不存在的旧房间（视为默认规则）
        try {
          var oldRoomRes = await db.collection('rooms')
            .where({
              status: _.in(['active', 'dissolved']),
              isTest: _.neq(true),
            })
            .field({ _id: true, ruleMode: true })
            .limit(200)
            .get()
          oldRoomRes.data.forEach(function(r) {
            if (!r.ruleMode) { roomIdSet.add(String(r._id)) }
          })
        } catch(e) { /* ignore */ }
      }

      allowedRoomIds = roomIdSet
      if (allowedRoomIds.size === 0) {
        return { success: true, data: { list: [], pigKingList: [], yakumanList: [] } }
      }
    }

    // 2. 获取所有 confirmed + locked 状态的半庄记录（locked = 已解散房间的半庄）
    const whereCond = { status: _.in(['confirmed', 'locked']) }
    if (testRoomIds.length > 0) {
      whereCond.roomId = _.nin(testRoomIds)
    }
    if (startTime || endTime) {
      const confirmedAtCond = {}
      if (startTime) confirmedAtCond.$gte = startTime
      if (endTime) confirmedAtCond.$lte = endTime
      whereCond.confirmedAt = confirmedAtCond
    }
    // 2b. 分页获取所有半庄记录（避免 limit 截断）
    const hanchans = []
    let offset = 0
    const pageSize = 500
    while (true) {
      const pageRes = await db.collection('hanchan_records')
        .where(whereCond)
        .orderBy('confirmedAt', 'asc')
        .skip(offset)
        .limit(pageSize)
        .get()
      const pageData = pageRes.data
      if (pageData.length === 0) break
      hanchans.push(...pageData)
      if (pageData.length < pageSize) break
      offset += pageSize
      // 安全上限，防止异常数据导致无限循环
      if (offset > 5000) break
    }

    // 2b. 规则模式过滤：只保留匹配房间内的半庄记录
    if (allowedRoomIds) {
      hanchans = hanchans.filter(h => allowedRoomIds.has(String(h.roomId || '')))
    }

    if (hanchans.length === 0) {
      return { success: true, data: { list: [], pigKingList: [] } }
    }

    // 3. 按 roomId 去重，批量查询房间 bonus
    const roomIds = []
    const seenRoom = {}
    for (const h of hanchans) {
      // 统一转为字符串，避免 ObjectId 和 string 类型不匹配
      const rid = String(h.roomId || '')
      if (rid && !seenRoom[rid]) {
        roomIds.push(rid)
        seenRoom[rid] = true
      }
    }

    const roomsResult = await db.collection('rooms')
      .where({ _id: _.in(roomIds) })
      .field({ _id: true, bonusValues: true, rules: true })
      .get()
    const roomMap = {}
    for (const room of roomsResult.data) {
      // 统一用字符串做 key
      roomMap[String(room._id)] = room
    }

    // 4. 聚合：每人总计分 + 房间 bonus（每房间每人只加一次） + 猪王原始 bonus + 役满次数
    const scoreMap = {}
    const roomDoneMap = {}
    const gameCountMap = {}
    const pigKingMap = {} // 全服猪王：原始 bonus 合计
    const yakumanMap = {} // 役满次数合计

    for (const hanchan of hanchans) {
      // 统一 roomId 为字符串
      const roomIdStr = String(hanchan.roomId || '')
      const room = roomMap[roomIdStr]
      const bonusRate = (room && room.rules && room.rules.bonus) || 0
      const bonusValues = (room && room.bonusValues) || {}

      // 猪王：累加该房间所有人的原始 bonus 值（每房间只计一次，包含负数）
      const pidKey = 'pig_' + roomIdStr
      if (!roomDoneMap[pidKey]) {
        for (const uid of Object.keys(bonusValues)) {
          const rawBonus = bonusValues[uid] || 0
          // 统计所有非零 bonus，包括负数
          if (rawBonus !== 0) {
            pigKingMap[uid] = (pigKingMap[uid] || 0) + rawBonus
          }
        }
        roomDoneMap[pidKey] = true
      }

      for (const cs of (hanchan.calculatedScores || [])) {
        if (!cs.userId) continue

        const uid = String(cs.userId)
        scoreMap[uid] = (scoreMap[uid] || 0) + (cs.calculatedScore || 0)
        gameCountMap[uid] = (gameCountMap[uid] || 0) + 1

        // 役满统计：limitTag === 'yakuman'
        if (cs.limitTag === 'yakuman') {
          yakumanMap[uid] = (yakumanMap[uid] || 0) + 1
        }

        const key = uid + '_' + roomIdStr
        if (!roomDoneMap[key] && bonusValues[uid] !== undefined) {
          scoreMap[uid] += (bonusValues[uid] || 0) * bonusRate
          roomDoneMap[key] = true
        }
      }
    }

    const userIds = Object.keys(scoreMap)
    // 役满用户可能不在 scoreMap（极端情况），合并所有 uid
    const yakumanIds = Object.keys(yakumanMap).filter(id => !scoreMap[id])
    const allUserIds = userIds.concat(yakumanIds)

    if (allUserIds.length === 0) {
      return { success: true, data: { list: [], pigKingList: [], yakumanList: [] } }
    }

    // 5. 批量获取用户信息
    const usersResult = await db.collection('users')
      .where({ _id: _.in(allUserIds) })
      .field({ _id: true, nickname: true, avatarUrl: true, avatarFrameId: true, equippedAchievementIds: true })
      .get()
    const userMap = {}
    const cloudAvatarList = []
    for (const u of usersResult.data) {
      userMap[u._id] = u
      if (u.avatarUrl && typeof u.avatarUrl === 'string' && u.avatarUrl.startsWith('cloud://')) {
        cloudAvatarList.push(u.avatarUrl)
      }
    }

    // 5b. 批量查询 user_achievements：所有玩家的全部已获得成就（分页防截断）
    var userAchByUser = {}  // userId → [{ achievementId, count, earnedAt, earnedHistory }]
    var allEarnedAchIds = []
    try {
      var uaWhere = {
        userId: _.in(allUserIds),
        isEarned: true,
      }
      var uaCountRes = await db.collection('user_achievements').where(uaWhere).count()
      var uaTotal = uaCountRes.total || 0
      var UA_BATCH = 1000
      for (var off = 0; off < uaTotal; off += UA_BATCH) {
        var uaRes = await db.collection('user_achievements')
          .where(uaWhere)
          .field({ userId: true, achievementId: true, count: true, earnedAt: true, earnedHistory: true })
          .skip(off)
          .limit(UA_BATCH)
          .get()
        for (var ua of (uaRes.data || [])) {
          var uidK = String(ua.userId)
          if (!userAchByUser[uidK]) userAchByUser[uidK] = []
          userAchByUser[uidK].push(ua)
          allEarnedAchIds.push(String(ua.achievementId))
        }
      }
    } catch (e) {
      console.warn('[getRanking] load user_achievements failed:', e)
    }

    // 5c. 批量查询成就定义（覆盖所有已获得成就）
    var achMap = {}
    try {
      var uniqueAchIds = [...new Set(allEarnedAchIds)]
      if (uniqueAchIds.length > 0) {
        var achRes = await db.collection('achievement_defs')
          .where({ _id: _.in(uniqueAchIds) })
          .field({ _id: true, name: true, icon: true, desc: true })
          .get()
        for (var a of achRes.data) {
          achMap[String(a._id)] = a
        }
      }
    } catch (e) {
      console.warn('[getRanking] load achievement_defs failed:', e)
    }

    const avatarUrlMap = {}
    if (cloudAvatarList.length > 0) {
      try {
        const tempRes = await cloud.getTempFileURL({ fileList: cloudAvatarList })
        for (const f of tempRes.fileList) {
          if (f.tempFileURL) {
            avatarUrlMap[f.fileID] = f.tempFileURL
          }
        }
      } catch (e) {
        console.warn('[getRanking] getTempFileURL failed:', e.message)
      }
    }

    // 6. 组装 + 按 totalScore 降序
    const list = userIds
      .map(function (userId) {
        const user = userMap[userId] || {}
        // 已配置佩戴 → 只展示佩戴中的成就，并按佩戴设置顺序排列；
        // 未配置佩戴（老用户/新用户）→ 回退展示最近获得的 10 个，保证不空白
        const equippedIds = Array.isArray(user.equippedAchievementIds)
          ? user.equippedAchievementIds.map(String)
          : []
        const mappedAchs = (userAchByUser[userId] || [])
          .map(function (ua) {
            const aid = String(ua.achievementId)
            const a = achMap[aid]
            if (!a || !a.name) return null
            const ts = getTime(ua.earnedAt)
            const historyMs = (ua.earnedHistory || [])
              .map(function (h) { return getTime(h.earnedAt) })
              .filter(function (ms) { return ms > 0 })
            const recentMs = historyMs.length > 0 ? Math.max.apply(null, historyMs) : ts
            return {
              achievementId: aid,
              emoji: a.icon || '🏆',
              name: a.name,
              desc: a.desc || '',
              count: ua.count || 1,
              earnedAtStr: formatDate(ts),
              recentEarnedAtStr: formatDate(recentMs),
              _sortMs: recentMs,
            }
          })
          .filter(Boolean)

        var recentAchievements
        if (equippedIds.length > 0) {
          var achById = {}
          for (var mi = 0; mi < mappedAchs.length; mi++) {
            achById[mappedAchs[mi].achievementId] = mappedAchs[mi]
          }
          recentAchievements = []
          for (var ei = 0; ei < equippedIds.length; ei++) {
            var hitAch = achById[equippedIds[ei]]
            if (hitAch) recentAchievements.push(hitAch)
          }
          // 兜底：历史数据若佩戴超过 10 个，最多展示 10 个
          if (recentAchievements.length > 10) recentAchievements = recentAchievements.slice(0, 10)
        } else {
          recentAchievements = mappedAchs
            .sort(function (x, y) { return (y._sortMs || 0) - (x._sortMs || 0) })
            .slice(0, 10)
        }
        recentAchievements.forEach(function (x) { delete x._sortMs })

        return {
          userId: userId,
          nickname: user.nickname || '未知玩家',
          avatarUrl: avatarUrlMap[user.avatarUrl] || user.avatarUrl || '',
          avatarFrameId: user.avatarFrameId || '',
          totalScore: Number((scoreMap[userId] || 0).toFixed(1)),
          gameCount: gameCountMap[userId] || 0,
          equippedAchievementCount: equippedIds.length,
          recentAchievements: recentAchievements,
        }
      })
      .sort(function (a, b) { return b.totalScore - a.totalScore })

    // 7. 猪王列表：按原始 bonus 合计从高到低
    const pigKingIds = Object.keys(pigKingMap)
    // 猪王可能涉及未在半庄中出现的用户（纯 bonus 录入者），需要补查
    const missingPigIds = pigKingIds.filter(id => !userMap[id])
    if (missingPigIds.length > 0) {
      const extraUsers = await db.collection('users')
        .where({ _id: _.in(missingPigIds) })
        .field({ _id: true, nickname: true, avatarUrl: true, avatarFrameId: true })
        .get()
      for (const u of extraUsers.data) {
        userMap[u._id] = u
        if (u.avatarUrl && typeof u.avatarUrl === 'string' && u.avatarUrl.startsWith('cloud://')) {
          cloudAvatarList.push(u.avatarUrl)
        }
      }
      if (cloudAvatarList.length > 0) {
        try {
          const tempRes2 = await cloud.getTempFileURL({ fileList: cloudAvatarList })
          for (const f of tempRes2.fileList) {
            if (f.tempFileURL) avatarUrlMap[f.fileID] = f.tempFileURL
          }
        } catch (e) { /* ignore */ }
      }
    }

    const pigKingList = pigKingIds
      .map(function (userId) {
        const user = userMap[userId] || {}
        return {
          userId: userId,
          nickname: user.nickname || '未知玩家',
          avatarUrl: avatarUrlMap[user.avatarUrl] || user.avatarUrl || '',
          avatarFrameId: user.avatarFrameId || '',
          totalBonus: Math.round(pigKingMap[userId] || 0),
        }
      })
      .sort(function (a, b) { return b.totalBonus - a.totalBonus })

    // 8. 役满列表：按役满次数从高到低
    const yakumanList = Object.keys(yakumanMap)
      .map(function (userId) {
        const user = userMap[userId] || {}
        return {
          userId: userId,
          nickname: user.nickname || '未知玩家',
          avatarUrl: avatarUrlMap[user.avatarUrl] || user.avatarUrl || '',
          avatarFrameId: user.avatarFrameId || '',
          yakumanCount: yakumanMap[userId] || 0,
        }
      })
      .sort(function (a, b) { return b.yakumanCount - a.yakumanCount })

    // 9. 打点榜：把 confirmed 半庄里 inputs[].finalPoint 展开成单条记录，按分数降序取前 15
    //    1 人可出现多次。仅 confirmed 半庄。复用 hanchans / userMap / avatarUrlMap。
    var pointRecordsList = (function () {
      if (!hanchans || hanchans.length === 0) return []
      var records = []
      for (var i = 0; i < hanchans.length; i++) {
        var h = hanchans[i]
        var inputs = h.inputs || []
        var confirmedAt = h.confirmedAt || 0
        for (var j = 0; j < inputs.length; j++) {
          var input = inputs[j]
          if (!input || !input.userId) continue
          var p = parseInt(input.finalPoint, 10)
          if (isNaN(p)) continue
          records.push({
            userId: String(input.userId),
            point: p,
            confirmedAt: confirmedAt,
            hanchanId: h._id,
          })
        }
      }
      // 分数降序；并列时按时间升序（更早的在前）
      records.sort(function (a, b) {
        if (b.point !== a.point) return b.point - a.point
        return a.confirmedAt - b.confirmedAt
      })
      var top15 = records.slice(0, 15)
      return top15.map(function (r) {
        var u = userMap[r.userId] || {}
        return {
          userId: r.userId,
          nickname: u.nickname || '未知玩家',
          avatarUrl: avatarUrlMap[u.avatarUrl] || u.avatarUrl || '',
          avatarFrameId: u.avatarFrameId || '',
          point: r.point,
          confirmedAt: r.confirmedAt,
          confirmedAtStr: formatDate(r.confirmedAt),
          hanchanId: r.hanchanId,
        }
      })
    })()

    return {
      success: true,
      data: {
        list: list,
        pigKingList: pigKingList,
        yakumanList: yakumanList,
        pointRecordsList: pointRecordsList,
      },
    }
  } catch (e) {
    console.error('[getRanking] error:', e)
    return { success: false, message: e.message }
  }
}

/** 获取时间戳（兼容 Date 对象 / 数字 / 字符串） */
function getTime(d) {
  if (!d) return 0
  if (d instanceof Date) return d.getTime()
  if (typeof d === 'number') return d
  var t = new Date(d).getTime()
  return isNaN(t) ? 0 : t
}

/** 简化版日期格式：YYYY-MM-DD（按北京时间 UTC+8） */
function formatDate(ts) {
  if (!ts) return ''
  var d = new Date(ts + 8 * 3600 * 1000)
  var y = d.getUTCFullYear()
  var m = String(d.getUTCMonth() + 1).padStart(2, '0')
  var day = String(d.getUTCDate()).padStart(2, '0')
  return y + '-' + m + '-' + day
}
