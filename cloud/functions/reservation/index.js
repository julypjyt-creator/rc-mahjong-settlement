/**
 * reservation 云函数 — 约桌预约（多 action 模式，参照 drawFortune）
 *
 * actions:
 *   roster  — 拉取可选人员名单（users 集合）
 *   create  — 新建预约（参数守卫：日期必填且不早于今天北京时间）
 *   list    — 有效预约列表（status=active 且 playDate >= 今天北京时间，升序）
 *   join    — 加入预约（_.addToSet 幂等）
 *   leave   — 退出预约（_.pull，仅限本人）
 *   cancel  — 取消预约（仅创建者或管理员，软删 status='cancelled'）
 *
 * 设计要点：
 *   - playDate 存北京时间日期字符串 "YYYY-MM-DD"，失效判断为字符串比较，规避服务器 UTC+0 时区坑
 *   - 只存 userId，不存昵称快照；list 时批量 join users 补全昵称/头像
 *   - 全部写 action 均有参数守卫（createRoom/drawFortune 无守卫的教训）
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

// 管理员 openid（与 getRoomDetail 等保持一致）
// 管理员 openid 白名单：读云函数环境变量 ADMIN_OPENIDS（逗号分隔）
// 未配置时为空数组 —— 管理员功能全部关闭。开源版不写死任何 openid
const ADMIN_OPENIDS = (process.env.ADMIN_OPENIDS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)

// 允许一次 in 查询的最大人数（86 人规模单页足够，留余量）
const ROSTER_LIMIT = 100
const NOTE_MAX_LEN = 200

/** 今天的北京时间日期字符串 "YYYY-MM-DD"（服务器是 UTC+0，+8h 后用 UTC 方法读取） */
function bjToday() {
  const d = new Date(Date.now() + 8 * 3600 * 1000)
  const y = d.getUTCFullYear()
  const m = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return y + '-' + m + '-' + day
}

/** 校验 "YYYY-MM-DD" 格式 */
function isValidDateStr(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(new Date(s + 'T00:00:00Z').getTime())
}

/** 校验 "HH:mm" 格式 */
function isValidTimeStr(s) {
  return typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s)
}

/** 批量把 cloud:// 头像 fileID 转成临时 HTTPS URL（否则客户端只能读到本人上传的文件，他人头像空白） */
async function convertCloudAvatars(users) {
  const fileIds = Array.from(new Set(
    users.map(u => u.avatarUrl).filter(url => typeof url === 'string' && url.indexOf('cloud://') === 0)
  ))
  if (fileIds.length === 0) return
  try {
    const tempRes = await cloud.getTempFileURL({ fileList: fileIds })
    const urlMap = {}
    ;(tempRes.fileList || []).forEach(item => {
      if (item.tempFileURL) urlMap[item.fileID] = item.tempFileURL
    })
    users.forEach(u => {
      if (urlMap[u.avatarUrl]) u.avatarUrl = urlMap[u.avatarUrl]
    })
  } catch (e) {
    // 转换失败保留原 fileID（自己的头像仍可读，不至于全崩）
    console.warn('[reservation] avatar convert failed:', e.message)
  }
}

/** 批量取用户档案（_id → {id, nickname, avatarUrl}），容错缺文档 */
async function fetchUserMap(userIds) {
  const ids = Array.from(new Set((userIds || []).filter(Boolean)))
  if (ids.length === 0) return {}
  const map = {}
  // 分批 in 查询（每批 ≤ 100，当前规模一批即可）
  for (let i = 0; i < ids.length; i += 100) {
    const batch = ids.slice(i, i + 100)
    const res = await db.collection('users')
      .where({ _id: _.in(batch) })
      .field({ nickname: true, avatarUrl: true })
      .limit(100)
      .get()
    res.data.forEach(u => {
      map[u._id] = { id: u._id, nickname: u.nickname || '未知玩家', avatarUrl: u.avatarUrl || '' }
    })
  }
  // 头像统一转临时链接（本人与他人头像都能显示）
  await convertCloudAvatars(Object.keys(map).map(id => map[id]))
  return map
}

