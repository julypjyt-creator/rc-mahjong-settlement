/**
 * getStats 云函数
 * 聚合当前用户的基础战绩统计（跨所有房间）
 * 支持 startTime / endTime 日期筛选
 * 支持 ruleModes 规则模式筛选
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

// 规则模式标签映射（与前端一致）
const RULE_MODE_LABELS = { m: 'M规', high: '最高位战', c: 'C规', default: '默认规则' }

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

    // 3. 如果有规则模式筛选，先获取匹配的房间 ID 列表
    //    注意：旧房间可能没有 ruleMode 字段，缺失时视为 'default'
    let allowedRoomIds = null
    if (ruleModes && Array.isArray(ruleModes) && ruleModes.length > 0) {
      const includeDefault = ruleModes.indexOf('default') >= 0

      // 查询有明确 ruleMode 且匹配的房间
      const modeWhere = {
        status: db.command.in(['active', 'dissolved']),
        isTest: db.command.neq(true),
      }
      // 只查询明确存在的 ruleMode 值（排除 undefined）
      if (includeDefault) {
        // 选了 default：需要匹配 default 或其他选中的模式
        const explicitModes = ruleModes.filter(function(m) { return m !== 'default' })
        if (explicitModes.length > 0) {
          modeWhere.ruleMode = db.command.in(explicitModes)
        }
        // default 的匹配在下面单独处理（含无 ruleMode 字段的旧房间）
      } else {
        modeWhere.ruleMode = db.command.in(ruleModes)
      }

      const modeRoomsRes = await db.collection('rooms')
        .where(modeWhere)
        .field({ _id: true, ruleMode: true })
        .limit(100)
        .get()

      var roomIdSet = new Set(modeRoomsRes.data.map(function(r) { return String(r._id) }))

      // 如果包含 default，额外查一次没有 ruleMode 字段的旧房间
      if (includeDefault) {
        var oldRoomWhere = {
          status: db.command.in(['active', 'dissolved']),
          isTest: db.command.neq(true),
        }
        // 用 exists(false) 找出 ruleMode 字段不存在的文档
        oldRoomWhere.ruleMode = db.command.exists(false)
        try {
          var oldRoomRes = await db.collection('rooms')
            .where(oldRoomWhere)
            .field({ _id: true })
            .limit(100)
            .get()
          oldRoomRes.data.forEach(function(r) { roomIdSet.add(String(r._id)) })
        } catch(e) {
          // exists 命令在某些环境可能不支持，忽略错误
          console.warn('[getStats] exists() not supported, skipping legacy room match:', e.message)
        }
        // 同时也把 ruleMode === 'default' 的加进来（如果有显式设置的）
        var defaultRoomRes = await db.collection('rooms')
          .where({
            status: db.command.in(['active', 'dissolved']),
            ruleMode: 'default',
            isTest: db.command.neq(true),
          })
          .field({ _id: true })
          .limit(100)
          .get()
        defaultRoomRes.data.forEach(function(r) { roomIdSet.add(String(r._id)) })
      }

      allowedRoomIds = roomIdSet
      // 无匹配房间时直接返回空结果
      if (allowedRoomIds.size === 0) {
        return {
          success: true,
          data: {
            totalGames: 0,
            avgRank: 0,
            rank1Rate: 0,
            rank2Rate: 0,
            rank3Rate: 0,
            rank4Rate: 0,
            maxPoint: 0,
            avgPoint: 0,
            rankCounts: [0, 0, 0, 0],
            yakumanCount: 0,
            sanbaimanCount: 0,
            baimanCount: 0,
          }
        }
      }
    }

    // 4. 查询用户参与的所有已结算半庄（confirmed / locked）
    const whereCond = {
      status: db.command.in(['confirmed', 'locked'])
    }
    if (testRoomIds.length > 0) {
      whereCond.roomId = db.command.nin(testRoomIds)
    }
    // 日期筛选：按 confirmedAt 过滤
    if (startTime || endTime) {
      const confirmedAtCond = {}
      if (startTime) confirmedAtCond.$gte = startTime
      if (endTime) confirmedAtCond.$lte = endTime
      whereCond.confirmedAt = confirmedAtCond
    }
    // 4. 分页获取所有已结算半庄（confirmed / locked），避免 limit 截断导致漏算
    const hanchanRes = []
    {
      let offset = 0
      const pageSize = 500
      while (true) {
        const pageRes = await db
          .collection('hanchan_records')
          .where(whereCond)
          .orderBy('confirmedAt', 'asc')
          .skip(offset)
          .limit(pageSize)
          .get()
        const pageData = pageRes.data
        if (pageData.length === 0) break
        hanchanRes.push(...pageData)
        if (pageData.length < pageSize) break
        offset += pageSize
        if (offset > 5000) break // 安全上限
      }
    }

    // 内存过滤：只保留包含当前用户的记录，并应用规则模式过滤
    let myHanchans = hanchanRes.filter(h =>
      h.calculatedScores && h.calculatedScores.some(s => String(s.userId) === String(userId))
    )
    if (allowedRoomIds) {
      myHanchans = myHanchans.filter(h => allowedRoomIds.has(String(h.roomId || '')))
    }
    const totalGames = myHanchans.length

    if (totalGames === 0) {
      return {
        success: true,
        data: {
          totalGames: 0,
          avgRank: 0,
          rank1Rate: 0,
          rank2Rate: 0,
          rank3Rate: 0,
          rank4Rate: 0,
          maxPoint: 0,
          avgPoint: 0,
          rankCounts: [0, 0, 0, 0],
          yakumanCount: 0,
          sanbaimanCount: 0,
          baimanCount: 0,
        }
      }
    }

    // 4. 遍历半庄：统计顺位分布、录入点数、役满/三倍满
    let rankCounts = [0, 0, 0, 0]  // [1位, 2位, 3位, 4位]
    let totalPoint = 0
    let maxPoint = -Infinity
    let pointCount = 0
    let yakumanCount = 0
    let sanbaimanCount = 0
    let baimanCount = 0

    for (const h of myHanchans) {
      if (h.calculatedScores) {
        for (const s of h.calculatedScores) {
          if (String(s.userId) === String(userId)) {
            if (s.rank >= 1 && s.rank <= 4) {
              rankCounts[s.rank - 1]++
            }
            // 统计役满/三倍满/倍满
            const tags = (s.limitTag || '').split(',').map(t => t.trim())
            if (tags.includes('yakuman')) yakumanCount++
            if (tags.includes('sanbaiman')) sanbaimanCount++
            if (tags.includes('baiman')) baimanCount++
          }
        }
      }
      if (h.inputs) {
        for (const inp of h.inputs) {
          if (String(inp.userId) === String(userId) && typeof inp.finalPoint === 'number') {
            totalPoint += inp.finalPoint
            pointCount++
            if (inp.finalPoint > maxPoint) {
              maxPoint = inp.finalPoint
            }
          }
        }
      }
    }

    // 5. 计算指标
    const [n1, n2, n3, n4] = rankCounts
    const gameCount = n1 + n2 + n3 + n4

    const avgRank = gameCount > 0
      ? parseFloat(((1 * n1 + 2 * n2 + 3 * n3 + 4 * n4) / gameCount).toFixed(2))
      : 0

    const rank1Rate = gameCount > 0 ? parseFloat(((n1 / gameCount) * 100).toFixed(2)) : 0
    const rank2Rate = gameCount > 0 ? parseFloat(((n2 / gameCount) * 100).toFixed(2)) : 0
    const rank3Rate = gameCount > 0 ? parseFloat(((n3 / gameCount) * 100).toFixed(2)) : 0
    const rank4Rate = gameCount > 0 ? parseFloat(((n4 / gameCount) * 100).toFixed(2)) : 0

    const finalMaxPoint = maxPoint === -Infinity ? 0 : maxPoint
    const avgPoint = pointCount > 0 ? Math.round(totalPoint / pointCount) : 0

    return {
      success: true,
      data: {
        totalGames: totalGames,
        avgRank,
        rank1Rate,
        rank2Rate,
        rank3Rate,
        rank4Rate,
        maxPoint: finalMaxPoint,
        avgPoint,
        rankCounts,
        yakumanCount,
        sanbaimanCount,
        baimanCount,
      }
    }
  } catch (err) {
    console.error('[getStats]', err)
    return { success: false, message: err.message || '获取统计数据失败' }
  }
}
