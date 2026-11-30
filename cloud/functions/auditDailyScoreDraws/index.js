/**
 * auditDailyScoreDraws 云函数
 * 每日凌晨 2:00（北京时间）自动审查「前一日」的单日综点，按每满 100 分派发 1 次小游戏抽奖次数。
 *
 * 规则：
 *   前一日（北京时间 0:00 ~ 次日 0:00）单日综点 score
 *   → 派发 floor(score / 100) 次（101 → 1 次，200 → 2 次，99.6 → 0 次；负分日 0 次）
 *
 * 综点口径（与 getRanking / confirmHanchan 一致）：
 *   Σ hanchan_records.calculatedScores[].calculatedScore
 *   + rooms.bonusValues[uid] × rooms.rules.bonus（每个房间每人只计一次，含负数）
 *   仅 status ∈ {confirmed, locked}，排除 rooms.isTest === true
 *
 * 幂等：
 *   审核结果记录在 tile_draw_audit_log（按天一条），只派发「本次 points - 上次已派发 points」的差值，
 *   因此重复运行 / 迟到的半庄记录补回来时，都能安全增量派发，不会重复发放。
 *
 * 入参：
 *   action: 'run'（默认）| 'status'
 *   dryRun: true 只预览不写库
 *   days:  N  审查「以昨天结尾的最近 N 天」（默认 1，即只审昨天，最大 60）
 *   startDate / endDate: 'YYYY-MM-DD' 指定区间（手动补审用）
 *
 * 启用起始日（ENABLE_FROM）：
 *   早于该日期的审查一律跳过，不派发。用于「从某天开始启用、历史不回溯」的场景。
 *   即使手动补审历史区间也不会发奖，报告里会以 skipped 标注。
 *
 * 权限：定时触发（无 OPENID）或管理员 OPENID
 */

const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

const BJ = 8 * 3600 * 1000
const DAY = 86400000
const SCORE_STEP = 100
const REASON = '单日综点满100分'
const GRANTED_BY = 'auto:dailyScore'
const AUDIT_COLLECTION = 'tile_draw_audit_log'
const QUOTA_COLLECTION = 'tile_draw_quota'
// 管理员 openid 白名单：读云函数环境变量 ADMIN_OPENIDS（逗号分隔）
// 未配置时为空数组 —— 管理员功能全部关闭。开源版不写死任何 openid
const ADMIN_OPENIDS = (process.env.ADMIN_OPENIDS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)
const MAX_DAYS = 60
/** 启用起始日（北京时间）：早于该日期不派发，历史一律不回溯 */
const ENABLE_FROM = '2026-09-28'

/* ───────── 日期工具（北京时间） ───────── */

function bjNow() { return new Date(Date.now() + BJ) }

function fmtDay(y, m, d) {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

/** 'YYYY-MM-DD' → { y, m, d } */
function parseDayStr(s) {
  const m = String(s || '').trim().match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/)
  if (!m) return null
  const y = +m[1], mo = +m[2], d = +m[3]
  if (y < 2000 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return null
  return { y, m: mo, d }
}

function dayStartTs({ y, m, d }) { return Date.UTC(y, m - 1, d) - BJ }

/** 北京时间今天（0 点所属日） */
function todayBJ() {
  const n = bjNow()
  return { y: n.getUTCFullYear(), m: n.getUTCMonth() + 1, d: n.getUTCDate() }
}

function shiftDay({ y, m, d }, delta) {
  const t = new Date(Date.UTC(y, m - 1, d) + delta * DAY)
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() }
}

/** ts → 'YYYY-MM-DD'（北京时间） */
function tsToDayStr(ts) {
  const t = new Date(ts + BJ)
  return fmtDay(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate())
}

/** 解析要审查的日期列表 */
function resolveDays(event) {
  const { startDate, endDate } = event
  let n = parseInt(event.days, 10)
  if (!n || n < 1) n = 1
  if (n > MAX_DAYS) n = MAX_DAYS

  const s = parseDayStr(startDate)
  if (s) {
    const e = parseDayStr(endDate) || s
    const list = []
    let cur = s
    // 保险：最多 MAX_DAYS 天
    for (let i = 0; i < MAX_DAYS; i++) {
      list.push(cur)
      if (fmtDay(cur.y, cur.m, cur.d) === fmtDay(e.y, e.m, e.d)) break
      cur = shiftDay(cur, 1)
    }
    return list
  }

  const yesterday = shiftDay(todayBJ(), -1)
  const list = []
  for (let i = n - 1; i >= 0; i--) list.push(shiftDay(yesterday, -i))
  return list
}

/* ───────── 单日综点计算 ───────── */

