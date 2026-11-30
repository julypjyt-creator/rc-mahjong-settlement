const { bindContentPageTheme } = require('../../utils/homeTheme')
const MAX_ROOMS = 30
const CN_OFFSET = 8 * 3600 * 1000

function pad2(n) {
  return n < 10 ? '0' + n : '' + n
}

const HOURS = []
const MINUTES = []
for (let i = 0; i < 24; i++) HOURS.push(pad2(i))
for (let i = 0; i < 60; i++) MINUTES.push(pad2(i))

function beijingTodayStr() {
  const d = new Date(Date.now() + CN_OFFSET)
  return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate())
}

function shiftDateStr(dateStr, days) {
  const p = String(dateStr).split('-').map(Number)
  const d = new Date(Date.UTC(p[0], p[1] - 1, p[2]) + days * 86400000)
  return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate())
}

function toTimestamp(dateStr, timeIdx) {
  const p = String(dateStr).split('-').map(Number)
  return Date.UTC(p[0], p[1] - 1, p[2], timeIdx[0] - 8, timeIdx[1], timeIdx[2])
}

function idxToText(idx) {
  return pad2(idx[0]) + ':' + pad2(idx[1]) + ':' + pad2(idx[2])
}

function shortDate(dateStr) {
  const p = String(dateStr).split('-')
  return p.length === 3 ? p[1] + '-' + p[2] : dateStr
}

