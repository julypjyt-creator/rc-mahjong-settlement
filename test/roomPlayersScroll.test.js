/**
 * 房间页「累计总分」横向滚动 离线校验
 * 运行：node test/roomPlayersScroll.test.js
 *
 * 做法：stub 全局 Page / wx 后直接加载 pages/room/index.js，
 *       用虚拟玩家 + 虚拟半庄数据调用 buildPlayerTable，断言 playersScrollWidth 计算；
 *       并对 wxml / wxss 做静态断言，锁住 scroll-view 结构与最小列宽。
 */
const path = require('path')
const fs = require('fs')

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

function ok(cond, msg) {
  if (!cond) throw new Error(msg || '断言失败')
}

// ===== 布局常量（与 wxml/wxss 保持一致）=====
const PAGE_WIDTH = 750          // 设计稿宽度 rpx
const PAGE_PADDING = 24 * 2     // .container 左右 padding
const CARD_PADDING = 28 * 2     // .players-card 左右 padding
const ROW_CONTAINER = PAGE_WIDTH - PAGE_PADDING - CARD_PADDING  // 646rpx
const COL_MIN_WIDTH = 130       // .player-col / .yakuman-dot-col min-width

// ===== 加载页面定义 =====
const toasts = []
global.wx = {
  showToast(o) { toasts.push(o.title) },
  cloud: { callFunction() { throw new Error('本用例不应触发云调用') } },
  setBackgroundColor() {},
  setBackgroundTextStyle() {},
}
let pageDef = null
global.Page = function (o) { pageDef = o }
global.getApp = function () {
  return { getCurrentUser() { return { id: 'u0' } } }
}
require(path.join(__dirname, '../pages/room/index.js'))

/** 造一个页面实例：data 深拷贝 + setData 落到 data */
function mkPage() {
  const p = Object.assign({}, pageDef)
  p.data = JSON.parse(JSON.stringify(pageDef.data))
  p.setData = function (d) { Object.assign(this.data, d) }
  return p
}

/** 虚拟玩家资料（昵称 + 头像，模拟截图里那种长昵称） */
const NICKNAMES = [
  '菜刀门帮主', '熬夜冠军', 'sh左护法', 'sh右护法',
  '何博', '日麻大魔王', '第七个人', '第八个人',
]

function mkProfiles(n) {
  return Array.from({ length: n }, function (_, i) {
    return {
      id: 'u' + i,
      nickname: NICKNAMES[i] || ('虚拟玩家' + i),
      avatarUrl: 'https://example.com/a' + i + '.png',
    }
  })
}

/** 虚拟半庄记录：1 局已确认（含分数/顺位/座位），1 局录入中 */
function mkRecords(n) {
  const confirmed = {
    id: 'h1',
    status: 'confirmed',
    inputs: Array.from({ length: n }, function (_, i) {
      return { userId: 'u' + i, seat: ['east', 'south', 'west', 'north'][i % 4], finalPoint: 25000 }
    }),
    calculatedScores: Array.from({ length: n }, function (_, i) {
      return { userId: 'u' + i, seat: ['east', 'south', 'west', 'north'][i % 4], calculatedScore: (i % 2 ? -20 : 30) * (i + 1) }
    }),
  }
  const inputting = {
    id: 'h2',
    status: 'inputting',
    inputs: [{ userId: 'u0', seat: 'east', finalPoint: 30000 }],
  }
  return [confirmed, inputting]
}

function mkRoom(n) {
  return {
    _id: 'room1',
    code: '9999',
    status: 'active',
    memberUserIds: Array.from({ length: n }, function (_, i) { return 'u' + i }),
    rules: { totalPoint: 100000, bonus: 5 },
    bonusValues: { u0: -24, u1: 15, u2: -3, u3: -9 },
  }
}

/** 跑一次 buildPlayerTable，返回页面（含 data.playersScrollWidth） */
function run(n) {
  const page = mkPage()
  page.buildPlayerTable(mkRoom(n), mkProfiles(n), mkRecords(n))
  return page
}

console.log('\n【房间页累计总分滚动】虚拟数据离线校验\n')

// ---------- 1. scrollWidth 计算 ----------
test('4 人：playersScrollWidth = 520（4 × 130）', function () {
  eq(run(4).data.playersScrollWidth, 520)
})

test('5 人：playersScrollWidth = 650', function () {
  eq(run(5).data.playersScrollWidth, 650)
})

test('6 人：playersScrollWidth = 780', function () {
  eq(run(6).data.playersScrollWidth, 780)
})

test('8 人：playersScrollWidth = 1040', function () {
  eq(run(8).data.playersScrollWidth, 1040)
})

test('0 人：playersScrollWidth = 0（空房间不渲染该卡片）', function () {
  eq(run(0).data.playersScrollWidth, 0)
})

test('宽度随人数线性增长（每人固定 130rpx）', function () {
  for (let n = 1; n <= 8; n++) {
    eq(run(n).data.playersScrollWidth, n * COL_MIN_WIDTH, n + ' 人')
  }
})

// ---------- 2. 是否需要滚动（阈值行为）----------
test('4 人 520rpx ≤ 容器 646rpx → 不滚动，靠 min-width:100% 撑满均分', function () {
  const w = run(4).data.playersScrollWidth
  ok(w <= ROW_CONTAINER, '4 人宽度 ' + w + ' 应 ≤ 容器 ' + ROW_CONTAINER)
})

