/**
 * rc立直计分 · Open API 服务
 *
 * 部署方式：云开发控制台 → 云函数 → openApi → 配置「HTTP 访问服务」
 * 完整步骤见 docs/OPEN-API.md
 *
 * 四条设计原则：
 *   1. 纯只读。不提供任何写接口，录分/确认半庄仍只走小程序。
 *   2. 对外主键用 pid（users._id 加盐 SHA1 前 10 位），绝不输出 openid / userId / avatarUrl。
 *   3. 综点口径与小程序 getRanking、QQ 机器人 query.js 完全一致：
 *      Σ calculatedScores[].calculatedScore + 每个房间每人一次 bonusValues[uid] × rules.bonus
 *      仅 status ∈ {confirmed, locked}，排除 isTest 与 excludeFromRanking 房间。
 *   4. 数据量小（千级半庄），聚合结果缓存在云函数实例内存里 10 分钟，
 *      避开云函数冷启动超时（getRanking 冷启动实测 10.2s，远超默认 3s）。
 *
 * ⚠️ 部署后务必把本函数超时时间调到 20 秒，否则冷启动首次聚合会被 3 秒默认值掐断。
 */

const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

const crypto = require('crypto')
const db = cloud.database()
const _ = db.command

/* ==================== 常量 ==================== */

const BJ = 8 * 3600 * 1000
const PAGE = 1000
const MAX_PAGES = 8

const CACHE_TTL = 10 * 60 * 1000   // 全量聚合缓存
const KEY_TTL = 60 * 1000          // API Key 列表缓存
const USER_TTL = 5 * 60 * 1000     // 用户昵称缓存

/** pid 盐值。⚠️ 一旦上线不要再改，改动会导致所有对外 pid 全部变化 */
const PID_SALT = 'rc-mahjong-openapi-2026'

const RANK_STATUSES = ['confirmed', 'locked']

/* ==================== 基础工具 ==================== */

function pad2(n) { return n < 10 ? '0' + n : String(n) }

/** 对外稳定主键：不可逆、稳定、查不到原始 userId */
function pidOf(userId) {
  return crypto.createHash('sha1').update(PID_SALT + ':' + String(userId)).digest('hex').slice(0, 10)
}

function sha256(s) {
  return crypto.createHash('sha256').update(String(s)).digest('hex')
}

function bjToday() {
  const d = new Date(Date.now() + BJ)
  return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate())
}

/** 北京时间日期字符串 → 当日毫秒区间 */
function dayRangeOf(str) {
  const m = String(str || '').match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/)
  if (!m) return null
  const y = +m[1], mo = +m[2], d = +m[3]
  if (y < 2020 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return null
  const chk = new Date(Date.UTC(y, mo - 1, d))
  if (chk.getUTCMonth() !== mo - 1 || chk.getUTCDate() !== d) return null
  const start = Date.UTC(y, mo - 1, d) - BJ
  return { start, end: start + 86400000 - 1 }
}

/** 北京时间月份字符串 → 区间（当月截到此刻，避免把未来算进来） */
function monthRangeOf(str) {
  const m = String(str || '').match(/^(\d{4})-(\d{1,2})$/)
  if (!m) return null
  const y = +m[1], mo = +m[2]
  if (y < 2020 || y > 2100 || mo < 1 || mo > 12) return null
  const start = Date.UTC(y, mo - 1, 1) - BJ
  const lastDay = new Date(Date.UTC(y, mo, 0)).getUTCDate()
  const endFull = Date.UTC(y, mo - 1, lastDay) - BJ + 86400000 - 1
  const now = new Date(Date.now() + BJ)
  const isCurrent = now.getUTCFullYear() === y && now.getUTCMonth() + 1 === mo
  return { start, end: isCurrent ? Math.min(Date.now(), endFull) : endFull, isCurrent }
}

function dayOf(ts) {
  if (!ts) return ''
  const d = new Date(Number(ts) + BJ)
  return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate())
}

function timeOf(ts) {
  if (!ts) return ''
  const d = new Date(Number(ts) + BJ)
  return pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes())
}

