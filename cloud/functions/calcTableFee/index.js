/**
 * calcTableFee 云函数
 * 台费计算：按时间区间列出房间 / 把总台费分摊到个人
 *
 * action: 'listRooms' | 'calc'
 * 权限：任意已登录用户
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

const { calcTableFee, MAX_ROOMS } = require('./calc')

const CN_OFFSET = 8 * 3600 * 1000
const MAX_FEE = 999999
const USER_BATCH = 100

function pad2(n) {
  return n < 10 ? '0' + n : '' + n
}

/** 北京时间格式化（服务器为 UTC，需 +8h 后用 UTC 方法读取） */
function fmtBeijing(ts, withTime) {
  if (!ts || typeof ts !== 'number') return ''
  const d = new Date(ts + CN_OFFSET)
  const date = d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate())
  if (!withTime) return date
  return date + ' ' + pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes())
}

function fmtDuration(ms) {
  if (!ms || ms <= 0) return '—'
  const minutes = Math.round(ms / 60000)
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return h > 0 ? h + '小时' + m + '分' : m + '分钟'
}

/**
 * 分页取全量（云函数单次 get 上限 1000 条）
 * 30 个房间一天的半庄记录可能突破单次上限，必须分页否则静默截断 → 半庄数少算 → 金额算错
 * @param {Function} makeQuery 返回全新 query 的工厂（同一对象上重复 skip/limit 会叠加）
 * @param {number} maxDocs 安全上界，超过则中止并告警
 */
async function fetchAll(makeQuery, maxDocs) {
  const PAGE = 1000
  const LIMIT = maxDocs || 20000
  const out = []
  let skip = 0
  for (;;) {
    const res = await makeQuery().orderBy('_id', 'asc').skip(skip).limit(PAGE).get()
    out.push.apply(out, res.data)
    if (res.data.length < PAGE) break
    skip += PAGE
    if (skip >= LIMIT) {
      console.warn('[calcTableFee] fetchAll 达到上界 ' + LIMIT + '，结果可能被截断')
      break
    }
  }
  return out
}

/** 批量取用户昵称/头像 */
async function fetchUsers(ids) {
  const map = {}
  for (let i = 0; i < ids.length; i += USER_BATCH) {
    const batch = ids.slice(i, i + USER_BATCH)
    const res = await db.collection('users')
      .where({ _id: _.in(batch) })
      .field({ _id: true, nickname: true, avatarUrl: true, avatarFrameId: true })
      .limit(USER_BATCH)
      .get()
    res.data.forEach(function (u) { map[u._id] = u })
  }
  return map
}

function decorate(u) {
  const user = u || {}
  return {
    nickname: user.nickname || '未知玩家',
    avatarUrl: user.avatarUrl || '',
    avatarFrameId: user.avatarFrameId || '',
  }
}

/** 按时间区间列出可结算的房间 */
async function handleListRooms(event) {
  const startTime = Number(event.startTime)
  const endTime = Number(event.endTime)

  if (!Number.isFinite(startTime) || !Number.isFinite(endTime)) {
    return { success: false, message: '时间区间无效' }
  }
  if (startTime > endTime) {
    return { success: false, message: '开始时间不能晚于结束时间' }
  }

  const roomRows = await fetchAll(function () {
    return db.collection('rooms')
      .where({
        isTest: _.neq(true),
        createdAt: _.gte(startTime).and(_.lte(endTime)),
      })
      .field({ _id: true, code: true, createdAt: true })
  })

  if (roomRows.length === 0) {
    return { success: true, data: { rooms: [] } }
  }

  const roomIds = roomRows.map(function (r) { return r._id })

  const hcRows = await fetchAll(function () {
    return db.collection('hanchan_records')
      .where({
        roomId: _.in(roomIds),
        status: _.in(['confirmed', 'locked']),
      })
      .field({ roomId: true, inputs: true })
  })

  const map = {}
  roomRows.forEach(function (r) {
    map[r._id] = {
      roomId: r._id,
      code: r.code,
      createdAt: r.createdAt || 0,
      hanchanCount: 0,
      participantIds: [],
    }
  })

  const userSet = new Set()
  hcRows.forEach(function (h) {
    const item = map[h.roomId]
    if (!item) return
    const ids = (h.inputs || [])
      .map(function (i) { return i && i.userId })
      .filter(Boolean)
    if (ids.length === 0) return
    item.hanchanCount += 1
    ids.forEach(function (uid) {
      userSet.add(uid)
      if (item.participantIds.indexOf(uid) < 0) item.participantIds.push(uid)
    })
  })

  const validRooms = Object.keys(map)
    .map(function (k) { return map[k] })
    .filter(function (r) { return r.hanchanCount > 0 })
    .sort(function (a, b) { return a.createdAt - b.createdAt })

  const userMap = await fetchUsers(Array.from(userSet))

  const rooms = validRooms.map(function (r) {
    return {
      roomId: r.roomId,
      code: r.code,
      createdAt: r.createdAt,
      createdAtStr: fmtBeijing(r.createdAt, true),
      hanchanCount: r.hanchanCount,
      members: r.participantIds.map(function (uid) {
        return Object.assign({ userId: uid }, decorate(userMap[uid]))
      }),
    }
  })

  return { success: true, data: { rooms: rooms } }
}