test('5 人 650rpx > 容器 646rpx → 触发横向滚动（缺了最小列宽就滑不动）', function () {
  const w = run(5).data.playersScrollWidth
  ok(w > ROW_CONTAINER, '5 人宽度 ' + w + ' 应 > 容器 ' + ROW_CONTAINER)
})

test('6/8 人同样超过容器 → 可滚动', function () {
  ok(run(6).data.playersScrollWidth > ROW_CONTAINER)
  ok(run(8).data.playersScrollWidth > ROW_CONTAINER)
})

test('最小列宽 130rpx 下，任何人数都能容纳头像 64rpx + 昵称 120rpx', function () {
  ok(COL_MIN_WIDTH >= 120 + 6, '列宽 ' + COL_MIN_WIDTH + ' 应 ≥ 昵称最大宽 120 + padding')
})

// ---------- 3. 虚拟数据渲染正确性 ----------
test('4 人虚拟数据：players 长度 = 4，昵称按顺序保留', function () {
  const d = run(4).data
  eq(d.players.length, 4)
  eq(d.players.map(function (p) { return p.nickname }), ['菜刀门帮主', '熬夜冠军', 'sh左护法', 'sh右护法'])
})

test('6 人虚拟数据：players 长度 = 6，最右侧玩家昵称是「日麻大魔王」', function () {
  const d = run(6).data
  eq(d.players.length, 6)
  eq(d.players[5].nickname, '日麻大魔王')
})

test('累计总分含 bonus 加成（u0: 30 + (-24 × 5) = -90）', function () {
  const d = run(4).data
  eq(d.players[0].totalScore, 30 - 24 * 5)
})

test('录入中的半庄不进游戏行（gameRows 只含已确认）', function () {
  const d = run(4).data
  eq(d.gameRows.length, 1)
  eq(d.gameRows[0].status, 'confirmed')
})

// ---------- 4. wxml 静态断言 ----------
const wxml = fs.readFileSync(path.join(__dirname, '../pages/room/index.wxml'), 'utf8')

test('wxml：累计总分卡片包在 scroll-view 内且开启横向滚动', function () {
  ok(/<scroll-view[^>]*class="players-scroll"[^>]*scroll-x="true"/.test(wxml), '未找到 scroll-x 的 players-scroll')
})

test('wxml：每个 players-row / yakuman-dot-row 都用 playersScrollWidth 定宽', function () {
  // 语义断言：不锁死行数。当前有 3 行（累计总分 / 役满红点 / Bonus），
  // 以后再加同口径的行也不会误报，只要求每一行都必须带宽度。
  const rows = wxml.match(/<view\s+class="(players-row|yakuman-dot-row)"[^>]*>/g) || []
  ok(rows.length >= 2, '应至少有累计总分行与役满红点行，实得 ' + rows.length)
  const missing = rows.filter(function (tag) { return tag.indexOf('playersScrollWidth') === -1 })
  eq(missing.length, 0, '有 ' + missing.length + ' 行没带 playersScrollWidth：\n' + missing.join('\n'))
})

test('wxml：役满红点行同样在 scroll-view 内（滚动时保持对齐）', function () {
  const start = wxml.indexOf('<scroll-view class="players-scroll"')
  const end = wxml.indexOf('</scroll-view>', start)
  const inner = wxml.slice(start, end)
  ok(inner.indexOf('yakuman-dot-row') !== -1, '红点行不在 scroll-view 内')
})

// ---------- 5. wxss 静态断言 ----------
const wxss = fs.readFileSync(path.join(__dirname, '../pages/room/index.wxss'), 'utf8')

function ruleBody(selector) {
  const re = new RegExp(selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{([^}]*)\\}')
  const m = wxss.match(re)
  return m ? m[1] : null
}

test('wxss：.players-row 不换行 + min-width:100%（4 人时撑满容器）', function () {
  const body = ruleBody('.players-row')
  ok(body, '未找到 .players-row')
  ok(/flex-wrap:\s*nowrap/.test(body), '缺 flex-wrap: nowrap')
  ok(/min-width:\s*100%/.test(body), '缺 min-width: 100%')
})

test('wxss：.player-col 有 min-width:130rpx（防止被压扁）', function () {
  const body = ruleBody('.player-col')
  ok(body, '未找到 .player-col')
  ok(/min-width:\s*130rpx/.test(body), '缺 min-width: 130rpx')
})

test('wxss：.yakuman-dot-row / .yakuman-dot-col 同口径（与分数列对齐）', function () {
  const row = ruleBody('.yakuman-dot-row')
  const col = ruleBody('.yakuman-dot-col')
  ok(/min-width:\s*100%/.test(row), '红点行缺 min-width: 100%')
  ok(/min-width:\s*130rpx/.test(col), '红点列缺 min-width: 130rpx')
})

test('wxss：滚动容器占满宽度', function () {
  const body = ruleBody('.players-scroll')
  ok(body, '未找到 .players-scroll')
  ok(/width:\s*100%/.test(body), '缺 width: 100%')
})

// ---------- 汇总 ----------
console.log('\n' + (failed === 0 ? '✅ 全部通过' : '❌ 存在失败用例') + '：' + passed + ' 通过 / ' + failed + ' 失败\n')
process.exit(failed === 0 ? 0 : 1)
