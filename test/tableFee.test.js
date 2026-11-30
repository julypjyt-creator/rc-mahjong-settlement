/**
 * 台费分摊算法离线校验
 * 运行：node test/tableFee.test.js
 */
const assert = require('assert')
const path = require('path')

const calc = require(path.join(__dirname, '../cloud/functions/calcTableFee/calc.js'))
const calcTableFee = calc.calcTableFee
const largestRemainderCents = calc.largestRemainderCents
const resolveDurations = calc.resolveDurations

let passed = 0
let failed = 0
const failures = []

function test(name, fn) {
  try {
    fn()
    passed++
    console.log('  \x1b[32m✓\x1b[0m ' + name)
  } catch (err) {
    failed++
    failures.push({ name: name, message: err.message })
    console.log('  \x1b[31m✗\x1b[0m ' + name)
    console.log('      ' + err.message)
  }
}

function eq(actual, expected, label) {
  if (Math.abs(actual - expected) > 1e-9) {
    throw new Error((label || '') + ' 期望 ' + expected + '，实际 ' + actual)
  }
}

function sum(list) {
  return list.reduce(function (s, v) { return s + v }, 0)
}

const T0 = Date.parse('2026-10-05T00:00:00Z')
const MIN = 60 * 1000

function h(ids, at) {
  return { at: at, participantIds: ids.slice() }
}

function byId(result, id) {
  return result.members.filter(function (m) { return m.userId === id })[0]
}

function assertSumEqualsTotal(result, label) {
  const s = sum(result.members.map(function (m) { return m.amount }))
  if (Math.abs(s - result.totalFee) > 1e-9) {
    throw new Error((label || '') + ' 合计 ' + s + ' !== 总台费 ' + result.totalFee)
  }
  if (!result.checkSum) {
    throw new Error((label || '') + ' checkSum 为 false')
  }
  // 每人金额最多两位小数
  result.members.forEach(function (m) {
    if (Math.abs(m.amount * 100 - Math.round(m.amount * 100)) > 1e-9) {
      throw new Error((label || '') + ' ' + m.userId + ' 金额非两位小数：' + m.amount)
    }
  })
}

console.log('\n台费分摊算法校验\n')

console.log('— 最大余额法 —')

test('33.333/33.333/33.334 分 100 元 → 分币不漏', function () {
  const r = largestRemainderCents(
    [
      { key: 'a', value: 33.333 },
      { key: 'b', value: 33.333 },
      { key: 'c', value: 33.334 },
    ],
    100
  )
  eq(r.a, 3333, 'a')
  eq(r.b, 3333, 'b')
  eq(r.c, 3334, 'c')
  eq(r.a + r.b + r.c, 10000, '合计')
})

test('三人均分 100 元 → 有一人多 1 分', function () {
  const r = largestRemainderCents(
    [
      { key: 'a', value: 100 / 3 },
      { key: 'b', value: 100 / 3 },
      { key: 'c', value: 100 / 3 },
    ],
    100
  )
  eq(r.a + r.b + r.c, 10000, '合计')
  const values = [r.a, r.b, r.c].sort(function (x, y) { return x - y })
  eq(values[0], 3333, '最小值')
  eq(values[2], 3334, '最大值')
})

test('单人独占全额', function () {
  const r = largestRemainderCents([{ key: 'a', value: 88.88 }], 88.88)
  eq(r.a, 8888, 'a')
})

console.log('\n— 方式 A：按半庄分摊 —')

test('单房间 3 半庄全员满勤，T=120 → 每人 30', function () {
  const result = calcTableFee({
    totalFee: 120,
    mode: 'hanchan',
    rooms: [
      {
        roomId: 'r1',
        code: '1234',
        hanchans: [
          h(['a', 'b', 'c', 'd'], T0),
          h(['a', 'b', 'c', 'd'], T0 + 30 * MIN),
          h(['a', 'b', 'c', 'd'], T0 + 60 * MIN),
        ],
      },
    ],
  })
  eq(result.roomCount, 1, '房间数')
  eq(result.memberCount, 4, '人数')
  eq(byId(result, 'a').amount, 30, 'a')
  eq(byId(result, 'd').amount, 30, 'd')
  assertSumEqualsTotal(result, '单房间满勤')
})

test('单房间 T=10.01 → 尾差落到其中一人，合计仍为 10.01', function () {
  const result = calcTableFee({
    totalFee: 10.01,
    mode: 'hanchan',
    rooms: [
      {
        roomId: 'r1',
        code: '1234',
        hanchans: [h(['a', 'b', 'c', 'd'], T0)],
      },
    ],
  })
  const amounts = result.members.map(function (m) { return m.amount })
  eq(amounts.filter(function (x) { return x === 2.51 }).length, 1, '恰好一人 2.51')
  eq(amounts.filter(function (x) { return x === 2.5 }).length, 3, '其余三人 2.50')
  assertSumEqualsTotal(result, '单房间尾差')
})

