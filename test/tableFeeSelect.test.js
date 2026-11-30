/**
 * 台费计算页「房间全选」逻辑离线校验
 * 运行：node test/tableFeeSelect.test.js
 *
 * 做法：stub 全局 Page / wx 后直接加载页面定义，对 buildRoomView / onToggleRoom /
 *       onToggleAll 做纯逻辑断言（不触达云函数）。
 */
const path = require('path')

let passed = 0
let failed = 0

function test(name, fn) {
  try {
    fn()
    passed++
    console.log('  ✓ ' + name)
  } catch (err) {
    failed++
    console.log('  ✗ ' + name + '\n      ' + err.message)
  }
}

function eq(actual, expected, msg) {
  const a = JSON.stringify(actual)
  const b = JSON.stringify(expected)
  if (a !== b) {
    throw new Error((msg ? msg + ' —— ' : '') + '期望 ' + b + ' 实得 ' + a)
  }
}

// ===== 加载页面定义 =====
const toasts = []
global.wx = {
  showToast(o) { toasts.push(o.title) },
  cloud: { callFunction() { throw new Error('本用例不应触发云调用') } },
}
let pageDef = null
global.Page = function (o) { pageDef = o }
require(path.join(__dirname, '../pages/tableFee/index.js'))

const MAX_ROOMS = pageDef.data.maxRooms

/** 造一个页面实例：data 深拷贝 + setData 落到 data + 复现 loadRooms 末尾的视图构建 */
function mkPage(roomIds) {
  const p = Object.assign({}, pageDef)
  p.data = JSON.parse(JSON.stringify(pageDef.data))
  p.data.rooms = roomIds.map(function (id) {
    return {
      roomId: id,
      code: id,
      hanchanCount: 2,
      selected: false,
      memberNames: '',
      createdAtStr: '',
    }
  })
  p.setData = function (d) { Object.assign(this.data, d) }
  Object.assign(p.data, p.buildRoomView(p.data.rooms, []))
  return p
}

function tap(page, id) {
  page.onToggleRoom({ currentTarget: { dataset: { id: id } } })
}

function range(n, prefix) {
  return Array.from({ length: n }, function (_, i) { return (prefix || 'r') + i })
}

// ============================================================
console.log('\n【全选 / 取消全选】')

test('初始状态：未选任何房间，按钮文案为「全选」', function () {
  const p = mkPage(['a', 'b', 'c'])
  eq(p.data.allLabel, '全选')
  eq(p.data.allSelected, false)
  eq(p.data.selectedRoomIds, [])
})

test('点击全选 → 选中全部房间并逐项打勾，文案变「取消全选」', function () {
  const p = mkPage(['a', 'b', 'c'])
  p.onToggleAll()
  eq(p.data.selectedRoomIds, ['a', 'b', 'c'])
  eq(p.data.rooms.map(function (r) { return r.selected }), [true, true, true])
  eq(p.data.allSelected, true)
  eq(p.data.allLabel, '取消全选')
})

test('再次点击 → 清空全部选择，文案回落「全选」', function () {
  const p = mkPage(['a', 'b', 'c'])
  p.onToggleAll()
  p.onToggleAll()
  eq(p.data.selectedRoomIds, [])
  eq(p.data.rooms.map(function (r) { return r.selected }), [false, false, false])
  eq(p.data.allSelected, false)
  eq(p.data.allLabel, '全选')
})

test('全选后 modeTip 按选中数量刷新（多房间文案）', function () {
  const p = mkPage(['a', 'b', 'c'])
  p.onToggleAll()
  eq(p.data.modeTip, '所有选中房间的半庄合并统计，每人按自己参与的总局数占比分摊')
})

// ============================================================
console.log('\n【与手动选择的联动】')

test('手动选 1 个 → 文案仍为「全选」', function () {
  const p = mkPage(['a', 'b', 'c'])
  tap(p, 'b')
  eq(p.data.selectedRoomIds, ['b'])
  eq(p.data.allSelected, false)
  eq(p.data.allLabel, '全选')
})

test('手动逐个选满 → 文案自动变「取消全选」', function () {
  const p = mkPage(['a', 'b', 'c'])
  tap(p, 'b')
  tap(p, 'a')
  tap(p, 'c')
  eq(p.data.allSelected, true)
  eq(p.data.allLabel, '取消全选')
})

test('选满后再取消其中一个 → 文案回落「全选」', function () {
  const p = mkPage(['a', 'b', 'c'])
  p.onToggleAll()
  tap(p, 'a')
  eq(p.data.selectedRoomIds, ['b', 'c'])
  eq(p.data.allSelected, false)
  eq(p.data.allLabel, '全选')
})