/** 分摊计算 */
async function handleCalc(event) {
  const roomIds = Array.isArray(event.roomIds) ? event.roomIds.filter(Boolean) : []
  const totalFee = Number(event.totalFee)
  const mode = event.mode === 'time' ? 'time' : 'hanchan'

  if (roomIds.length === 0) {
    return { success: false, message: '请至少选择一个房间' }
  }
  if (roomIds.length > MAX_ROOMS) {
    return { success: false, message: '一次最多选择 ' + MAX_ROOMS + ' 个房间' }
  }
  if (!Number.isFinite(totalFee) || totalFee <= 0) {
    return { success: false, message: '总台费必须大于 0' }
  }
  if (totalFee > MAX_FEE) {
    return { success: false, message: '总台费超出可计算范围' }
  }

  const uniqIds = Array.from(new Set(roomIds))

  const roomRows = await fetchAll(function () {
    return db.collection('rooms')
      .where({ _id: _.in(uniqIds) })
      .field({ _id: true, code: true, createdAt: true })
  }, MAX_ROOMS)

  if (roomRows.length === 0) {
    return { success: false, message: '房间不存在' }
  }

  const hcRows = await fetchAll(function () {
    return db.collection('hanchan_records')
      .where({
        roomId: _.in(uniqIds),
        status: _.in(['confirmed', 'locked']),
      })
      .field({ roomId: true, inputs: true, confirmedAt: true, updatedAt: true })
  })

  const byId = {}
  roomRows.forEach(function (r) {
    byId[r._id] = { roomId: r._id, code: r.code, createdAt: r.createdAt || 0, hanchans: [] }
  })

  hcRows.forEach(function (h) {
    const target = byId[h.roomId]
    if (!target) return
    const participantIds = (h.inputs || [])
      .map(function (i) { return i && i.userId })
      .filter(Boolean)
    if (participantIds.length === 0) return
    target.hanchans.push({
      at: h.confirmedAt || h.updatedAt || 0,
      participantIds: participantIds,
    })
  })

  const roomsForCalc = Object.keys(byId).map(function (k) { return byId[k] })

  let result
  try {
    result = calcTableFee({ totalFee: totalFee, mode: mode, rooms: roomsForCalc })
  } catch (err) {
    return { success: false, message: err && err.message ? err.message : '计算失败' }
  }

  const userMap = await fetchUsers(result.members.map(function (m) { return m.userId }))

  result.members = result.members.map(function (m) {
    return Object.assign({}, m, decorate(userMap[m.userId]))
  })

  result.rooms = result.rooms.map(function (r) {
    return Object.assign({}, r, { durationStr: fmtDuration(r.durationMs) })
  })

  result.modeLabel = result.mode === 'time' ? '按时间分摊' : '按半庄分摊'

  return { success: true, data: result }
}

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext()
  if (!OPENID) {
    return { success: false, message: '无法获取用户信息' }
  }

  const action = event.action || 'listRooms'

  try {
    if (action === 'listRooms') return await handleListRooms(event)
    if (action === 'calc') return await handleCalc(event)
    return { success: false, message: '未知操作：' + action }
  } catch (err) {
    console.error('[calcTableFee] error:', action, err)
    return { success: false, message: '计算失败，请稍后再试' }
  }
}