test('两个房间跨人员，T=101 → 按总局数合并', function () {
  const result = calcTableFee({
    totalFee: 101,
    mode: 'hanchan',
    rooms: [
      {
        roomId: 'r1',
        code: '1111',
        hanchans: [h(['a', 'b', 'c', 'd'], T0), h(['a', 'b', 'c', 'd'], T0 + 30 * MIN)],
      },
      {
        roomId: 'r2',
        code: '2222',
        hanchans: [h(['a', 'b', 'e', 'f'], T0 + 60 * MIN), h(['a', 'b', 'e', 'f'], T0 + 90 * MIN)],
      },
    ],
  })
  // 总 4 半庄 × 4 人 = 16 人次，unit = 101/16 = 6.3125
  eq(result.roomCount, 2, '房间数')
  eq(result.memberCount, 6, '人数')
  eq(byId(result, 'a').playedHanchan, 4, 'a 参与局数')
  eq(byId(result, 'c').playedHanchan, 2, 'c 参与局数')
  eq(byId(result, 'a').amount, 25.25, 'a 金额')
  eq(byId(result, 'b').amount, 25.25, 'b 金额')
  eq(sum(result.members.map(function (m) { return m.amount })), 101, '合计')
  assertSumEqualsTotal(result, '双房间合并')
})

test('跨房间明细正确标注归属', function () {
  const result = calcTableFee({
    totalFee: 100,
    mode: 'hanchan',
    rooms: [
      { roomId: 'r1', code: '1111', hanchans: [h(['a', 'b', 'c', 'd'], T0)] },
      { roomId: 'r2', code: '2222', hanchans: [h(['a', 'b', 'e', 'f'], T0 + 60 * MIN)] },
    ],
  })
  const a = byId(result, 'a')
  eq(a.detail.length, 2, 'a 的明细条数')
  eq(a.detail[0].hanchanCount, 1, 'r1 局数')
  eq(a.detail[1].hanchanCount, 1, 'r2 局数')
  const c = byId(result, 'c')
  eq(c.detail.length, 1, 'c 只在一个房间')
  eq(c.detail[0].code, '1111', 'c 归属房间')
})

console.log('\n— 方式 B：按时间分摊 → 再按半庄 —')

test('房间用时 = 末个半庄结算 − 房间创建时间，权重 2:3 → T=500', function () {
  const result = calcTableFee({
    totalFee: 500,
    mode: 'time',
    rooms: [
      {
        roomId: 'r1',
        code: '1111',
        createdAt: T0,
        hanchans: [h(['a', 'b', 'c', 'd'], T0 + 60 * MIN), h(['a', 'b', 'c', 'd'], T0 + 120 * MIN)],
      },
      {
        roomId: 'r2',
        code: '2222',
        createdAt: T0,
        hanchans: [
          h(['a', 'b', 'e', 'f'], T0 + 60 * MIN),
          h(['a', 'b', 'e', 'f'], T0 + 120 * MIN),
          h(['a', 'b', 'e', 'f'], T0 + 180 * MIN),
        ],
      },
    ],
  })
  eq(result.rooms[0].durationMs, 120 * MIN, 'r1 用时（创建→末个结算）')
  eq(result.rooms[1].durationMs, 180 * MIN, 'r2 用时（创建→末个结算）')
  eq(result.rooms[0].amount, 200, 'r1 分摊额')
  eq(result.rooms[1].amount, 300, 'r2 分摊额')
  eq(byId(result, 'a').amount, 125, 'a')
  eq(byId(result, 'e').amount, 75, 'e')
  assertSumEqualsTotal(result, '按时间 创建起算')
})

test('单半庄房间：按「创建→末个结算」也有用时，不再落进兜底', function () {
  const result = calcTableFee({
    totalFee: 190,
    mode: 'time',
    rooms: [
      {
        roomId: 'r1',
        code: '1111',
        createdAt: T0,
        hanchans: [
          h(['a', 'b', 'c', 'd'], T0 + 60 * MIN),
          h(['a', 'b', 'c', 'd'], T0 + 120 * MIN),
          h(['a', 'b', 'c', 'd'], T0 + 180 * MIN),
        ],
      },
      {
        roomId: 'r2',
        code: '2222',
        createdAt: T0,
        hanchans: [h(['a', 'b', 'e', 'f'], T0 + 10 * MIN)],
      },
    ],
  })
  eq(result.rooms[0].durationMs, 180 * MIN, 'r1 用时')
  eq(result.rooms[1].durationMs, 10 * MIN, 'r2 单半庄也有用时（旧口径下为 0）')
  // 权重 180:10 = 18:1
  eq(result.rooms[0].amount, 180, 'r1 分摊额')
  eq(result.rooms[1].amount, 10, 'r2 分摊额')
  assertSumEqualsTotal(result, '单半庄新口径')
})