Page({
  data: {
    homeTheme: 'classic',
    startDate: '',
    startTimeIdx: [0, 0, 0],
    startTimeText: '00:00:00',
    endDate: '',
    endTimeIdx: [23, 59, 59],
    endTimeText: '23:59:59',
    timeColumns: [HOURS, MINUTES, MINUTES],
    quick: 'today',

    rooms: [],
    selectedRoomIds: [],
    allSelected: false,
    allLabel: '全选',
    loadingRooms: false,

    totalFee: '',
    mode: 'hanchan',
    modeTip: '',
    calculating: false,

    result: null,
    resultVisible: false,
    maxRooms: MAX_ROOMS,
  },

  async onLoad() {
    const today = beijingTodayStr()
    this.setData({
      startDate: today,
      endDate: today,
      modeTip: this.buildModeTip('hanchan', 0),
    })

    try {
      const auth = require('../../services/auth')
      if (auth && typeof auth.waitForLogin === 'function') {
        await auth.waitForLogin()
      }
    } catch (err) {
      console.warn('[tableFee] waitForLogin skipped:', err)
    }

    this.loadRooms()
  },

  onShow() {
    bindContentPageTheme(this, wx)
  },

  onBack() {
    wx.navigateBack()
  },

  buildModeTip(mode, count) {
    if (mode === 'time') {
      if (count <= 1) {
        return '只选一个房间时，按时间分摊与按半庄分摊结果一致'
      }
      return '先把总台费按各房间用时占比分到各房间，再在房间内按半庄分摊到人；同一人跨房间金额相加'
    }
    if (count <= 1) {
      return '每个半庄的台费由该局 4 人平摊，再乘以各自参与的局数'
    }
    return '所有选中房间的半庄合并统计，每人按自己参与的总局数占比分摊'
  },

  // ===== 时间区间 =====
  onStartDateChange(e) {
    const date = e.detail.value
    this.setData({ startDate: date, quick: '' }, () => this.loadRooms())
  },

  onEndDateChange(e) {
    const date = e.detail.value
    this.setData({ endDate: date, quick: '' }, () => this.loadRooms())
  },

  onStartTimeChange(e) {
    const idx = e.detail.value
    this.setData({ startTimeIdx: idx, startTimeText: idxToText(idx), quick: '' }, () => this.loadRooms())
  },

  onEndTimeChange(e) {
    const idx = e.detail.value
    this.setData({ endTimeIdx: idx, endTimeText: idxToText(idx), quick: '' }, () => this.loadRooms())
  },

  onQuick(e) {
    const q = e.currentTarget.dataset.q
    const today = beijingTodayStr()
    let startDate = today
    let startTimeIdx = [0, 0, 0]
    let endDate = today
    let endTimeIdx = [23, 59, 59]

    if (q === 'yesterday') {
      startDate = shiftDateStr(today, -1)
      endDate = shiftDateStr(today, -1)
    } else if (q === 'week') {
      startDate = shiftDateStr(today, -6)
    }

    this.setData({
      quick: q,
      startDate: startDate,
      startTimeIdx: startTimeIdx,
      startTimeText: idxToText(startTimeIdx),
      endDate: endDate,
      endTimeIdx: endTimeIdx,
      endTimeText: idxToText(endTimeIdx),
    }, () => this.loadRooms())
  },

  // ===== 房间列表 =====
  /**
   * 依据选中的 roomId 生成房间视图（含 selected 标记、全选按钮文案）
   * 满额判定按 min(房间数, 上限)：房间数超过上限时，选满上限即视为「已全选」
   */
  buildRoomView(rooms, selected) {
    const view = rooms.map(function (r) {
      return Object.assign({}, r, { selected: selected.indexOf(r.roomId) >= 0 })
    })

    const has = view.length > 0
    const capacity = Math.min(view.length, MAX_ROOMS)
    const full = has && selected.length >= capacity

    let label = '全选'
    if (has && full) {
      label = '取消全选'
    } else if (has && view.length > MAX_ROOMS) {
      label = '全选前 ' + MAX_ROOMS + ' 间'
    }

    return {
      rooms: view,
      selectedRoomIds: selected,
      allSelected: full,
      allLabel: label,
    }
  },

  async loadRooms() {
    const startTime = toTimestamp(this.data.startDate, this.data.startTimeIdx)
    const endTime = toTimestamp(this.data.endDate, this.data.endTimeIdx)

    if (startTime > endTime) {
      wx.showToast({ title: '开始时间不能晚于结束时间', icon: 'none' })
      this.setData({ rooms: [], selectedRoomIds: [], allSelected: false, allLabel: '全选', loadingRooms: false })
      return
    }

    this.setData({ loadingRooms: true })

    try {
      const res = await wx.cloud.callFunction({
        name: 'calcTableFee',
        data: { action: 'listRooms', startTime: startTime, endTime: endTime },
      })
      const r = res.result || {}

      if (!r.success) {
        wx.showToast({ title: r.message || '加载失败', icon: 'none' })
        this.setData({ rooms: [], selectedRoomIds: [], allSelected: false, allLabel: '全选', loadingRooms: false })
        return
      }

      const rawRooms = (r.data && r.data.rooms) || []
      const selected = this.data.selectedRoomIds
      const rooms = rawRooms.map(function (room) {
        const members = room.members || []
        return Object.assign({}, room, {
          selected: selected.indexOf(room.roomId) >= 0,
          memberNames: members.map(function (m) { return m.nickname }).join('、'),
        })
      })

      const validIds = rooms.map(function (x) { return x.roomId })
      const keptIds = selected.filter(function (id) { return validIds.indexOf(id) >= 0 })

      const view = this.buildRoomView(rooms, keptIds)
      view.loadingRooms = false
      view.modeTip = this.buildModeTip(this.data.mode, keptIds.length)
      this.setData(view)
    } catch (err) {
      console.error('[tableFee] loadRooms failed:', err)
      wx.showToast({ title: '加载失败', icon: 'none' })
      this.setData({ loadingRooms: false })
    }
  },

  onToggleRoom(e) {
    const id = e.currentTarget.dataset.id
    const selected = this.data.selectedRoomIds.slice()
    const idx = selected.indexOf(id)

    if (idx >= 0) {
      selected.splice(idx, 1)
    } else {
      if (selected.length >= MAX_ROOMS) {
        wx.showToast({ title: '最多选择 ' + MAX_ROOMS + ' 个房间', icon: 'none' })
        return
      }
      selected.push(id)
    }

    const view = this.buildRoomView(this.data.rooms, selected)
    view.modeTip = this.buildModeTip(this.data.mode, selected.length)
    this.setData(view)
  },

  /** 全选 / 取消全选（房间数超过上限时只选前 N 间，并提示） */
  onToggleAll() {
    const rooms = this.data.rooms || []
    if (rooms.length === 0) return

    let picked = []

    if (!this.data.allSelected) {
      const ids = rooms.map(function (r) { return r.roomId })
      picked = ids.length > MAX_ROOMS ? ids.slice(0, MAX_ROOMS) : ids
      if (ids.length > MAX_ROOMS) {
        wx.showToast({
          title: '区间内共 ' + ids.length + ' 间，已选前 ' + MAX_ROOMS + ' 间',
          icon: 'none',
          duration: 2500,
        })
      }
    }

    const view = this.buildRoomView(rooms, picked)
    view.modeTip = this.buildModeTip(this.data.mode, picked.length)
    this.setData(view)
  },

  // ===== 台费与分摊方式 =====
  onFeeInput(e) {
    let v = String(e.detail.value || '').replace(/[^\d.]/g, '')
    const dot = v.indexOf('.')
    if (dot >= 0) {
      v = v.slice(0, dot + 1) + v.slice(dot + 1).replace(/\./g, '').slice(0, 2)
    }
    this.setData({ totalFee: v })
    return v
  },

  onMode(e) {
    const mode = e.currentTarget.dataset.m
    this.setData({
      mode: mode,
      modeTip: this.buildModeTip(mode, this.data.selectedRoomIds.length),
    })
  },

  // ===== 计算 =====
  async onCalc() {
    if (this.data.calculating) return

    const selected = this.data.selectedRoomIds
    if (selected.length === 0) {
      wx.showToast({ title: '请先选择房间', icon: 'none' })
      return
    }

    const fee = Number(this.data.totalFee)
    if (!Number.isFinite(fee) || fee <= 0) {
      wx.showToast({ title: '请输入总台费', icon: 'none' })
      return
    }

    this.setData({ calculating: true })

    try {
      const res = await wx.cloud.callFunction({
        name: 'calcTableFee',
        data: {
          action: 'calc',
          roomIds: selected,
          totalFee: fee,
          mode: this.data.mode,
        },
      })
      const r = res.result || {}

      if (!r.success) {
        wx.showToast({ title: r.message || '计算失败', icon: 'none' })
        this.setData({ calculating: false })
        return
      }

      const d = r.data
      d.totalFeeText = Number(d.totalFee).toFixed(2)
      d.members = (d.members || []).map(function (m) {
        return Object.assign({}, m, {
          amountText: Number(m.amount).toFixed(2),
          detailText: (m.detail || []).map(function (x) {
            return x.code + '房 ' + x.hanchanCount + '局'
          }).join(' · '),
        })
      })
      d.rooms = (d.rooms || []).map(function (room) {
        return Object.assign({}, room, {
          amountText: Number(room.amount).toFixed(2),
        })
      })

      this.setData({ result: d, resultVisible: true, calculating: false })
    } catch (err) {
      console.error('[tableFee] calc failed:', err)
      wx.showToast({ title: '计算失败', icon: 'none' })
      this.setData({ calculating: false })
    }
  },

  onCloseResult() {
    this.setData({ resultVisible: false })
  },

  // ===== 复制 =====
  buildCopyText() {
    const d = this.data.result
    if (!d) return ''

    const lines = []
    lines.push('【台费结算】' + shortDate(this.data.startDate) + ' ' + this.data.startTimeText +
      ' ~ ' + shortDate(this.data.endDate) + ' ' + this.data.endTimeText)
    lines.push('总台费 ¥' + d.totalFeeText + ' ｜ ' + d.modeLabel + ' ｜ ' + d.roomCount +
      ' 个房间 ｜ ' + d.memberCount + ' 人')
    lines.push('')
    lines.push('房间：' + d.rooms.map(function (r) {
      return r.code + '（' + r.hanchanCount + ' 半庄）'
    }).join('、'))
    lines.push('')
    d.members.forEach(function (m) {
      lines.push(m.nickname + '  ¥' + m.amountText)
    })
    lines.push('')
    lines.push('合计 ¥' + d.totalFeeText)

    return lines.join('\n')
  },

  onCopy() {
    const text = this.buildCopyText()
    if (!text) return
    wx.setClipboardData({
      data: text,
      success: function () {
        wx.showToast({ title: '已复制', icon: 'success' })
      },
    })
  },
})