function round1(v) { return Math.round((Number(v) || 0) * 10) / 10 }
function round2(v) { return Math.round((Number(v) || 0) * 100) / 100 }

function parseQueryString(qs) {
  const out = {}
  String(qs || '').split('&').forEach(function (kv) {
    if (!kv) return
    const i = kv.indexOf('=')
    const k = decodeURIComponent(i < 0 ? kv : kv.slice(0, i))
    const v = i < 0 ? '' : decodeURIComponent(kv.slice(i + 1).replace(/\+/g, ' '))
    if (k) out[k] = v
  })
  return out
}

function lowerKeys(obj) {
  const out = {}
  Object.keys(obj || {}).forEach(function (k) { out[String(k).toLowerCase()] = obj[k] })
  return out
}

/* ==================== 响应 ==================== */

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'content-type, x-api-key',
  'access-control-allow-methods': 'GET, OPTIONS',
  'access-control-max-age': '86400',
}

function json(statusCode, body, extraHeaders) {
  const headers = Object.assign({
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-openapi-version': 'v1',
  }, CORS, extraHeaders || {})
  return { statusCode, headers, body: JSON.stringify(body), isBase64Encoded: false }
}

function fail(code, message) {
  return { __error: { code, message } }
}

/* ==================== 请求解析 ==================== */

/**
 * 同时兼容两种调用形态：
 *   A. HTTP 访问服务（集成响应）：event.httpMethod / event.path / event.headers
 *   B. 云函数直接调用（便于控制台调试）：{ path, query, apiKey }
 * 另外兼容触发路径配了前缀的情况（/api/v1/xxx → /v1/xxx）。
 */
function parseRequest(event) {
  const e = event || {}
  const isHttp = !!(e.httpMethod || e.headers || e.requestContext)

  let path = String(e.path || e.pathParameters || e.rawPath || '')
  const m = path.match(/\/v1\/.*$/)
  if (m) path = m[0]
  if (!path) path = '/'
  if (path.length > 1 && path.charAt(path.length - 1) === '/') path = path.slice(0, -1)

  let query = e.queryStringParameters || null
  if (!query) {
    if (e.query && typeof e.query === 'object') query = e.query
    else if (typeof e.queryString === 'string') query = parseQueryString(e.queryString)
  }
  query = query || {}

  let headers = lowerKeys(e.headers)
  if (!headers['x-api-key'] && e.apiKey) headers['x-api-key'] = e.apiKey
  if (isHttp && e.body && typeof e.body === 'string' && !headers['x-api-key']) {
    try {
      const b = JSON.parse(e.body)
      if (b && b.apiKey) headers['x-api-key'] = b.apiKey
    } catch (err) { /* body 不是 JSON，忽略 */ }
  }

  return {
    isHttp: isHttp,
    method: String(e.httpMethod || e.method || 'GET').toUpperCase(),
    path: path,
    query: query,
    headers: headers,
  }
}

/* ==================== 鉴权 ==================== */

let _keyCache = null
let _keyCacheAt = 0

async function loadKeys() {
  if (_keyCache && Date.now() - _keyCacheAt < KEY_TTL) return _keyCache

  let res
  try {
    res = await db.collection('api_keys').where({ status: 'active' }).limit(200).get()
  } catch (e) {
    // 集合不存在（首次部署未初始化）与真实故障区分开
    const msg = String(e && e.message || '')
    if (/not exist|不存在|DATABASE_COLLECTION_NOT_EXIST/i.test(msg)) return null
    throw e
  }

  const map = {}
  ;(res.data || []).forEach(function (k) {
    if (k.keyHash) map[String(k.keyHash).toLowerCase()] = k
  })
  _keyCache = map
  _keyCacheAt = Date.now()
  return map
}

/** 进程内日计数。软限制：多实例下不精确，够用于小圈子配额 */
const usageMap = {}

function bumpUsage(hash, day) {
  const k = hash + '|' + day
  const v = (usageMap[k] || 0) + 1
  usageMap[k] = v
  if (Object.keys(usageMap).length > 500) {
    Object.keys(usageMap).forEach(function (kk) { if (kk.indexOf(day) < 0) delete usageMap[kk] })
  }
  return v
}