test('createdAt 缺失 → 退回「首个半庄结算 → 末个半庄结算」', function () {
  const result = calcTableFee({
    totalFee: 300,
    mode: 'time',
    rooms: [
      {
        roomId: 'r1',
        code: '1111',
        hanchans: [h(['a', 'b', 'c', 'd'], T0), h(['a', 'b', 'c', 'd'], T0 + 120 * MIN)],
      },
      {
        roomId: 'r2',
        code: '2222',
        hanchans: [h(['a', 'b', 'e', 'f'], T0), h(['a', 'b', 'e', 'f'], T0 + 60 * MIN)],
      },
    ],
  })
  eq(result.rooms[0].durationMs, 120 * MIN, 'r1 用时')
  eq(result.rooms[1].durationMs, 60 * MIN, 'r2 用时')
  eq(result.rooms[0].amount, 200, 'r1 分摊额')
  eq(result.rooms[1].amount, 100, 'r2 分摊额')
  eq(byId(result, 'a').amount, 75, 'a')
  eq(byId(result, 'c').amount, 50, 'c')
  eq(byId(result, 'e').amount, 25, 'e')
  assertSumEqualsTotal(result, '缺 createdAt 兼容旧口径')
})

test('createdAt 缺失 + 单半庄 → D=0，用平均每半庄耗时兜底', function () {
  const result = calcTableFee({
    totalFee: 300,
    mode: 'time',
    rooms: [
      {
        roomId: 'r1',
        code: '1111',
        hanchans: [h(['a', 'b', 'c', 'd'], T0), h(['a', 'b', 'c', 'd'], T0 + 120 * MIN)],
      },
      {
        roomId: 'r2',
        code: '2222',
        hanchans: [h(['a', 'b', 'e', 'f'], T0)],
      },
    ],
  })
  eq(result.rooms[0].durationMs, 120 * MIN, 'r1 原始用时')
  eq(result.rooms[1].durationMs, 0, 'r2 原始用时为 0')
  // t0 = 120min / 2局 = 60min → r2 兜底 60min → 权重 120:60 = 2:1
  eq(result.rooms[0].amount, 200, 'r1 分摊额')
  eq(result.rooms[1].amount, 100, 'r2 分摊额')
  assertSumEqualsTotal(result, 'D=0 兜底')
})

test('createdAt 缺失 + 全是单半庄 → 全 D=0 → 等权均分', function () {
  const result = calcTableFee({
    totalFee: 90,
    mode: 'time',
    rooms: [
      { roomId: 'r1', code: '1111', hanchans: [h(['a', 'b', 'c', 'd'], T0)] },
      { roomId: 'r2', code: '2222', hanchans: [h(['a', 'b', 'e', 'f'], T0)] },
      { roomId: 'r3', code: '3333', hanchans: [h(['a', 'b', 'c', 'd'], T0)] },
    ],
  })
  eq(result.rooms[0].amount, 30, 'r1')
  eq(result.rooms[1].amount, 30, 'r2')
  eq(result.rooms[2].amount, 30, 'r3')
  assertSumEqualsTotal(result, '全 D=0 等权')
})

test('房间内多人参与局数不同', function () {
  const result = calcTableFee({
    totalFee: 120,
    mode: 'time',
    rooms: [
      {
        roomId: 'r1',
        code: '1111',
        createdAt: T0,
        hanchans: [
          h(['a', 'b', 'c', 'd'], T0),
          h(['a', 'b', 'c', 'd'], T0 + 60 * MIN),
          h(['a', 'b', 'c', 'd'], T0 + 120 * MIN),
        ],
      },
    ],
  })
  eq(byId(result, 'a').amount, 30, 'a')
  eq(byId(result, 'a').detail[0].hanchanCount, 3, 'a 参与 3 局')
  assertSumEqualsTotal(result, '单房间时间模式')
})

console.log('\n— 异常与边界 —')

test('无房间 → 抛错', function () {
  assert.throws(function () {
    calcTableFee({ totalFee: 100, mode: 'hanchan', rooms: [] })
  }, /没有可结算的半庄/)
})

test('房间全是空半庄 → 抛错', function () {
  assert.throws(function () {
    calcTableFee({
      totalFee: 100,
      mode: 'hanchan',
      rooms: [{ roomId: 'r1', code: '1111', hanchans: [] }],
    })
  }, /没有可结算的半庄/)
})