/** 拼装预约卡片（补全昵称头像 + mine/joined 标记） */
async function decorateList(rows, myUserId) {
  const allIds = []
  rows.forEach(r => {
    allIds.push(r.creatorId)
    ;(r.joinedIds || []).forEach(id => allIds.push(id))
  })
  const userMap = await fetchUserMap(allIds)
  return rows.map(r => ({
    id: r._id,
    creatorId: r.creatorId,
    creator: userMap[r.creatorId] || { id: r.creatorId, nickname: '未知玩家', avatarUrl: '' },
    playDate: r.playDate,
    startTime: r.startTime || '',
    endTime: r.endTime || '',
    note: r.note || '',
    inviteeIds: r.inviteeIds || [],   // 编辑页回填人员勾选态用，漏了会全部未选
    joinedIds: r.joinedIds || [],
    joinedUsers: (r.joinedIds || []).map(id => userMap[id]).filter(Boolean),
    joinedCount: (r.joinedIds || []).length,
    status: r.status,
    createdAt: r.createdAt,
    mine: r.creatorId === myUserId,
    joined: (r.joinedIds || []).indexOf(myUserId) >= 0,
  }))
}

/** 从预约文档取本人 users._id：先查 users 表，未注册则回退用 openid 标识（比较用） */
async function getMyUserId(openid) {
  const res = await db.collection('users')
    .where({ _openid: openid })
    .field({ _id: true })
    .limit(1)
    .get()
  if (res.data.length > 0) return res.data[0]._id
  return '__openid__:' + openid // 未注册 users 的兜底标识（join/leave 仍可用，仅显示为未知玩家）
}

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext()
  const isAdmin = ADMIN_OPENIDS.includes(OPENID)
  const action = event.action

  if (!action || typeof action !== 'string') {
    return { success: false, message: '缺少 action' }
  }

  try {
    // ========== roster：人员名单 ==========
    if (action === 'roster') {
      const res = await db.collection('users')
        .field({ nickname: true, avatarUrl: true })
        .orderBy('createdAt', 'asc')
        .limit(ROSTER_LIMIT)
        .get()
      const list = res.data.map(u => ({
        id: u._id,
        nickname: u.nickname || '未知玩家',
        avatarUrl: u.avatarUrl || '',
      }))
      // 新建/编辑页的人员名单同样要能看到他人头像
      await convertCloudAvatars(list)
      return { success: true, data: { list } }
    }

    const myUserId = await getMyUserId(OPENID)

    // ========== create：新建预约 ==========
    if (action === 'create') {
      const { playDate, startTime, endTime, note, inviteeIds } = event
      if (!isValidDateStr(playDate)) {
        return { success: false, message: '日期格式不正确' }
      }
      if (playDate < bjToday()) {
        return { success: false, message: '不能预约过去的日期' }
      }
      if (startTime && !isValidTimeStr(startTime)) {
        return { success: false, message: '开始时间格式不正确' }
      }
      if (endTime && !isValidTimeStr(endTime)) {
        return { success: false, message: '结束时间格式不正确' }
      }
      if (startTime && endTime && endTime <= startTime) {
        return { success: false, message: '结束时间需晚于开始时间' }
      }
      if (note && (typeof note !== 'string' || note.length > NOTE_MAX_LEN)) {
        return { success: false, message: '备注不能超过 ' + NOTE_MAX_LEN + ' 字' }
      }
      if (!Array.isArray(inviteeIds)) {
        return { success: false, message: '预约人员参数不正确' }
      }
      // 只保留有效字符串，去重，上限防刷
      const cleaned = Array.from(new Set(inviteeIds.filter(id => typeof id === 'string' && id)))
        .slice(0, 50)
      // 发起人自动加入
      const joinedIds = Array.from(new Set([myUserId].concat(cleaned)))

      const now = Date.now()
      const addRes = await db.collection('reservations').add({
        data: {
          _openid: OPENID,
          creatorId: myUserId,
          playDate,
          startTime: startTime || '',
          endTime: endTime || '',
          note: (note || '').trim(),
          inviteeIds: cleaned,
          joinedIds,
          status: 'active',
          createdAt: now,
          updatedAt: now,
        },
      })
      return { success: true, data: { id: addRes._id } }
    }

    // ========== detail：单条预约详情（编辑预填用） ==========
    if (action === 'detail') {
      const { reservationId } = event
      if (!reservationId || typeof reservationId !== 'string') {
        return { success: false, message: '缺少 reservationId' }
      }
      const res = await db.collection('reservations')
        .where({ _id: reservationId })
        .limit(1)
        .get()
      if (res.data.length === 0) {
        return { success: false, message: '预约不存在' }
      }
      const row = res.data[0]
      const decorated = await decorateList([row], myUserId)
      // 编辑权限：发起人 / 任一已加入成员 / 管理员
      const canEdit = isAdmin ||
        row.creatorId === myUserId ||
        (row.joinedIds || []).indexOf(myUserId) >= 0
      return {
        success: true,
        data: {
          item: decorated[0],
          canEdit,
          status: row.status,
          // 编辑回填基准 = 全部参与人（inviteeIds ∪ joinedIds），
          // 这样从外部点进来的成员也会在编辑时显示为已勾选
          selectedIds: Array.from(new Set((row.inviteeIds || []).concat(row.joinedIds || []))),
        },
      }
    }

    // ========== update：编辑预约（仅发起人或管理员） ==========
    if (action === 'update') {
      const { reservationId, playDate, startTime, endTime, note, inviteeIds } = event
      if (!reservationId || typeof reservationId !== 'string') {
        return { success: false, message: '缺少 reservationId' }
      }
      // 参数守卫（与 create 完全一致）
      if (!isValidDateStr(playDate)) {
        return { success: false, message: '日期格式不正确' }
      }
      if (playDate < bjToday()) {
        return { success: false, message: '不能改成过去的日期' }
      }
      if (startTime && !isValidTimeStr(startTime)) {
        return { success: false, message: '开始时间格式不正确' }
      }
      if (endTime && !isValidTimeStr(endTime)) {
        return { success: false, message: '结束时间格式不正确' }
      }
      if (startTime && endTime && endTime <= startTime) {
        return { success: false, message: '结束时间需晚于开始时间' }
      }
      if (note && (typeof note !== 'string' || note.length > NOTE_MAX_LEN)) {
        return { success: false, message: '备注不能超过 ' + NOTE_MAX_LEN + ' 字' }
      }
      if (!Array.isArray(inviteeIds)) {
        return { success: false, message: '预约人员参数不正确' }
      }

      const res = await db.collection('reservations')
        .where({ _id: reservationId, status: 'active' })
        .field({ creatorId: true, joinedIds: true })
        .limit(1)
        .get()
      if (res.data.length === 0) {
        return { success: false, message: '预约不存在或已取消' }
      }
      const row = res.data[0]
      // 编辑权限：发起人 / 任一已加入成员 / 管理员
      const isMember = (row.joinedIds || []).indexOf(myUserId) >= 0
      if (!isAdmin && row.creatorId !== myUserId && !isMember) {
        return { success: false, message: '只有发起人或已加入的成员可以修改预约' }
      }

      const cleaned = Array.from(new Set(inviteeIds.filter(id => typeof id === 'string' && id)))
        .slice(0, 50)
      // joinedIds：只增量并入新勾选的人，不移除已有成员（移除靠本人退出，避免误踢）
      const mergedJoined = Array.from(new Set((row.joinedIds || []).concat(cleaned).concat([row.creatorId])))

      await db.collection('reservations').doc(reservationId).update({
        data: {
          playDate,
          startTime: startTime || '',
          endTime: endTime || '',
          note: (note || '').trim(),
          inviteeIds: cleaned,
          joinedIds: mergedJoined,
          updatedAt: Date.now(),
        },
      })
      return { success: true }
    }

    // ========== qrcode：生成带 scene 的小程序码（海报分享用） ==========
    if (action === 'qrcode') {
      const { reservationId } = event
      if (!reservationId || typeof reservationId !== 'string' || reservationId.length > 32) {
        return { success: false, message: '预约 ID 不合法（小程序码 scene 上限 32 字符）' }
      }
      const exist = await db.collection('reservations')
        .where({ _id: reservationId, status: 'active' })
        .field({ _id: true })
        .limit(1)
        .get()
      if (exist.data.length === 0) {
        return { success: false, message: '预约不存在或已取消' }
      }

      let buffer
      try {
        const qr = await cloud.openapi.wxacode.getUnlimited({
          scene: reservationId,
          page: 'pages/reservation/index',
          checkPath: false,   // 允许未发布的页面也生成
          width: 430,
        })
        buffer = qr.buffer
      } catch (e) {
        console.error('[reservation] wxacode failed:', e)
        return { success: false, message: '生成小程序码失败：' + (e.errMsg || e.message || '请在 config.json 声明 openapi 权限') }
      }
      if (!buffer) {
        return { success: false, message: '小程序码返回为空' }
      }

      // 存云存储（固定路径，重复生成直接覆盖），再换临时 https 链接给前端下载
      const upload = await cloud.uploadFile({
        cloudPath: 'reservation-qr/' + reservationId + '.png',
        fileContent: buffer,
      })
      let url = ''
      try {
        const temp = await cloud.getTempFileURL({ fileList: [upload.fileID] })
        if (temp.fileList && temp.fileList[0]) url = temp.fileList[0].tempFileURL || ''
      } catch (e) { /* 拿不到 url 时前端可用 fileID 兜底 */ }

      return { success: true, data: { fileID: upload.fileID, url } }
    }

    // ========== list：有效预约列表 ==========
    if (action === 'list') {
      const today = bjToday()
      const res = await db.collection('reservations')
        .where({
          status: 'active',
          playDate: _.gte(today),
        })
        .orderBy('playDate', 'asc')
        .orderBy('startTime', 'asc')
        .limit(100)
        .get()
      const list = await decorateList(res.data, myUserId)
      return { success: true, data: { list, today, myUserId } }
    }

    // ========== join：加入预约（幂等） ==========
    if (action === 'join') {
      const { reservationId } = event
      if (!reservationId || typeof reservationId !== 'string') {
        return { success: false, message: '缺少 reservationId' }
      }
      const res = await db.collection('reservations')
        .where({ _id: reservationId, status: 'active' })
        .field({ playDate: true })
        .limit(1)
        .get()
      if (res.data.length === 0) {
        return { success: false, message: '预约不存在或已取消' }
      }
      if (res.data[0].playDate < bjToday()) {
        return { success: false, message: '该预约已过期' }
      }
      await db.collection('reservations').doc(reservationId).update({
        data: {
          joinedIds: _.addToSet(myUserId),
          updatedAt: Date.now(),
        },
      })
      return { success: true }
    }

    // ========== leave：退出预约（发起人可退出，身份移交给最近加入的成员） ==========
    if (action === 'leave') {
      const { reservationId } = event
      if (!reservationId || typeof reservationId !== 'string') {
        return { success: false, message: '缺少 reservationId' }
      }
      const res = await db.collection('reservations')
        .where({ _id: reservationId, status: 'active' })
        .field({ creatorId: true, joinedIds: true })
        .limit(1)
        .get()
      if (res.data.length === 0) {
        return { success: false, message: '预约不存在或已取消' }
      }
      const row = res.data[0]
      const joinedIds = row.joinedIds || []
      if (joinedIds.indexOf(myUserId) < 0) {
        return { success: false, message: '你不在该预约中' }
      }
      // 剩余成员（保持原有加入顺序，末尾 = 最近加入）
      const remaining = joinedIds.filter(id => id !== myUserId)

      // ===== 发起人退出：移交给最近加入的成员；无人则整场取消 =====
      if (row.creatorId === myUserId) {
        if (remaining.length === 0) {
          await db.collection('reservations').doc(reservationId).update({
            data: { joinedIds: [], status: 'cancelled', updatedAt: Date.now() },
          })
          return { success: true, data: { cancelled: true } }
        }
        const newCreatorId = remaining[remaining.length - 1]
        const updateData = {
          creatorId: newCreatorId,
          joinedIds: remaining,
          updatedAt: Date.now(),
        }
        // 记录归属 openid 一并移交（保持文档归属一致）
        try {
          const uRes = await db.collection('users')
            .where({ _id: newCreatorId })
            .field({ _openid: true })
            .limit(1)
            .get()
          if (uRes.data.length > 0 && uRes.data[0]._openid) {
            updateData._openid = uRes.data[0]._openid
          }
        } catch (e) { /* 取不到就只移交 creatorId */ }
        await db.collection('reservations').doc(reservationId).update({ data: updateData })
        return { success: true, data: { transferred: true, newCreatorId } }
      }

      // ===== 普通成员退出 =====
      await db.collection('reservations').doc(reservationId).update({
        data: {
          joinedIds: _.pull(myUserId),
          updatedAt: Date.now(),
        },
      })
      return { success: true }
    }

    // ========== cancel：取消预约（软删） ==========
    if (action === 'cancel') {
      const { reservationId } = event
      if (!reservationId || typeof reservationId !== 'string') {
        return { success: false, message: '缺少 reservationId' }
      }
      const res = await db.collection('reservations')
        .where({ _id: reservationId, status: 'active' })
        .field({ creatorId: true })
        .limit(1)
        .get()
      if (res.data.length === 0) {
        return { success: false, message: '预约不存在或已取消' }
      }
      if (!isAdmin && res.data[0].creatorId !== myUserId) {
        return { success: false, message: '只有发起人可以取消预约' }
      }
      await db.collection('reservations').doc(reservationId).update({
        data: { status: 'cancelled', updatedAt: Date.now() },
      })
      return { success: true }
    }

    return { success: false, message: '未知 action: ' + action }
  } catch (err) {
    console.error('[reservation] error:', err)
    return { success: false, message: '服务异常：' + (err.errMsg || err.message || String(err)) }
  }
}