async function authenticate(req) {
  const raw = req.headers['x-api-key'] || req.query.key || ''
  if (!raw) {
    return { ok: false, code: 401, message: '缺少 API Key。请在请求头带上 X-API-Key。' }
  }

  const keys = await loadKeys()
  if (keys === null) {
    return { ok: false, code: 503, message: '服务尚未初始化：api_keys 集合不存在，请先执行 api-key.js 签发密钥。' }
  }

  const hash = sha256(raw)
  const rec = keys[hash]
  if (!rec) {
    return { ok: false, code: 403, message: 'API Key 无效或已被吊销。' }
  }
  if (rec.expiresAt && Date.now() > Number(rec.expiresAt)) {
    return { ok: false, code: 403, message: 'API Key 已过期。' }
  }

  const day = bjToday()
  const used = bumpUsage(hash, day)
  const limit = Number(rec.dailyLimit) || 0
  if (limit > 0 && used > limit) {
    return {
      ok: false, code: 429,
      message: '今日调用次数已用尽（上限 ' + limit + ' 次/日）。',
      headers: { 'x-ratelimit-limit': String(limit), 'x-ratelimit-remaining': '0' },
    }
  }

  return {
    ok: true,
    key: rec,
    client: rec.name || 'unnamed',
    headers: limit > 0
      ? { 'x-ratelimit-limit': String(limit), 'x-ratelimit-remaining': String(Math.max(0, limit - used)) }
      : { 'x-ratelimit-limit': 'unlimited', 'x-ratelimit-remaining': 'unlimited' },
  }
}

/* ==================== 数据层 ==================== */

let _exclCache = null
let _exclAt = 0

/** 不参与综点统计的房间：测试房 + 本局不计入综点房 */
async function excludedRoomIds() {
  if (_exclCache && Date.now() - _exclAt < CACHE_TTL) return _exclCache
  const out = []
  try {
    const r1 = await db.collection('rooms').where({ isTest: true }).field({ _id: true }).limit(1000).get()
    ;(r1.data || []).forEach(function (r) { out.push(String(r._id)) })
  } catch (e) { /* 无 isTest 房间 */ }
  try {
    const r2 = await db.collection('rooms').where({ excludeFromRanking: true }).field({ _id: true }).limit(1000).get()
    ;(r2.data || []).forEach(function (r) { out.push(String(r._id)) })
  } catch (e) { /* 无该房间 */ }
  _exclCache = out
  _exclAt = Date.now()
  return out
}

async function fetchHanchans(range) {
  const excl = await excludedRoomIds()
  const where = { status: _.in(RANK_STATUSES) }
  if (excl.length) where.roomId = _.nin(excl)
  if (range) where.confirmedAt = _.gte(range.start).and(_.lte(range.end))

  const out = []
  let skip = 0
  for (let i = 0; i < MAX_PAGES; i++) {
    const res = await db.collection('hanchan_records')
      .where(where)
      .field({ roomId: true, calculatedScores: true, confirmedAt: true, status: true })
      .orderBy('confirmedAt', 'asc')
      .skip(skip)
      .limit(PAGE)
      .get()
    const rows = res.data || []
    for (let j = 0; j < rows.length; j++) out.push(rows[j])
    if (rows.length < PAGE) break
    skip += PAGE
  }
  return out
}

async function fetchByIds(coll, ids, field) {
  const map = {}
  if (!ids || !ids.length) return map
  const CHUNK = 50
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK)
    const res = await db.collection(coll).where({ _id: _.in(chunk) }).field(field).limit(100).get()
    ;(res.data || []).forEach(function (d) { map[String(d._id)] = d })
  }
  return map
}

async function fetchRoomMap(hanchans) {
  const seen = {}
  const ids = []
  for (let i = 0; i < hanchans.length; i++) {
    const rid = String(hanchans[i].roomId || '')
    if (rid && !seen[rid]) { seen[rid] = 1; ids.push(rid) }
  }
  return fetchByIds('rooms', ids, { _id: true, bonusValues: true, rules: true, code: true })
}

let _userCache = null
let _userAt = 0