async function fetchAll(query, pageSize) {
  const out = []
  let offset = 0
  while (true) {
    const res = await query.skip(offset).limit(pageSize).get()
    if (!res.data || res.data.length === 0) break
    out.push(...res.data)
    if (res.data.length < pageSize) break
    offset += pageSize
    if (offset > 20000) break
  }
  return out
}

/**
 * 计算某日每人综点
 * @returns { perUser: { uid: {score, games} }, roomDebug: [...] }
 */
async function computeDayScore(day) {
  const start = dayStartTs(day)
  const end = start + DAY - 1

  // ① 测试房间
  const testRooms = await db.collection('rooms').where({ isTest: true }).field({ _id: true }).limit(100).get()
  const testIds = new Set(testRooms.data.map(r => String(r._id)))

  // ② 该日半庄
  const hanchans = (await fetchAll(
    db.collection('hanchan_records')
      .where({ status: _.in(['confirmed', 'locked']), confirmedAt: _.gte(start).and(_.lte(end)) })
      .orderBy('confirmedAt', 'asc')
      .field({ _id: true, roomId: true, confirmedAt: true, calculatedScores: true }),
    500
  )).filter(h => !testIds.has(String(h.roomId || '')))

  const perUser = {}
  if (hanchans.length === 0) return { perUser, hanchans: 0, bonusDays: {} }

  // 先累计半庄合成点（不含 bonus）
  const roomParticipants = {} // roomId -> Set(uid)
  for (const h of hanchans) {
    const rid = String(h.roomId || '')
    roomParticipants[rid] = roomParticipants[rid] || new Set()
    for (const cs of (h.calculatedScores || [])) {
      if (!cs.userId) continue
      const uid = String(cs.userId)
      const acc = perUser[uid] = perUser[uid] || { score: 0, games: 0 }
      acc.score += (cs.calculatedScore || 0)
      acc.games += 1
      roomParticipants[rid].add(uid)
    }
  }

  // ③ 房间信息
  const roomIds = Object.keys(roomParticipants)
  const roomMap = {}
  for (let i = 0; i < roomIds.length; i += 20) {
    const rr = await db.collection('rooms')
      .where({ _id: _.in(roomIds.slice(i, i + 20)) })
      .field({ _id: true, bonusValues: true, rules: true })
      .limit(20)
      .get()
    for (const room of rr.data) roomMap[String(room._id)] = room
  }

  // ④ 每个房间的「归属日」= 该房间全部半庄中最多的一天（跨天房间 bonus 只算一次）
  const allRoomHanchans = (await fetchAll(
    db.collection('hanchan_records')
      .where({ roomId: _.in(roomIds), status: _.in(['confirmed', 'locked']) })
      .field({ _id: true, roomId: true, confirmedAt: true }),
    500
  ))

  const roomDayCount = {}
  for (const h of allRoomHanchans) {
    const rid = String(h.roomId || '')
    const d = tsToDayStr(h.confirmedAt)
    roomDayCount[rid] = roomDayCount[rid] || {}
    roomDayCount[rid][d] = (roomDayCount[rid][d] || 0) + 1
  }

  const bonusDays = {}
  const dayStr = fmtDay(day.y, day.m, day.d)
  for (const rid of roomIds) {
    const dc = roomDayCount[rid] || {}
    let mainDay = null
    for (const d of Object.keys(dc)) {
      if (mainDay === null || dc[d] > dc[mainDay]) mainDay = d
    }
    bonusDays[rid] = mainDay
    if (mainDay !== dayStr) continue // bonus 不属于当天

    const room = roomMap[rid]
    if (!room) continue
    const rate = (room.rules && room.rules.bonus) || 0
    const bonusValues = room.bonusValues || {}
    for (const uid of Object.keys(bonusValues)) {
      // 与 getRanking 对齐：只给该房间参与者加 bonus
      if (!roomParticipants[rid] || !roomParticipants[rid].has(uid)) continue
      if (!perUser[uid]) continue
      perUser[uid].score += (bonusValues[uid] || 0) * rate
    }
  }

  return { perUser, hanchans: hanchans.length, bonusDays }
}

/* ───────── 派发 ───────── */

async function grantDraws(userId, amount, entry) {
  const quotaRes = await db.collection(QUOTA_COLLECTION).where({ userId }).limit(1).get()
  if (quotaRes.data.length > 0) {
    await db.collection(QUOTA_COLLECTION).doc(quotaRes.data[0]._id).update({
      data: {
        remaining: _.inc(amount),
        totalGranted: _.inc(amount),
        grantHistory: _.push(entry),
        updatedAt: db.serverDate(),
      },
    })
  } else {
    await db.collection(QUOTA_COLLECTION).add({
      data: {
        userId,
        remaining: amount,
        totalGranted: amount,
        grantHistory: [entry],
        createdAt: db.serverDate(),
        updatedAt: db.serverDate(),
      },
    })
  }
}