test('点已选房间仍可正常取消（不误触全选）', function () {
  const p = mkPage(['a', 'b'])
  p.onToggleAll()
  tap(p, 'b')
  eq(p.data.selectedRoomIds, ['a'])
})

// ============================================================
console.log('\n【房间数 = 上限 ' + MAX_ROOMS + '】')

test('恰好 ' + MAX_ROOMS + ' 间：全选一次性选满，无截断提示', function () {
  toasts.length = 0
  const p = mkPage(range(MAX_ROOMS))
  eq(p.data.allLabel, '全选')
  p.onToggleAll()
  eq(p.data.selectedRoomIds.length, MAX_ROOMS)
  eq(p.data.allSelected, true)
  eq(p.data.allLabel, '取消全选')
  eq(toasts.length, 0)
})

// ============================================================
console.log('\n【房间数超过上限】')

test('超出上限：初始文案提示「全选前 ' + MAX_ROOMS + ' 间」', function () {
  const p = mkPage(range(MAX_ROOMS + 5))
  eq(p.data.allLabel, '全选前 ' + MAX_ROOMS + ' 间')
  eq(p.data.allSelected, false)
})

test('超出上限：全选只取前 ' + MAX_ROOMS + ' 间，并 toast 告知总数', function () {
  toasts.length = 0
  const over = MAX_ROOMS + 5
  const p = mkPage(range(over))
  p.onToggleAll()
  eq(p.data.selectedRoomIds.length, MAX_ROOMS)
  eq(p.data.selectedRoomIds[0], 'r0')
  eq(p.data.selectedRoomIds[MAX_ROOMS - 1], 'r' + (MAX_ROOMS - 1))
  eq(p.data.rooms[over - 1].selected, false)
  eq(p.data.allSelected, true)
  eq(p.data.allLabel, '取消全选')
  eq(toasts.length, 1)
  eq(toasts[0], '区间内共 ' + over + ' 间，已选前 ' + MAX_ROOMS + ' 间')
})

test('超出上限：满额后再点可一键清空', function () {
  const p = mkPage(range(MAX_ROOMS + 5))
  p.onToggleAll()
  p.onToggleAll()
  eq(p.data.selectedRoomIds, [])
  eq(p.data.allLabel, '全选前 ' + MAX_ROOMS + ' 间')
})

test('超限时手动点到满额 → 文案变「取消全选」（不会重复选）', function () {
  const p = mkPage(range(MAX_ROOMS + 2))
  range(MAX_ROOMS).forEach(function (id) { tap(p, id) })
  eq(p.data.selectedRoomIds.length, MAX_ROOMS)
  eq(p.data.allSelected, true)
  eq(p.data.allLabel, '取消全选')
  // 满额后追加点击仍未选项 → 被拦下并提示
  toasts.length = 0
  tap(p, 'r' + (MAX_ROOMS + 1))
  eq(p.data.selectedRoomIds.length, MAX_ROOMS)
  eq(toasts[0], '最多选择 ' + MAX_ROOMS + ' 个房间')
})

// ============================================================
console.log('\n【边界】')

test('房间列表为空：点全选无副作用、不报错', function () {
  const p = mkPage([])
  eq(p.data.allLabel, '全选')
  p.onToggleAll()
  eq(p.data.selectedRoomIds, [])
  eq(p.data.allSelected, false)
})

test('单个房间：全选 → 选中 1 个', function () {
  const p = mkPage(['only'])
  p.onToggleAll()
  eq(p.data.selectedRoomIds, ['only'])
  eq(p.data.allLabel, '取消全选')
})

test('区间切换后剩余有效选中仍被识别为满选', function () {
  const p = mkPage(['a', 'b'])
  p.setData({ selectedRoomIds: ['a', 'b'] })
  const v = p.buildRoomView(p.data.rooms, ['a', 'b'])
  eq(v.allSelected, true)
  eq(v.rooms.map(function (r) { return r.selected }), [true, true])
})

test('区间切换丢失房间后，未选满 → 文案回落「全选」', function () {
  const p = mkPage(['a', 'b', 'c'])
  p.setData({ selectedRoomIds: ['a', 'b'] })  // c 被换走后剩余 2/3
  const v = p.buildRoomView(p.data.rooms, ['a', 'b'])
  eq(v.allSelected, false)
  eq(v.allLabel, '全选')
})

// ============================================================
console.log('\n' + passed + ' passed, ' + failed + ' failed')
process.exit(failed ? 1 : 0)