/** 全量用户索引：pid ↔ userId 双向，昵称。86 人量级，整表缓存 5 分钟 */
async function userIndex() {
  if (_userCache && Date.now() - _userAt < USER_TTL) return _userCache
  const res = await db.collection('users')
    .field({ _id: true, nickname: true, createdAt: true })
    .limit(1000)
    .get()
  const byPid = {}
  const byUid = {}
  ;(res.data || []).forEach(function (u) {
    const uid = String(u._id)
    const pid = pidOf(uid)
    const rec = { pid: pid, userId: uid, nickname: u.nickname || '未知玩家' }
    byPid[pid] = rec
    byUid[uid] = rec
  })
  _userCache = { byPid: byPid, byUid: byUid }
  _userAt = Date.now()
  return _userCache
}

/* ==================== 聚合（口径核心） ==================== */

/**
 * 与 getRanking / query.js 完全一致的聚合。
 * bonus 的语义：同一个房间里，每个玩家只加一次 bonusValues[uid] × rules.bonus，
 * 且只在该房间至少有一条计入统计的半庄时才加。
 */
function aggregate(hanchans, roomMap) {
  const players = {}
  const bonusDone = {}
  const pigDone = {}

  function ensure(uid) {
    let p = players[uid]
    if (!p) {
      p = {
        userId: uid,
        score: 0,
        hanchanCount: 0,
        rankCounts: [0, 0, 0, 0],
        totalFinalPoint: 0,
        bestFinalPoint: null,
        worstFinalPoint: null,
        yakumanCount: 0,
        pigBonus: 0,
        firstAt: 0,
        lastAt: 0,
      }
      players[uid] = p
    }
    return p
  }

  for (let i = 0; i < hanchans.length; i++) {
    const h = hanchans[i]
    const rid = String(h.roomId || '')
    const room = roomMap[rid]
    const rate = (room && room.rules && room.rules.bonus) || 0
    const bv = (room && room.bonusValues) || {}
    const ts = Number(h.confirmedAt) || 0

    // 猪王：房间内所有非零 bonus 原始值（含负数），每房间只统计一次
    if (rid && !pigDone[rid]) {
      const uids = Object.keys(bv)
      for (let j = 0; j < uids.length; j++) {
        const raw = Number(bv[uids[j]]) || 0
        if (raw !== 0) ensure(String(uids[j])).pigBonus += raw
      }
      pigDone[rid] = true
    }

    const list = h.calculatedScores || []
    for (let j = 0; j < list.length; j++) {
      const cs = list[j]
      if (!cs || !cs.userId) continue
      const uid = String(cs.userId)
      const p = ensure(uid)

      p.score += Number(cs.calculatedScore) || 0
      p.hanchanCount += 1

      const rk = Number(cs.rank)
      if (rk >= 1 && rk <= 4) p.rankCounts[rk - 1] += 1

      const fp = Number(cs.finalPoint)
      if (!isNaN(fp)) {
        p.totalFinalPoint += fp
        if (p.bestFinalPoint === null || fp > p.bestFinalPoint) p.bestFinalPoint = fp
        if (p.worstFinalPoint === null || fp < p.worstFinalPoint) p.worstFinalPoint = fp
      }

      if (cs.limitTag === 'yakuman') p.yakumanCount += 1

      const bk = uid + '|' + rid
      if (!bonusDone[bk] && bv[uid] !== undefined) {
        p.score += (Number(bv[uid]) || 0) * rate
        bonusDone[bk] = true
      }

      if (ts) {
        if (!p.firstAt || ts < p.firstAt) p.firstAt = ts
        if (ts > p.lastAt) p.lastAt = ts
      }
    }
  }
  return players
}

