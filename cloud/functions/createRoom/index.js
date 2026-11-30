/**
 * 创建房间云函数
 *
 * 流程：
 * 1. 获取调用者 OPENID
 * 2. 校验 rules 参数完整性
 * 3. 检查用户是否已在 active 房间
 * 4. 生成唯一四位数房间码
 * 5. 写入 rooms 集合
 * 6. 更新 users 集合 activeRoomId
 * 7. 返回 { id, code }
 */

const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

// 默认规则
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

/**
 * 生成不重复的四位数房间码
 */
async function generateRoomCode(retries = 10) {
  for (let i = 0; i < retries; i++) {
    const code = String(Math.floor(1000 + Math.random() * 9000))

    const { total } = await db
      .collection('rooms')
      .where({ code, status: 'active' })
      .count()

    if (total === 0) return code
  }
  throw new Error('生成房间码失败，请稍后重试')
}

/**
 * 校验规则参数
 */
function validateRules(rules) {
  const required = [
    'rankPoint1',
    'rankPoint2',
    'rankPoint3',
    'rankPoint4',
    'multiplier',
    'bonus',
    'totalPoint',
  ]

  const merged = { ...DEFAULT_RULES, ...rules }

  for (const key of required) {
    if (typeof merged[key] !== 'number' || isNaN(merged[key])) {
      return { valid: false, message: `参数 ${key} 必须为数字` }
    }
  }

  if (merged.totalPoint <= 0) {
    return { valid: false, message: '总分数必须大于 0' }
  }

  if (merged.multiplier <= 0) {
    return { valid: false, message: '倍数必须大于 0' }
  }

  return { valid: true, rules: merged }
}

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext()

  if (!OPENID) {
    return { success: false, message: '未获取到用户身份' }
  }

  // 1. 校验规则
  const validation = validateRules(event.rules)
  if (!validation.valid) {
    return { success: false, message: validation.message }
  }

  const rules = validation.rules

  // 2. 查询当前用户
  const userRes = await db.collection('users').where({ _openid: OPENID }).get()
  if (userRes.data.length === 0) {
    return { success: false, message: '用户不存在，请先登录' }
  }

  const user = userRes.data[0]

  // 3. 如果已在活跃房间，自动退出旧房间（方便创建新房间）
  if (user.activeRoomId) {
    const oldRoomRes = await db
      .collection('rooms')
      .doc(user.activeRoomId)
      .get()
      .catch(() => ({ data: null }))

    if (oldRoomRes.data && oldRoomRes.data.status === 'active') {
      // 从旧房间移除
      const newMembers = (oldRoomRes.data.memberUserIds || []).filter(
        (uid) => uid !== user._id
      )
      await db.collection('rooms').doc(user.activeRoomId).update({
        data: { memberUserIds: newMembers, updatedAt: Date.now() },
      })
    }
  }

  // 4. 生成唯一房间码
  let code
  try {
    code = await generateRoomCode()
  } catch (e) {
    return { success: false, message: e.message }
  }

  // 5. 写入房间记录
  const now = Date.now()
  const room = {
    code,
    status: 'active',
    ownerUserId: user._id,
    memberUserIds: [user._id],
    rules,
    ruleMode: event.ruleMode || 'default',
    seatMap: {},
    createdAt: now,
    updatedAt: now,
  }

  const addRes = await db.collection('rooms').add({ data: room })
  const roomId = addRes._id

  // 6. 更新用户 activeRoomId
  await db.collection('users').doc(user._id).update({
    data: { activeRoomId: roomId, updatedAt: now },
  })

  // 7. 开门大吉成就判定
  const LUCKY_CODES = {
    '3165': 'ach_3165',
    '4399': 'ach_4399',
    '9527': 'ach_9527',
    '8848': 'ach_8848',
  }
  const luckyAchId = LUCKY_CODES[code]
  if (luckyAchId) {
    // 异步授予，不阻塞返回
    grantAchievementAsync(user._id, luckyAchId).catch((e) =>
      console.error('[createRoom] 开门大吉成就授予失败:', e)
    )
  }

  return {
    success: true,
    data: { id: roomId, code },
  }
}

/**
 * 授予成就（内部函数，用于 createRoom 等场景直接授予）
 */
async function grantAchievementAsync(userId, achievementId) {
  const existRes = await db.collection('user_achievements')
    .where({ userId, achievementId })
    .limit(1)
    .get()

  if (existRes.data.length > 0) {
    // 已有记录，更新
    const record = existRes.data[0]
    if (!record.isEarned) {
      await db.collection('user_achievements').doc(record._id).update({
        data: { isEarned: true, earnedAt: new Date(), updatedAt: new Date() },
      })
    }
    return
  }

  // 首次授予
  await db.collection('user_achievements').add({
    data: {
      userId,
      achievementId,
      isEarned: true,
      earnedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  })
}
