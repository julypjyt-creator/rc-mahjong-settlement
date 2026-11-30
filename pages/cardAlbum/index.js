/**
 * 卡牌收集（卡册）
 * 一个页面三种状态：锁屏 → 卡册 → 卡牌详情浮层
 * 做成单页而不是「密码页 + 卡册页」，是因为返回键会直接退出页面，绕不过密码门
 */
const { waitForLogin } = require('../../services/auth')

const TOKEN_KEY = 'cardAlbumToken'
const STAT_CACHE_KEY = 'cardStatCache'

Page({
  data: {
    // 状态
    booting: true, // 首帧：判断本地 token 中
    unlocked: false,
    loading: false,

    // 锁屏
    keys: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'],
    dots: [0, 1, 2, 3],
    pwdLen: 0,
    lockErr: '',
    shake: false,
    checking: false,

    // 卡册
    volume: 'VOL.01',
    totalTypes: 36,
    totalOwned: 0,
    percent: 0,
    rarityStat: [],
    cards: [],
    showCards: [],
    filter: 'all',
    cols: 2,
    filters: [
      { key: 'all', label: '全部' },
      { key: 'miss', label: '未收录' },
      { key: 'SSR', label: 'SSR' },
      { key: 'SR', label: 'SR' },
      { key: 'R', label: 'R' }
    ],

    // 详情
    detail: null,

    // 管理员派发（连点 VOL 三次打开）
    isAdmin: false,
    volTaps: 0,
    adminOpen: false,
    adminNo: '',
    granting: false
  },

  onLoad() {
    this._pwd = ''
    // 密码每次进入都要重输：token 只活在当前页面实例里，退出页面即失效
    this._token = ''

    // 清掉旧版本可能残留的免密凭证
    try {
      wx.removeStorageSync(TOKEN_KEY)
    } catch (e) {
      console.warn('[cardAlbum] clear legacy token failed:', e)
    }

    const app = getApp()
    const user = app && app.getCurrentUser ? app.getCurrentUser() : null
    this.setData({ isAdmin: !!(user && user.isAdmin), booting: false })
  },

  onUnload() {
    // 离开页面顺手把统计写回缓存，首页入口用
    this.cacheStat()
  },

  /* ================= 密码门 ================= */

  onKey(e) {
    const k = e.currentTarget.dataset.k
    if (this.data.checking) return
    if (k === '') return

    if (k === 'del') {
      this._pwd = this._pwd.slice(0, -1)
      this.setData({ pwdLen: this._pwd.length, lockErr: '' })
      return
    }

    if (this._pwd.length >= 4) return
    this._pwd += k
    this.setData({ pwdLen: this._pwd.length, lockErr: '' })

    if (this._pwd.length === 4) {
      const self = this
      setTimeout(function () {
        self.submitCode()
      }, 120)
    }
  },

  async submitCode() {
    const code = this._pwd
    if (code.length !== 4) return
    this.setData({ checking: true })

    try {
      const res = await wx.cloud.callFunction({
        name: 'verifyCardAlbumCode',
        data: { code: code }
      })
      const result = res.result || {}

      if (result.success && result.token) {
        this._token = result.token
        wx.vibrateShort && wx.vibrateShort({ type: 'light' })
        this._pwd = ''
        this.setData({ unlocked: true, pwdLen: 0, checking: false })
        this.loadCollection(result.token)
      } else {
        this.failPwd(result.message || '密码错误')
      }
    } catch (err) {
      console.error('[cardAlbum] verify failed:', err)
      this.failPwd('校验失败，请重试')
    }
  },

  failPwd(msg) {
    const self = this
    this._pwd = ''
    wx.vibrateShort && wx.vibrateShort({ type: 'heavy' })
    this.setData({ shake: true, lockErr: msg, pwdLen: 0, checking: false })
    setTimeout(function () {
      self.setData({ shake: false })
    }, 450)
  },

  /* ================= 数据 ================= */

  async loadCollection(token) {
    if (!token) {
      token = this._token || ''
    }
    if (!token) {
      // 没有有效凭证就退回锁屏（不静默放行）
      this.setData({ loading: false, unlocked: false })
      return
    }
    this.setData({ loading: true })
    try {
      // 等登录完成（否则 users 里查不到人，会报「用户不存在」）
      if (typeof waitForLogin === 'function') {
        await waitForLogin()
      }
      const res = await wx.cloud.callFunction({
        name: 'getCardCollection',
        data: { token: token }
      })
      const result = res.result || {}
      if (!result.success) {
        this.setData({ loading: false })
        wx.showToast({ title: result.message || '加载失败', icon: 'none' })
        return
      }

      // token 过期：退回锁屏
      if (!result.unlocked) {
        this._token = ''
        this.setData({ loading: false, unlocked: false })
        return
      }

      this.setData({
        loading: false,
        volume: result.volume || 'VOL.01',
        totalTypes: result.totalTypes || 0,
        totalOwned: result.totalOwned || 0,
        percent: result.percent || 0,
        rarityStat: result.rarityStat || [],
        cards: result.cards || []
      })
      this.applyFilter(this.data.filter)
      this.cacheStat()
    } catch (err) {
      console.error('[cardAlbum] loadCollection failed:', err)
      this.setData({ loading: false })
      wx.showToast({ title: '加载失败', icon: 'none' })
    }
  },

  /** 首页入口用的小缓存，避免每次进首页都打云函数 */
  cacheStat() {
    wx.setStorageSync(STAT_CACHE_KEY, {
      owned: this.data.totalOwned,
      total: this.data.totalTypes,
      percent: this.data.percent
    })
  },

  /* ================= 筛选 / 列数 ================= */

  onFilter(e) {
    const key = e.currentTarget.dataset.key
    this.setData({ filter: key })
    this.applyFilter(key)
  },

  applyFilter(key) {
    const all = this.data.cards || []
    let list = all
    if (key === 'miss') {
      list = all.filter(function (c) {
        return !c.owned
      })
    } else if (key !== 'all') {
      list = all.filter(function (c) {
        return c.rarity === key
      })
    }
    this.setData({ showCards: list })
  },

  onToggleCols() {
    this.setData({ cols: this.data.cols === 3 ? 2 : 3 })
  },

  /* ================= 详情 ================= */

  onOpenCard(e) {
    const no = e.currentTarget.dataset.no
    const card = (this.data.cards || []).find(function (c) {
      return c.no === no
    })
    if (!card) return
    if (!card.owned) {
      wx.showToast({ title: '第 ' + no + ' 号还没收录', icon: 'none' })
      return
    }
    card.dateStr = this.formatTs(card.obtainedAt)
    card.indexStr = card.no + ' / ' + this.pad3(this.data.totalTypes)
    this.setData({ detail: Object.assign({}, card) })
  },

  onCloseDetail() {
    this.setData({ detail: null })
  },

  formatTs(ts) {
    if (!ts) return '—'
    const d = new Date(ts + 8 * 3600 * 1000)
    const y = d.getUTCFullYear()
    const m = d.getUTCMonth() + 1
    const day = d.getUTCDate()
    return y + '.' + (m < 10 ? '0' + m : m) + '.' + (day < 10 ? '0' + day : day)
  },

  pad3(n) {
    let s = String(n)
    while (s.length < 3) s = '0' + s
    return s
  },

  onShareAppMessage() {
    const d = this.data.detail
    if (d) {
      return {
        title: d.title + ' · ' + d.sub + '（TABLE LEGENDS VOL.01）',
        path: '/pages/cardAlbum/index'
      }
    }
    return { title: 'TABLE LEGENDS · 卡牌收集', path: '/pages/cardAlbum/index' }
  },

  /* ================= 管理员派发（隐藏） ================= */

  onVolTap() {
    if (!this.data.isAdmin) return
    const taps = this.data.volTaps + 1
    if (taps >= 3) {
      this.setData({ volTaps: 0, adminOpen: !this.data.adminOpen })
    } else {
      this.setData({ volTaps: taps })
    }
  },

  onAdminInput(e) {
    this.setData({ adminNo: e.detail.value })
  },

  async onAdminGrant() {
    const raw = String(this.data.adminNo || '').trim()
    const no = this.pad3(raw)
    if (!/^\d{3}$/.test(no)) {
      wx.showToast({ title: '请输入 3 位卡号，如 008', icon: 'none' })
      return
    }
    this.setData({ granting: true })
    try {
      const res = await wx.cloud.callFunction({
        name: 'grantCard',
        data: { cardNos: [no], source: 'manual' }
      })
      const result = res.result || {}
      this.setData({ granting: false })
      if (result.success) {
        const got = (result.granted || []).length
        wx.showToast({ title: got ? '已发放 No.' + no : '你已经有这张了', icon: 'none' })
        if (got) {
          this.setData({ adminNo: '' })
          this.loadCollection(this._token)
        }
      } else {
        wx.showToast({ title: result.message || '发放失败', icon: 'none' })
      }
    } catch (err) {
      console.error('[cardAlbum] grantCard failed:', err)
      this.setData({ granting: false })
      wx.showToast({ title: '发放失败', icon: 'none' })
    }
  },

  onAdminClose() {
    this.setData({ adminOpen: false })
  }
})