/** 内部统计 → 对外脱敏结构（不含 userId / openid / 头像） */
function toPublicPlayer(pid, nickname, p) {
  const n = p.hanchanCount || 0
  const rc = p.rankCounts || [0, 0, 0, 0]
  const sumRank = rc[0] * 1 + rc[1] * 2 + rc[2] * 3 + rc[3] * 4
  return {
    pid: pid,
    nickname: nickname,
    totalScore: round1(p.score),
    hanchanCount: n,
    yakumanCount: p.yakumanCount || 0,
    pigBonus: Math.round(p.pigBonus || 0),
    rankDistribution: { first: rc[0], second: rc[1], third: rc[2], fourth: rc[3] },
    avgRank: n ? round2(sumRank / n) : null,
    firstRate: n ? round2(rc[0] / n) : null,
    avgFinalPoint: n ? Math.round(p.totalFinalPoint / n) : null,
    lastPlaceRate: n ? round2(rc[3] / n) : null,
    bestFinalPoint: p.bestFinalPoint,
    worstFinalPoint: p.worstFinalPoint,
    firstPlayedAt: p.firstAt || null,
    lastPlayedAt: p.lastAt || null,
  }
}

function sortAndRank(list) {
  list.sort(function (a, b) {
    if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore
    if (b.hanchanCount !== a.hanchanCount) return b.hanchanCount - a.hanchanCount
    return String(a.nickname).localeCompare(String(b.nickname))
  })
  list.forEach(function (x, i) { x.rank = i + 1 })
  return list
}

/* ==================== 全量聚合缓存 ==================== */

/**
 * 全量聚合结果缓存在云函数实例内存里（CACHE_TTL 内复用）。
 *
 * 为什么不写数据库：wx-server-sdk 的 add/update 需要 { data: ... } 包装，而 node-sdk 不需要，
 * 两套语义混用会把文档写成嵌套 data 的畸形结构。这个服务对实时性要求不高但极怕脏数据，
 * 所以选择「不落库」——代价是每个新实例首次请求多花约 1.2 秒。
 */
let _totalCache = null
let _totalCacheAt = 0

async function loadTotal(forceRefresh) {
  if (!forceRefresh && _totalCache && (Date.now() - _totalCacheAt) < CACHE_TTL) {
    return { payload: _totalCache, cached: true }
  }

  const index = await userIndex()
  const hanchans = await fetchHanchans(null)
  const roomMap = await fetchRoomMap(hanchans)
  const players = aggregate(hanchans, roomMap)

  const list = []
  Object.keys(players).forEach(function (uid) {
    const known = index.byUid[uid]
    const pid = known ? known.pid : pidOf(uid)
    const nickname = known ? known.nickname : '未知玩家'
    list.push(toPublicPlayer(pid, nickname, players[uid]))
  })
  sortAndRank(list)

  const payload = {
    generatedAt: Date.now(),
    generatedAtStr: dayOf(Date.now()) + ' ' + timeOf(Date.now()),
    hanchanCount: hanchans.length,
    playerCount: list.length,
    players: list,
  }

  _totalCache = payload
  _totalCacheAt = Date.now()
  return { payload: payload, cached: false }
}

/* ==================== 端点实现 ==================== */

async function epHealth() {
  let initialized = false
  try {
    const keys = await loadKeys()
    initialized = keys !== null
  } catch (e) { /* ignore */ }
  return {
    status: 'ok',
    version: 'v1',
    serverTimeBJ: dayOf(Date.now()) + ' ' + timeOf(Date.now()),
    initialized: initialized,
  }
}

