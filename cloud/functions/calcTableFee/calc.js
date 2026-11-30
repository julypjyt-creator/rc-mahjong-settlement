/**
 * calc.js — 台费分摊纯算法（不依赖云环境，可离线单测）
 *
 * 口径（2026-10-05 确认）：
 *  1. 单个半庄固定 ÷ 4（半庄有登记记录必为满桌，不做缺人特判）
 *  2. 分摊方式二选一：
 *     - 'hanchan' 按半庄分摊：所有选中房间的半庄合并统计
 *     - 'time'    按时间 → 再按半庄：先按各房间用时占比分到房间，再在房间内按半庄分到人
 *  3. 房间用时 = 最后一个半庄结算时间 − 房间创建时间（含开房等人时间）
 *  4. 尾差用最大余额法校正，保证 Σ每人金额 严格 === 总台费
 */

const SEATS_PER_TABLE = 4
const MAX_ROOMS = 30

function round2(n) {
  return Math.round(n * 100) / 100
}

/**
 * 最大余额法：把精确金额取整到「分」，同时保证合计严格等于目标总额
 * @param {Array<{key:string, value:number}>} entries 每人精确金额（元）
 * @param {number} total 目标总额（元）
 * @returns {Object} key -> 分（整数）
 */
function largestRemainderCents(entries, total) {
  const totalCents = Math.round(total * 100)
  const items = entries.map((e, i) => {
    const v = e.value * 100
    const base = Math.floor(v + 1e-6)
    return { i, key: e.key, v: v, base: base, frac: v - base }
  })

  let remain = totalCents - items.reduce(function (s, it) { return s + it.base }, 0)

  if (remain > 0) {
    const order = items.slice().sort(function (a, b) {
      return (b.frac - a.frac) || (b.v - a.v)
    })
    for (let k = 0; k < order.length && remain > 0; k++) {
      order[k].base += 1
      remain -= 1
    }
    if (remain > 0 && items.length > 0) {
      const maxIt = items.reduce(function (a, b) { return b.v > a.v ? b : a })
      maxIt.base += remain
      remain = 0
    }
  } else if (remain < 0) {
    const order = items.slice().sort(function (a, b) {
      return (a.frac - b.frac) || (a.v - b.v)
    })
    for (let k = 0; k < order.length && remain < 0; k++) {
      if (order[k].base > 0) {
        order[k].base -= 1
        remain += 1
      }
    }
  }

  const map = {}
  items.forEach(function (it) { map[it.key] = it.base })
  return map
}

/**
 * 计算各房间在「按时间分摊」下的权重时长
 * 兜底：D=0 的房间（创建时间缺失且半庄不足 2 个、或创建时间晚于结算时间等异常数据）
 *       用「平均每半庄耗时」估算，避免权重归零；若所有房间 D 都为 0，则所有房间等权。
 * @param {Array} stats 房间统计
 * @returns {number[]} 与 stats 等长的时长数组
 */
function resolveDurations(stats) {
  const positive = stats.filter(function (s) { return s.durationMs > 0 })
  if (positive.length === 0) {
    return stats.map(function () { return 1 })
  }
  const posTime = positive.reduce(function (s, r) { return s + r.durationMs }, 0)
  const posN = positive.reduce(function (s, r) { return s + r.hanchanCount }, 0)
  const perHanchan = posN > 0 ? posTime / posN : 0
  return stats.map(function (s) {
    if (s.durationMs > 0) return s.durationMs
    return perHanchan > 0 ? perHanchan : 1
  })
}

/**
 * 台费分摊主函数
 * @param {Object} params
 * @param {number} params.totalFee 总台费（元）
 * @param {'hanchan'|'time'} params.mode 分摊方式
 * @param {Array<{roomId:string, code:string, createdAt?:number, hanchans:Array<{at:number, participantIds:string[]}>}>} params.rooms
 * @returns {{mode:string, totalFee:number, roomCount:number, memberCount:number,
 *            rooms:Array, members:Array, sumAmount:number, checkSum:boolean}}
 */
