/**
 * reviewHandSubmission 云函数
 * 小游戏 — 管理员审核和牌提交
 *
 * 权限：仅 ADMIN_OPENIDS 中的 openid 可调用
 *
 * action 取值：
 *   'list'     — 查询全部提交记录（含提交人昵称/头像），按时间倒序
 *   'approve'  — 通过审核，编辑番数
 *     入参：submissionId, hanNumber(番数)
 *   'reject'   — 驳回审核
 *     入参：submissionId, reviewNote(驳回原因, 可选)
 *
 * 扣减规则：
 *   - 提交时 status='pending'，不扣减牌
 *   - 通过后 status='approved'，getTileCollection 中自动扣减
 *   - 驳回后 status='rejected'，不扣减牌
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

  // ① 权限校验
  if (!ADMIN_OPENIDS.includes(OPENID)) {
    return { success: false, message: '无权限，仅管理员可操作' }
  }

  const { action } = event

  try {
    // 确保集合存在
    try { await db.createCollection('tile_hand_submissions') } catch (e) { /* 已存在 */ }
  } catch (e) { /* ignore */ }

  if (action === 'list') {
    return _listAll(event)
  } else if (action === 'approve') {
    return _approve(event)
  } else if (action === 'reject') {
    return _reject(event)
  }

  return { success: false, message: '未知 action: ' + action }
}

// ───────── 查询全部提交记录 ─────────
async function _listAll(event) {
  const { statusFilter } = event // 'pending' | 'approved' | 'rejected' | undefined(全部)

  try {
    // 分页获取全量提交记录
    const allSubs = []
    let offset = 0
    const batchSize = 100

    let query = {}
    if (statusFilter) {
      query.status = statusFilter
    }

    while (true) {
      const batch = await db.collection('tile_hand_submissions')
        .where(query)
        .orderBy('submittedAt', 'desc')
        .skip(offset)
        .limit(batchSize)
        .get()
      allSubs.push(...batch.data)
      if (batch.data.length < batchSize) break
      offset += batchSize
    }

    // 批量查询提交人信息
    const userIds = [...new Set(allSubs.map(s => s.userId).filter(Boolean))]
    const userMap = {}

    if (userIds.length > 0) {
      // 分批查询（where in 限制）
      const chunkSize = 20
      for (let i = 0; i < userIds.length; i += chunkSize) {
        const chunk = userIds.slice(i, i + chunkSize)
        const userRes = await db.collection('users')
          .where({ _id: _.in(chunk) })
          .limit(chunkSize)
          .get()
        for (const u of userRes.data) {
          userMap[u._id] = {
            nickname: u.nickname || u.nickName || '未知',
            avatarUrl: u.avatarUrl || '',
          }
        }
      }
    }

    // 组装返回
    const subs = allSubs.map(s => {
      const userInfo = userMap[s.userId] || {}
      return {
        _id: s._id,
        userId: s.userId,
        nickname: userInfo.nickname || '未知用户',
        avatarUrl: userInfo.avatarUrl || '',
        tiles: s.tiles || [],
        totalCount: s.totalCount || 14,
        status: s.status || 'pending',
        submittedAt: s.submittedAt || 0,
        submittedAtStr: s.submittedAtStr || '',
        reviewedAt: s.reviewedAt || null,
        reviewedAtStr: s.reviewedAtStr || '',
        hanNumber: s.hanNumber || null,
        reviewNote: s.reviewNote || '',
      }
    })

    // 统计
    const pendingCount = subs.filter(s => s.status === 'pending').length
    const approvedCount = subs.filter(s => s.status === 'approved').length
    const rejectedCount = subs.filter(s => s.status === 'rejected').length

    return {
      success: true,
      submissions: subs,
      totalCount: subs.length,
      pendingCount,
      approvedCount,
      rejectedCount,
    }
  } catch (err) {
    console.error('[reviewHandSubmission] list error:', err)
    return { success: false, message: err.message }
  }
}

// ───────── 通过审核 ─────────
async function _approve(event) {
  const { submissionId, hanNumber } = event

  if (!submissionId) {
    return { success: false, message: '缺少 submissionId' }
  }

  const han = parseInt(hanNumber, 10)
  if (isNaN(han) || han < 0) {
    return { success: false, message: '番数必须为非负整数' }
  }

  try {
    // 查询提交记录
    const subRes = await db.collection('tile_hand_submissions')
      .doc(submissionId)
      .get()

    if (!subRes.data) {
      return { success: false, message: '提交记录不存在' }
    }

    const sub = subRes.data
    if (sub.status === 'approved') {
      // 已通过，仅更新番数
      const now = Date.now()
      const tsStr = new Date(now + 8 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19)
      await db.collection('tile_hand_submissions').doc(submissionId).update({
        data: {
          hanNumber: han,
          reviewedAt: now,
          reviewedAtStr: tsStr,
        },
      })
      return { success: true, message: '番数已更新' }
    }

    if (sub.status === 'rejected') {
      return { success: false, message: '该记录已驳回，无法通过' }
    }

    // 待审核 → 通过
    const now = Date.now()
    const tsStr = new Date(now + 8 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19)
    const { OPENID } = cloud.getWXContext()

    await db.collection('tile_hand_submissions').doc(submissionId).update({
      data: {
        status: 'approved',
        hanNumber: han,
        reviewedAt: now,
        reviewedAtStr: tsStr,
        reviewedBy: OPENID,
      },
    })

    return { success: true, message: '已通过审核' }
  } catch (err) {
    console.error('[reviewHandSubmission] approve error:', err)
    return { success: false, message: err.message }
  }
}

// ───────── 驳回审核 ─────────
async function _reject(event) {
  const { submissionId, reviewNote } = event

  if (!submissionId) {
    return { success: false, message: '缺少 submissionId' }
  }

  try {
    const subRes = await db.collection('tile_hand_submissions')
      .doc(submissionId)
      .get()

    if (!subRes.data) {
      return { success: false, message: '提交记录不存在' }
    }

    const sub = subRes.data

    // 已通过的可以驳回（退回牌）
    if (sub.status === 'rejected') {
      return { success: false, message: '该记录已驳回' }
    }

    const now = Date.now()
    const tsStr = new Date(now + 8 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19)
    const { OPENID } = cloud.getWXContext()

    await db.collection('tile_hand_submissions').doc(submissionId).update({
      data: {
        status: 'rejected',
        reviewedAt: now,
        reviewedAtStr: tsStr,
        reviewedBy: OPENID,
        reviewNote: reviewNote || '',
      },
    })

    return { success: true, message: '已驳回' }
  } catch (err) {
    console.error('[reviewHandSubmission] reject error:', err)
    return { success: false, message: err.message }
  }
}