/** GET /v1/ranking?period=daily|monthly|total&date=YYYY-MM-DD&month=YYYY-MM */
async function epRanking(q) {
  const period = String(q.period || 'total').toLowerCase()

  if (period === 'total') {
    const t = await loadTotal(q.refresh === '1')
    return {
      period: 'total',
      meta: {
        hanchanCount: t.payload.hanchanCount,
        playerCount: t.payload.playerCount,
        generatedAt: t.payload.generatedAt,
        cached: t.cached,
      },
      list: t.payload.players.map(function (p) {
        return {
          rank: p.rank, pid: p.pid, nickname: p.nickname,
          score: p.totalScore, hanchanCount: p.hanchanCount,
          yakumanCount: p.yakumanCount,
        }
      }),
    }
  }

  let label, range
  if (period === 'daily') {
    const day = String(q.date || bjToday())
    range = dayRangeOf(day)
    if (!range) return fail(400, 'date 格式应为 YYYY-MM-DD，例如 2026-11-17')
    label = day
  } else if (period === 'monthly') {
    const mo = String(q.month || bjToday().slice(0, 7))
    range = monthRangeOf(mo)
    if (!range) return fail(400, 'month 格式应为 YYYY-MM，例如 2026-11')
    label = mo
  } else {
    return fail(400, 'period 只支持 daily / monthly / total')
  }

  const [index, hanchans] = await Promise.all([userIndex(), fetchHanchans(range)])
  const roomMap = await fetchRoomMap(hanchans)
  const players = aggregate(hanchans, roomMap)

  const list = []
  Object.keys(players).forEach(function (uid) {
    const known = index.byUid[uid]
    const p = players[uid]
    list.push({
      pid: known ? known.pid : pidOf(uid),
      nickname: known ? known.nickname : '未知玩家',
      totalScore: round1(p.score),
      hanchanCount: p.hanchanCount,
      yakumanCount: p.yakumanCount,
    })
  })
  list.sort(function (a, b) {
    if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore
    return String(a.nickname).localeCompare(String(b.nickname))
  })
  list.forEach(function (x, i) { x.rank = i + 1 })

  return {
    period: period,
    date: label,
    meta: { hanchanCount: hanchans.length, playerCount: list.length },
    list: list,
  }
}

/** GET /v1/players?sort=score|hanchan|avgRank&limit= */
async function epPlayers(q) {
  const t = await loadTotal(false)
  const sort = String(q.sort || 'score')
  const limit = Math.min(200, Math.max(1, parseInt(q.limit, 10) || 100))

  let list = t.payload.players.slice()
  if (sort === 'hanchan') {
    list.sort(function (a, b) { return b.hanchanCount - a.hanchanCount })
  } else if (sort === 'avgRank') {
    list = list.filter(function (p) { return p.avgRank !== null && p.hanchanCount >= 5 })
    list.sort(function (a, b) { return a.avgRank - b.avgRank })
  }

  return {
    meta: { total: t.payload.players.length, returned: Math.min(limit, list.length) },
    list: list.slice(0, limit).map(function (p) {
      return {
        pid: p.pid, nickname: p.nickname, totalScore: p.totalScore,
        hanchanCount: p.hanchanCount, avgRank: p.avgRank, yakumanCount: p.yakumanCount,
      }
    }),
  }
}

/** GET /v1/players/{pid} */
async function epPlayerDetail(pid) {
  const t = await loadTotal(false)
  const hit = t.payload.players.filter(function (p) { return p.pid === pid })[0]
  if (!hit) return fail(404, '没有这个玩家，pid 可能已变更或不存在。')
  return { player: hit }
}

/** GET /v1/players/{pid}/history?limit=20 */
async function epPlayerHistory(pid, q) {
  const index = await userIndex()
  const rec = index.byPid[pid]
  if (!rec) return fail(404, '没有这个玩家。')

  const limit = Math.min(100, Math.max(1, parseInt(q.limit, 10) || 20))
  const excl = await excludedRoomIds()

  const where = { 'calculatedScores.userId': rec.userId, status: _.in(RANK_STATUSES) }
  if (excl.length) where.roomId = _.nin(excl)

  const res = await db.collection('hanchan_records')
    .where(where)
    .field({ roomId: true, calculatedScores: true, confirmedAt: true })
    .orderBy('confirmedAt', 'desc')
    .limit(limit)
    .get()

  const list = (res.data || []).map(function (h) {
    const mine = (h.calculatedScores || []).filter(function (cs) { return String(cs.userId) === rec.userId })[0] || {}
    const ts = Number(h.confirmedAt) || 0
    return {
      hanchanId: String(h._id),
      date: dayOf(ts),
      time: timeOf(ts),
      confirmedAt: ts,
      seat: mine.seat || null,
      rank: mine.rank || null,
      finalPoint: mine.finalPoint === undefined ? null : mine.finalPoint,
      calculatedScore: mine.calculatedScore === undefined ? null : round1(mine.calculatedScore),
      limitTag: mine.limitTag || 'none',
    }
  })

  return { pid: pid, nickname: rec.nickname, count: list.length, list: list }
}