function calcTableFee(params) {
  const totalFee = Number(params.totalFee)
  const mode = params.mode === 'time' ? 'time' : 'hanchan'
  const source = (params.rooms || []).filter(function (r) {
    return (r.hanchans || []).length > 0
  })

  if (source.length === 0) throw new Error('没有可结算的半庄')
  if (!Number.isFinite(totalFee) || totalFee <= 0) throw new Error('总台费必须大于 0')

  const stats = source.map(function (r) {
    const hanchans = r.hanchans
    const times = hanchans
      .map(function (h) { return h.at })
      .filter(function (t) { return typeof t === 'number' && t > 0 })

    const counts = {}
    hanchans.forEach(function (h) {
      (h.participantIds || []).forEach(function (uid) {
        if (!uid) return
        counts[uid] = (counts[uid] || 0) + 1
      })
    })

    // 房间用时 = 最后一个半庄的结算时间 − 房间创建时间（2026-10-05 口径调整，含开房等人时间）
    // createdAt 缺失时退回旧口径：首个半庄结算时间 → 末个半庄结算时间
    const lastAt = times.length ? Math.max.apply(null, times) : 0
    const createdAt = typeof r.createdAt === 'number' && r.createdAt > 0 ? r.createdAt : 0
    const startAt = createdAt > 0 ? createdAt : (times.length ? Math.min.apply(null, times) : 0)
    const durationMs = (lastAt > 0 && startAt > 0 && lastAt > startAt) ? lastAt - startAt : 0

    return {
      roomId: r.roomId,
      code: r.code,
      hanchanCount: hanchans.length,
      durationMs: durationMs,
      counts: counts,
      unitExact: 0,
    }
  })

  const raw = {}

  if (mode === 'hanchan') {
    const totalHanchan = stats.reduce(function (s, r) { return s + r.hanchanCount }, 0)
    const unit = totalFee / (totalHanchan * SEATS_PER_TABLE)
    stats.forEach(function (r) {
      r.unitExact = unit
      Object.keys(r.counts).forEach(function (uid) {
        raw[uid] = (raw[uid] || 0) + unit * r.counts[uid]
      })
    })
  } else {
    const durations = resolveDurations(stats)
    const sumD = durations.reduce(function (a, b) { return a + b }, 0)
    stats.forEach(function (r, i) {
      const alloc = totalFee * (durations[i] / sumD)
      const unit = alloc / (r.hanchanCount * SEATS_PER_TABLE)
      r.unitExact = unit
      Object.keys(r.counts).forEach(function (uid) {
        raw[uid] = (raw[uid] || 0) + unit * r.counts[uid]
      })
    })
  }

  const keys = Object.keys(raw).filter(function (k) { return raw[k] > 0 })
  if (keys.length === 0) throw new Error('没有参与分摊的玩家')

  const cents = largestRemainderCents(
    keys.map(function (k) { return { key: k, value: raw[k] } }),
    totalFee
  )

  const members = keys.map(function (uid) {
    return {
      userId: uid,
      amount: (cents[uid] || 0) / 100,
      amountExact: raw[uid],
      playedHanchan: stats.reduce(function (s, r) { return s + (r.counts[uid] || 0) }, 0),
      detail: stats
        .filter(function (r) { return r.counts[uid] > 0 })
        .map(function (r) {
          return {
            roomId: r.roomId,
            code: r.code,
            hanchanCount: r.counts[uid],
            amount: round2(r.unitExact * r.counts[uid]),
          }
        }),
    }
  }).sort(function (a, b) {
    return (b.amount - a.amount) || (b.playedHanchan - a.playedHanchan)
  })

  const rooms = stats.map(function (r) {
    return {
      roomId: r.roomId,
      code: r.code,
      hanchanCount: r.hanchanCount,
      durationMs: r.durationMs,
      unitExact: r.unitExact,
      amount: round2(r.unitExact * r.hanchanCount * SEATS_PER_TABLE),
    }
  })

  const sumAmount = round2(members.reduce(function (s, m) { return s + m.amount }, 0))

  return {
    mode: mode,
    totalFee: round2(totalFee),
    roomCount: rooms.length,
    memberCount: members.length,
    rooms: rooms,
    members: members,
    sumAmount: sumAmount,
    checkSum: Math.abs(sumAmount - round2(totalFee)) < 1e-9,
  }
}

module.exports = {
  SEATS_PER_TABLE: SEATS_PER_TABLE,
  MAX_ROOMS: MAX_ROOMS,
  round2: round2,
  largestRemainderCents: largestRemainderCents,
  resolveDurations: resolveDurations,
  calcTableFee: calcTableFee,
}
