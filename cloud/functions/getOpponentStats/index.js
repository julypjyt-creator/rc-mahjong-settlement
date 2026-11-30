/**
 * getOpponentStats 云函数
 * 聚合当前用户所有对手的平顺和综点数据（跨所有房间）
 * v3: 加入 startTime/endTime 日期筛选
 * v4: 加入 ruleModes 规则模式筛选
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext()
  if (!OPENID) {
    return { success: false, message: '无法获取用户信息' }
  }

  const { startTime, endTime, ruleModes } = event

  try {
    // 1. 找到当前用户
    const userRes = await db.collection('users').where({ _openid: OPENID }).limit(1).get()
    if (userRes.data.length === 0) {
      return { success: false, message: '用户不存在' }
    }
    const user = userRes.data[0]
    const userId = user._id

    // 2. 排除测试房间
    const testRoomsRes = await db.collection('rooms').where({ isTest: true }).field({ _id: true }).get()
    const testRoomIds = testRoomsRes.data.map(r => r._id)

    // 规则模式筛选：获取匹配的房间 ID 集合
    // 注意：旧房间可能没有 ruleMode 字段，缺失时视为 'default'
    let allowedRoomIds = null
    if (ruleModes && Array.isArray(ruleModes) && ruleModes.length > 0) {
      var includeDefault = ruleModes.indexOf('default') >= 0

      // 查询有明确 ruleMode 且匹配的房间
      var modeWhere = {
        status: db.command.in(['active', 'dissolved']),
        isTest: db.command.neq(true),
      }
      if (includeDefault) {
        var explicitModes = ruleModes.filter(function(m) { return m !== 'default' })
        if (explicitModes.length > 0) {
          modeWhere.ruleMode = db.command.in(explicitModes)
        }
      } else {
        modeWhere.ruleMode = db.command.in(ruleModes)
      }

      var modeRoomsRes = await db.collection('rooms')
        .where(modeWhere)
        .field({ _id: true, ruleMode: true })
        .limit(100)
        .get()

      var roomIdSet = new Set(modeRoomsRes.data.map(function(r) { return r._id }))

      // 如果包含 default，额外查没有 ruleMode 字段的旧房间 + 显式 'default' 的房间
      if (includeDefault) {
        // 显式 ruleMode === 'default' 的房间
        try {
          var defaultRes = await db.collection('rooms')
            .where({
              status: db.command.in(['active', 'dissolved']),
              ruleMode: 'default',
              isTest: db.command.neq(true),
            })
            .field({ _id: true })
            .limit(100)
            .get()
          defaultRes.data.forEach(function(r) { roomIdSet.add(r._id) })
        } catch(e) { /* ignore */ }

        // ruleMode 字段不存在的旧房间（视为默认规则）
        try {
          var oldRoomRes = await db.collection('rooms')
            .where({
              status: db.command.in(['active', 'dissolved']),
              isTest: db.command.neq(true),
            })
            .field({ _id: true, ruleMode: true })
            .limit(200)
            .get()
          oldRoomRes.data.forEach(function(r) {
            if (!r.ruleMode) { roomIdSet.add(r._id) }
          })
        } catch(e) { /* ignore */ }
      }

      allowedRoomIds = roomIdSet
      if (allowedRoomIds.size === 0) {
        return {
          success: true,
          data: { avgRankList: [], totalScoreList: [], myFortuneList: [], pigKingList: [] }
        }
      }
    }

    // 3. 查询已结算半庄（去掉 calculatedScores.userId 嵌套查询，改为内存过滤）
    const whereCond = {
      status: db.command.in(['confirmed', 'locked'])
    }
    if (testRoomIds.length > 0) {
      whereCond.roomId = db.command.nin(testRoomIds)
    }
    if (startTime || endTime) {
      const confirmedAtCond = {}
      if (startTime) confirmedAtCond.$gte = startTime
      if (endTime) confirmedAtCond.$lte = endTime
      whereCond.confirmedAt = confirmedAtCond
    }
    // 分页获取所有半庄记录（避免 limit 截断）
    const allHanchans = []
    let offset = 0
    const pageSize = 500
    while (true) {
      const pageRes = await db
        .collection('hanchan_records')
        .where(whereCond)
        .orderBy('confirmedAt', 'desc')
        .skip(offset)
        .limit(pageSize)
        .get()
      const pageData = pageRes.data
      if (pageData.length === 0) break
      allHanchans.push(...pageData)
      if (pageData.length < pageSize) break
      offset += pageSize
      // 安全上限
      if (offset > 5000) break
    }

    // 内存过滤：只保留包含当前用户的记录
    let myHanchans = allHanchans.filter(h =>
      h.calculatedScores && h.calculatedScores.some(s => s.userId === userId)
    )

    // 规则模式过滤：只保留匹配房间内的半庄
    if (allowedRoomIds) {
      myHanchans = myHanchans.filter(h => allowedRoomIds.has(h.roomId))
    }

    if (myHanchans.length === 0) {
      return {
        success: true,
        data: { avgRankList: [], totalScoreList: [], myFortuneList: [], pigKingList: [] }
      }
    }

    // 4. 按 roomId 分组半庄
    const hanchanByRoom = {}
    for (const h of myHanchans) {
      if (!h.roomId) continue
      if (!hanchanByRoom[h.roomId]) hanchanByRoom[h.roomId] = []
      hanchanByRoom[h.roomId].push(h)
    }

    const roomIds = Object.keys(hanchanByRoom)
    if (roomIds.length === 0) {
      return {
        success: true,
        data: { avgRankList: [], totalScoreList: [], myFortuneList: [], pigKingList: [] }
      }
    }

    // 5. 批量查房间
    // 修复（2026-09-17）：云函数内 .get() 默认只返回 100 条，房间数 >100 时
    // 后半部分的 bonus 会被静默丢掉，导致「对手综点 / 我的福星」少算 bonus。
    // 改为分页查询，并对 _id 做 String() 对齐（与 getRanking 口径一致）。
    const roomMap = {}
    {
      const ROOM_PAGE = 100
      for (let roff = 0; roff < roomIds.length; roff += ROOM_PAGE) {
        const roomsRes = await db.collection('rooms')
          .where({ _id: db.command.in(roomIds.slice(roff, roff + ROOM_PAGE)) })
          .field({ _id: true, bonusValues: true, rules: true })
          .get()
        for (const r of roomsRes.data) {
          roomMap[String(r._id)] = r
        }
      }
    }

    // 6. 遍历半庄，聚合对手数据 + 猪王数据
    const opponentMap = {}
    const pigKingMap = {} // 猪王：累计原始 bonus 值

    for (const roomId of roomIds) {
      const room = roomMap[String(roomId)]
      const bonusRate = (room && room.rules && room.rules.bonus) || 0
      const bonusValues = (room && room.bonusValues) || {}
      const myBonus = (bonusValues[userId] || 0) * bonusRate
      const hanchans = hanchanByRoom[roomId] || []

      for (const h of hanchans) {
        if (!h.calculatedScores) continue

        const myScoreObj = h.calculatedScores.find(s => s.userId === userId)
        const myHanchanScore = myScoreObj ? (myScoreObj.calculatedScore || 0) : 0

        for (const s of h.calculatedScores) {
          if (s.userId === userId) continue
          if (!opponentMap[s.userId]) {
            opponentMap[s.userId] = { games: 0, totalRank: 0, totalScore: 0, myScore: 0 }
          }
          opponentMap[s.userId].games++
          opponentMap[s.userId].totalRank += s.rank || 0
          opponentMap[s.userId].totalScore += s.calculatedScore || 0
          opponentMap[s.userId].myScore += myHanchanScore
        }
      }

      // 房间级别 bonus
      const roomOpponents = new Set()
      for (const h of hanchans) {
        if (!h.calculatedScores) continue
        for (const s of h.calculatedScores) {
          if (s.userId !== userId) roomOpponents.add(s.userId)
        }
      }

      for (const oid of roomOpponents) {
        if (!opponentMap[oid]) continue
        const opponentBonus = (bonusValues[oid] || 0) * bonusRate
        opponentMap[oid].totalScore += opponentBonus
        opponentMap[oid].myScore += myBonus
      }

      // 猪王：累加房间中所有人的原始 bonus 值（包含负数和当前用户自己）
      for (const uid of Object.keys(bonusValues)) {
        const rawBonus = bonusValues[uid] || 0
        // 统计所有非零 bonus，包括负数
        if (rawBonus !== 0) {
          if (!pigKingMap[uid]) pigKingMap[uid] = { totalBonus: 0 }
          pigKingMap[uid].totalBonus += rawBonus
        }
      }
    }

    const opponentIds = Object.keys(opponentMap)
    if (opponentIds.length === 0) {
      return {
        success: true,
        data: { avgRankList: [], totalScoreList: [], myFortuneList: [], pigKingList: [] }
      }
    }

    // 7. 批量查对手资料（猪王可能包含未在半庄中出现的用户，也要查）
    const allUserIds = Array.from(new Set([...opponentIds, ...Object.keys(pigKingMap)]))
    const profileRes = await db.collection('users')
      .where({ _id: db.command.in(allUserIds) })
      .field({ nickname: true, avatarUrl: true, avatarFrameId: true })
      .get()
    const profileMap = {}
    const cloudAvatarList = []
    for (const p of profileRes.data) {
      profileMap[p._id] = p
      if (p.avatarUrl && typeof p.avatarUrl === 'string' && p.avatarUrl.startsWith('cloud://')) {
        cloudAvatarList.push(p.avatarUrl)
      }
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
        console.warn('[getOpponentStats] getTempFileURL failed:', e.message)
      }
    }

    // 8. 计算指标并构建列表
    const allOpponents = opponentIds.map(oid => {
      const d = opponentMap[oid]
      const avgRank = d.games > 0
        ? parseFloat((d.totalRank / d.games).toFixed(2))
        : 0
      const prof = profileMap[oid] || {}
      return {
        userId: oid,
        nickname: prof.nickname || '未知',
        avatarUrl: avatarUrlMap[prof.avatarUrl] || prof.avatarUrl || '',
        avatarFrameId: prof.avatarFrameId || '',
        games: d.games,
        avgRank,
        totalScore: parseFloat(d.totalScore.toFixed(1)),
        myScore: parseFloat(d.myScore.toFixed(1)),
      }
    })

    const avgRankList = [...allOpponents]
      .filter(o => o.games > 0)
      .sort((a, b) => a.avgRank - b.avgRank)

    const totalScoreList = [...allOpponents]
      .filter(o => o.games > 0)
      .sort((a, b) => b.totalScore - a.totalScore)

    const myFortuneList = [...allOpponents]
      .filter(o => o.games > 0)
      .sort((a, b) => b.myScore - a.myScore)

    // 猪王列表：按原始 bonus 值合计从高到低
    const pigKingIds = Object.keys(pigKingMap)
    const pigKingList = pigKingIds.map(oid => {
      const d = pigKingMap[oid]
      const prof = profileMap[oid] || {}
      return {
        userId: oid,
        nickname: prof.nickname || '未知',
        avatarUrl: avatarUrlMap[prof.avatarUrl] || prof.avatarUrl || '',
        avatarFrameId: prof.avatarFrameId || '',
        totalBonus: Math.round(d.totalBonus),
      }
    }).sort((a, b) => b.totalBonus - a.totalBonus)

    return {
      success: true,
      data: { avgRankList, totalScoreList, myFortuneList, pigKingList }
    }
  } catch (err) {
    console.error('[getOpponentStats]', err)
    return { success: false, message: err.message || '获取对手统计失败' }
  }
}