/** GET /v1/hanchan/{id} */
async function epHanchan(id) {
  // 用 where 而非 doc().get()：doc() 在记录不存在时抛错，且不同 SDK 版本返回结构不一致
  const res = await db.collection('hanchan_records')
    .where({ _id: String(id) })
    .field({ roomId: true, status: true, calculatedScores: true, confirmedAt: true })
    .limit(1)
    .get()
  const doc = (res.data || [])[0]
  if (!doc) return fail(404, '没有这个半庄记录。')

  const allowed = RANK_STATUSES.indexOf(String(doc.status)) >= 0
  const excl = await excludedRoomIds()
  if (!allowed || excl.indexOf(String(doc.roomId || '')) >= 0) {
    return fail(404, '该记录不参与公开统计。')
  }

  const index = await userIndex()
  const ts = Number(doc.confirmedAt) || 0
  const seats = (doc.calculatedScores || []).map(function (cs) {
    const uid = String(cs.userId || '')
    const known = index.byUid[uid]
    return {
      pid: known ? known.pid : pidOf(uid),
      nickname: known ? known.nickname : '未知玩家',
      seat: cs.seat || null,
      rank: cs.rank || null,
      finalPoint: cs.finalPoint === undefined ? null : cs.finalPoint,
      calculatedScore: cs.calculatedScore === undefined ? null : round1(cs.calculatedScore),
      limitTag: cs.limitTag || 'none',
    }
  })

  return {
    hanchan: {
      id: String(doc._id),
      date: dayOf(ts),
      time: timeOf(ts),
      confirmedAt: ts,
      seats: seats,
    },
  }
}

/** GET /v1/h2h?a=<pid>&b=<pid> */
async function epH2H(q) {
  const a = String(q.a || ''), b = String(q.b || '')
  if (!a || !b) return fail(400, '需要同时提供 a 和 b 两个 pid。')
  if (a === b) return fail(400, 'a 和 b 不能是同一个人。')

  const index = await userIndex()
  const ra = index.byPid[a], rb = index.byPid[b]
  if (!ra || !rb) return fail(404, '有 pid 不存在。')

  const excl = await excludedRoomIds()
  const where = { 'calculatedScores.userId': _.in([ra.userId, rb.userId]), status: _.in(RANK_STATUSES) }
  if (excl.length) where.roomId = _.nin(excl)

  const res = await db.collection('hanchan_records')
    .where(where)
    .field({ calculatedScores: true, confirmedAt: true })
    .orderBy('confirmedAt', 'asc')
    .limit(1000)
    .get()

  const stat = {}
  stat[ra.userId] = { score: 0, ranks: [0, 0, 0, 0] }
  stat[rb.userId] = { score: 0, ranks: [0, 0, 0, 0] }

  let shared = 0
  let lastAt = 0
  ;(res.data || []).forEach(function (h) {
    const rows = h.calculatedScores || []
    const hasA = rows.some(function (cs) { return String(cs.userId) === ra.userId })
    const hasB = rows.some(function (cs) { return String(cs.userId) === rb.userId })
    if (!hasA || !hasB) return
    shared += 1
    const ts = Number(h.confirmedAt) || 0
    if (ts > lastAt) lastAt = ts
    rows.forEach(function (cs) {
      const uid = String(cs.userId)
      if (!stat[uid]) return
      stat[uid].score += Number(cs.calculatedScore) || 0
      const rk = Number(cs.rank)
      if (rk >= 1 && rk <= 4) stat[uid].ranks[rk - 1] += 1
    })
  })

  function pack(rec) {
    const s = stat[rec.userId]
    const n = s.ranks[0] + s.ranks[1] + s.ranks[2] + s.ranks[3]
    return {
      pid: rec.pid,
      nickname: rec.nickname,
      totalScore: round1(s.score),
      rankDistribution: { first: s.ranks[0], second: s.ranks[1], third: s.ranks[2], fourth: s.ranks[3] },
      avgRank: n ? round2((s.ranks[0] + s.ranks[1] * 2 + s.ranks[2] * 3 + s.ranks[3] * 4) / n) : null,
    }
  }

  return {
    sharedHanchanCount: shared,
    lastPlayedAt: lastAt || null,
    a: pack(ra),
    b: pack(rb),
  }
}