async function nicknameMap(uids) {
  const map = {}
  const list = [...new Set(uids)]
  for (let i = 0; i < list.length; i += 20) {
    const res = await db.collection('users')
      .where({ _id: _.in(list.slice(i, i + 20)) })
      .field({ _id: true, nickname: true })
      .limit(20)
      .get()
    res.data.forEach(u => { map[u._id] = u.nickname || '未知玩家' })
  }
  return map
}

/* ───────── 主流程 ───────── */

async function run(event) {
  const dryRun = event.dryRun === true
  const days = resolveDays(event)

  try { await db.createCollection(AUDIT_COLLECTION) } catch (e) { /* 已存在 */ }
  try { await db.createCollection(QUOTA_COLLECTION) } catch (e) { /* 已存在 */ }

  const report = []

  for (const day of days) {
    const dayStr = fmtDay(day.y, day.m, day.d)

    // 启用起始日硬闸：早于该日期一律不派发（历史不回溯）
    if (dayStr < ENABLE_FROM) {
      report.push({
        day: dayStr,
        hanchans: 0,
        granted: 0,
        dryRun,
        skipped: true,
        reason: `早于启用起始日 ${ENABLE_FROM}，未派发`,
        rows: [],
      })
      continue
    }

    const { perUser, hanchans } = await computeDayScore(day)

    // 已审核记录（幂等基线）
    const logRes = await db.collection(AUDIT_COLLECTION).where({ day: dayStr }).limit(1).get()
    const prev = (logRes.data[0] && logRes.data[0].perUser) || {}

    const nameMap = await nicknameMap(Object.keys(perUser))

    const rows = []
    let dayGranted = 0
    for (const uid of Object.keys(perUser)) {
      const score = Math.round(perUser[uid].score * 10) / 10
      const points = score >= SCORE_STEP ? Math.floor(score / SCORE_STEP) : 0
      const prevPoints = (prev[uid] && prev[uid].points) || 0
      const delta = points - prevPoints
      const row = {
        userId: uid,
        nickname: nameMap[uid] || uid,
        score,
        games: perUser[uid].games,
        points,
        prevPoints,
        granted: delta > 0 ? delta : 0,
      }
      rows.push(row)

      if (delta > 0 && !dryRun) {
        const entry = {
          grantedAt: Date.now(),
          amount: delta,
          reason: REASON,
          grantedBy: GRANTED_BY,
          day: dayStr,
          dailyScore: score,
          points,
        }
        await grantDraws(uid, delta, entry)
        dayGranted += delta
      }
    }

    // 写审核日志（含 0 分用户，便于下次比对差值）
    const perUserLog = {}
    for (const r of rows) perUserLog[r.userId] = { score: r.score, points: r.points }

    if (!dryRun) {
      if (logRes.data.length > 0) {
        await db.collection(AUDIT_COLLECTION).doc(logRes.data[0]._id).update({
          data: { perUser: perUserLog, hanchans, updatedAt: db.serverDate() },
        })
      } else {
        await db.collection(AUDIT_COLLECTION).add({
          data: { day: dayStr, perUser: perUserLog, hanchans, createdAt: db.serverDate(), updatedAt: db.serverDate() },
        })
      }
    }

    report.push({
      day: dayStr,
      hanchans,
      granted: dayGranted,
      dryRun,
      rows: rows
        .filter(r => r.points > 0 || r.granted > 0)
        .sort((a, b) => b.score - a.score),
    })
  }

  return { success: true, data: { dryRun, enableFrom: ENABLE_FROM, days: days.length, report } }
}

async function status(event) {
  let limit = parseInt(event.limit, 10)
  if (!limit || limit < 1) limit = 14
  try { await db.createCollection(AUDIT_COLLECTION) } catch (e) { /* 已存在 */ }
  const res = await db.collection(AUDIT_COLLECTION)
    .orderBy('day', 'desc')
    .limit(Math.min(limit, 60))
    .get()
  return { success: true, data: { list: res.data } }
}

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext()
  const isTimer = !OPENID // 定时触发无 OPENID
  if (!isTimer && !ADMIN_OPENIDS.includes(OPENID)) {
    return { success: false, message: '无权限' }
  }

  const action = event && event.action
  try {
    if (action === 'status') return await status(event)
    return await run(event || {})
  } catch (err) {
    console.error('[auditDailyScoreDraws] error:', err)
    return { success: false, message: err.message || '审查失败' }
  }
}