test('总台费为 0 → 抛错', function () {
  assert.throws(function () {
    calcTableFee({
      totalFee: 0,
      mode: 'hanchan',
      rooms: [{ roomId: 'r1', code: '1111', hanchans: [h(['a', 'b', 'c', 'd'], T0)] }],
    })
  }, /总台费必须大于 0/)
})

test('总台费为负 → 抛错', function () {
  assert.throws(function () {
    calcTableFee({
      totalFee: -5,
      mode: 'hanchan',
      rooms: [{ roomId: 'r1', code: '1111', hanchans: [h(['a', 'b', 'c', 'd'], T0)] }],
    })
  }, /总台费必须大于 0/)
})

test('未知 mode 回退为按半庄', function () {
  const result = calcTableFee({
    totalFee: 40,
    mode: 'whatever',
    rooms: [{ roomId: 'r1', code: '1111', hanchans: [h(['a', 'b', 'c', 'd'], T0)] }],
  })
  eq(result.mode, 'hanchan', 'mode')
})

test('异常数据：某半庄不足 4 人时合计仍等于总台费（最大余额法兜底）', function () {
  const result = calcTableFee({
    totalFee: 120,
    mode: 'hanchan',
    rooms: [
      {
        roomId: 'r1',
        code: '1111',
        hanchans: [
          h(['a', 'b', 'c', 'd'], T0),
          h(['a', 'b', 'c', 'd'], T0 + 30 * MIN),
          h(['a', 'b', 'c'], T0 + 60 * MIN),
        ],
      },
    ],
  })
  assertSumEqualsTotal(result, '缺人兜底')
})

test('成员金额为 0 的不入结果列表', function () {
  const result = calcTableFee({
    totalFee: 40,
    mode: 'hanchan',
    rooms: [
      { roomId: 'r1', code: '1111', hanchans: [h(['a', 'b', 'c', 'd'], T0)] },
    ],
  })
  eq(result.memberCount, 4, '人数')
  eq(result.members.filter(function (m) { return m.amount === 0 }).length, 0, '零金额人数')
})

test('结果按金额降序排列', function () {
  const result = calcTableFee({
    totalFee: 100,
    mode: 'hanchan',
    rooms: [
      { roomId: 'r1', code: '1111', hanchans: [h(['a', 'b', 'c', 'd'], T0)] },
      { roomId: 'r2', code: '2222', hanchans: [h(['a', 'b', 'e', 'f'], T0)] },
    ],
  })
  for (let i = 1; i < result.members.length; i++) {
    if (result.members[i - 1].amount < result.members[i].amount) {
      throw new Error('排序错误：' + JSON.stringify(result.members.map(function (m) { return m.amount })))
    }
  }
})

console.log('\n— 压力测试 —')

function makeRng(seed) {
  let s = seed
  return function () {
    s = (s * 1103515245 + 12345) % 2147483648
    return s / 2147483648
  }
}

test('随机 500 组：合计严格等于总台费，且金额均为两位小数', function () {
  const rnd = makeRng(20261005)
  const pool = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j']
  const modes = ['hanchan', 'time']

  for (let round = 0; round < 500; round++) {
    const roomCount = 1 + Math.floor(rnd() * 10)
    const rooms = []
    for (let r = 0; r < roomCount; r++) {
      const n = 1 + Math.floor(rnd() * 12)
      const hanchans = []
      let cursor = T0 + r * 5 * MIN
      for (let i = 0; i < n; i++) {
        const picked = []
        const copy = pool.slice()
        for (let k = 0; k < 4; k++) {
          picked.push(copy.splice(Math.floor(rnd() * copy.length), 1)[0])
        }
        hanchans.push(h(picked, cursor))
        cursor += Math.floor(rnd() * 90 * MIN)
      }
      const createdAt = T0 + r * 5 * MIN - Math.floor(rnd() * 60 * MIN)
      rooms.push({ roomId: 'r' + r, code: '10' + r, createdAt: createdAt, hanchans: hanchans })
    }

    const totalFee = Math.round((1 + rnd() * 2000) * 100) / 100
    const mode = modes[Math.floor(rnd() * 2)]

    const result = calcTableFee({ totalFee: totalFee, mode: mode, rooms: rooms })
    assertSumEqualsTotal(result, '第 ' + round + ' 组(mode=' + mode + ')')
  }
})

console.log('\n结果：' + passed + ' 项通过' + (failed > 0 ? '，' + failed + ' 项失败' : '') + '\n')

if (failed > 0) {
  console.log('失败明细：')
  failures.forEach(function (f) {
    console.log('  × ' + f.name)
    console.log('    ' + f.message)
  })
  process.exit(1)
}