/** GET /v1/stats/overview */
async function epOverview() {
  const t = await loadTotal(false)
  let roomCount = 0
  try {
    const r = await db.collection('rooms').where({ isTest: _.neq(true) }).count()
    roomCount = r.total || 0
  } catch (e) { /* ignore */ }

  let firstAt = null, lastAt = null
  t.payload.players.forEach(function (p) {
    if (p.firstPlayedAt && (firstAt === null || p.firstPlayedAt < firstAt)) firstAt = p.firstPlayedAt
    if (p.lastPlayedAt && (lastAt === null || p.lastPlayedAt > lastAt)) lastAt = p.lastPlayedAt
  })

  return {
    overview: {
      playerCount: t.payload.playerCount,
      hanchanCount: t.payload.hanchanCount,
      roomCount: roomCount,
      firstRecordDate: firstAt ? dayOf(firstAt) : null,
      lastRecordDate: lastAt ? dayOf(lastAt) : null,
      topScore: t.payload.players[0] ? {
        pid: t.payload.players[0].pid,
        nickname: t.payload.players[0].nickname,
        score: t.payload.players[0].totalScore,
      } : null,
      generatedAt: t.payload.generatedAt,
    },
  }
}

/* ==================== 路由 ==================== */

async function route(req) {
  const p = req.path
  const q = req.query
  let m

  if (p === '/v1' || p === '/v1/') {
    return {
      endpoints: [
        'GET /v1/health',
        'GET /v1/ranking?period=daily|monthly|total&date=&month=',
        'GET /v1/players?sort=score|hanchan|avgRank&limit=',
        'GET /v1/players/{pid}',
        'GET /v1/players/{pid}/history?limit=',
        'GET /v1/hanchan/{id}',
        'GET /v1/h2h?a={pid}&b={pid}',
        'GET /v1/stats/overview',
      ],
    }
  }
  if (p === '/v1/health') return epHealth()
  if (p === '/v1/ranking') return epRanking(q)
  if (p === '/v1/players') return epPlayers(q)
  if (p === '/v1/stats/overview') return epOverview()
  if (p === '/v1/h2h') return epH2H(q)

  if ((m = p.match(/^\/v1\/players\/([0-9a-f]{10})$/))) return epPlayerDetail(m[1])
  if ((m = p.match(/^\/v1\/players\/([0-9a-f]{10})\/history$/))) return epPlayerHistory(m[1], q)
  if ((m = p.match(/^\/v1\/hanchan\/([A-Za-z0-9_-]{1,64})$/))) return epHanchan(m[1])

  if (p.indexOf('/v1/players/') === 0) {
    return fail(400, 'pid 格式不对，应为 10 位十六进制字符串。可从 GET /v1/players 获取。')
  }

  return fail(404, '没有这个接口，访问 GET /v1 查看全部端点。')
}

/* ==================== 入口 ==================== */

exports.main = async function (event, context) {
  const t0 = Date.now()
  const req = parseRequest(event)

  if (req.method === 'OPTIONS') {
    return { statusCode: 204, headers: CORS, body: '', isBase64Encoded: false }
  }

  if (req.method !== 'GET') {
    return json(405, { ok: false, error: '本接口为只读服务，仅支持 GET。' })
  }

  try {
    // 健康检查免鉴权，方便探活
    if (req.path === '/v1/health') {
      const data = await epHealth()
      return json(200, { ok: true, data: data })
    }

    const auth = await authenticate(req)
    if (!auth.ok) {
      return json(auth.code, { ok: false, error: auth.message }, auth.headers)
    }

    const data = await route(req)
    if (data && data.__error) {
      return json(data.__error.code, { ok: false, error: data.__error.message }, auth.headers)
    }

    const headers = Object.assign({ 'x-response-ms': String(Date.now() - t0) }, auth.headers)
    return json(200, { ok: true, data: data }, headers)
  } catch (e) {
    console.error('[openApi] 未捕获异常:', e)
    return json(500, {
      ok: false,
      error: '服务内部错误，请稍后重试或联系管理员。',
      detail: String(e && e.message || e),
    })
  }
}
