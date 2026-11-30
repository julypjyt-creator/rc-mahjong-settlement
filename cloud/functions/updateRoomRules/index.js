/**
 * updateRoomRules 云函数 — 修改活跃房间的规则
 *
 * 权限：仅房主（ownerUserId）或管理员
 * 限制：房间必须 status=active；已开始录分也允许改（历史半庄在下次结算确认时按新规则计算）
 * 语义：生产 wx-server-sdk，update 带 {data:...} 包装
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

// 管理员 openid 白名单：读云函数环境变量 ADMIN_OPENIDS（逗号分隔）
// 未配置时为空数组 —— 管理员功能全部关闭。开源版不写死任何 openid
const ADMIN_OPENIDS = (process.env.ADMIN_OPENIDS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)

// 与 createRoom 保持一致
const DEFAULT_RULES = {
  rankPoint1: 15000,
  rankPoint2: 5000,
  rankPoint3: -5000,
  rankPoint4: -15000,
  multiplier: 2,
  bonus: 2,
  totalPoint: 100000,
  seatBreakTie: false,
}

function validateRules(rules) {
  if (!rules || typeof rules !== 'object') {
    return { valid: false, message: '缺少规则参数' }
  }
  const merged = Object.assign({}, DEFAULT_RULES, rules)
  const required = ['rankPoint1', 'rankPoint2', 'rankPoint3', 'rankPoint4', 'multiplier', 'bonus', 'totalPoint']
  for (const key of required) {
    if (typeof merged[key] !== 'number' || isNaN(merged[key])) {
      return { valid: false, message: '参数 ' + key + ' 必须为数字' }
    }
  }
  if (merged.totalPoint <= 0) return { valid: false, message: '总分数必须大于 0' }
  if (merged.multiplier <= 0) return { valid: false, message: '倍数必须大于 0' }
  return { valid: true, rules: merged }
}

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext()
  if (!OPENID) return { success: false, message: '未获取到用户身份' }
  const isAdmin = ADMIN_OPENIDS.includes(OPENID)

  const { roomId, rules, ruleMode } = event
  if (!roomId || typeof roomId !== 'string') {
    return { success: false, message: '缺少 roomId' }
  }

  const validation = validateRules(rules)
  if (!validation.valid) {
    return { success: false, message: validation.message }
  }

  try {
    // 用 where 读取（生产 doc().get() 语义与 node-sdk 不同，统一走 where）
    const roomRes = await db.collection('rooms')
      .where({ _id: roomId })
      .field({ status: true, ownerUserId: true, ruleMode: true })
      .limit(1)
      .get()
    if (roomRes.data.length === 0) {
      return { success: false, message: '房间不存在' }
    }
    const room = roomRes.data[0]
    if (room.status !== 'active') {
      return { success: false, message: '房间已解散，不能修改规则' }
    }

    // 取调用者 users._id
    const userRes = await db.collection('users')
      .where({ _openid: OPENID })
      .field({ _id: true })
      .limit(1)
      .get()
    const myUserId = userRes.data.length > 0 ? userRes.data[0]._id : null

    if (!isAdmin && myUserId !== room.ownerUserId) {
      return { success: false, message: '只有房主可以修改房间规则' }
    }

    const updateData = {
      rules: validation.rules,
      ruleMode: (typeof ruleMode === 'string' && ruleMode) ? ruleMode : (room.ruleMode || 'default'),
      updatedAt: Date.now(),
    }
    await db.collection('rooms').doc(roomId).update({ data: updateData })

    return { success: true, data: { rules: validation.rules, ruleMode: updateData.ruleMode } }
  } catch (err) {
    console.error('[updateRoomRules] error:', err)
    return { success: false, message: '服务异常：' + (err.errMsg || err.message || String(err)) }
  }
}
