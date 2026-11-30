const auth_1 = require('../../services/auth')
const { bindContentPageTheme } = require('../../utils/homeTheme')

Page({
  data: {
    homeTheme: 'classic',
    loading: true,
    frames: [],
    currentFrameId: '',
    currentFrameName: '',
    userAvatar: '',
    userNickname: '',
  },

  async onLoad() {
    const app = getApp()
    const user = app.getCurrentUser()
    if (user) {
      this.setData({
        currentFrameId: user.avatarFrameId || '',
        userAvatar: user.avatarUrl || '',
        userNickname: (user.nickname || '')[0] || '',
      })
    }
    await this.loadFrames()
  },

  async onShow() {
    bindContentPageTheme(this, wx)
    // 从其他页面返回时刷新选中状态
    const app = getApp()
    const user = app.getCurrentUser()
    if (user) {
      this.setData({
        currentFrameId: user.avatarFrameId || '',
        userAvatar: user.avatarUrl || '',
      })
    }
  },

  async loadFrames() {
    this.setData({ loading: true })
    try {
      const res = await wx.cloud.callFunction({ name: 'getAvatarFrames' })
      const result = res.result
      if (result && result.success) {
        const frames = result.data.frames || []
        // 找到当前选中框的名字
        let currentFrameName = ''
        if (this.data.currentFrameId) {
          const found = frames.find(f => f._id === this.data.currentFrameId)
          if (found) currentFrameName = found.name
        }
        this.setData({ frames, currentFrameName, loading: false })
      } else {
        this.setData({ loading: false })
      }
    } catch (err) {
      console.error('[avatar-frames] load failed:', err)
      this.setData({ loading: false })
    }
  },

  async onSelectFrame(e) {
    const frameId = e.currentTarget.dataset.id || ''  // 空串 = 取消选择
    const app = getApp()
    const user = app.getCurrentUser()
    if (!user) {
      wx.showToast({ title: '请先登录', icon: 'none' })
      return
    }

    wx.showLoading({ title: '保存中...' })
    try {
      const res = await wx.cloud.callFunction({
        name: 'updateProfile',
        data: {
          userId: user.id,
          avatarFrameId: frameId,   // 传空串则清空
        },
      })
      const result = res.result
      if (result && result.success) {
        // 更新本地用户缓存
        const updatedUser = Object.assign({}, user, { avatarFrameId: frameId })
        app.setCurrentUser(updatedUser)
        // 同时更新全局头像框缓存（如果已加载）
        if (app.globalData.avatarFramesMap) {
          // 无需操作，下次读取时自动取最新 avatarFrameId
        }
        this.setData({
          currentFrameId: frameId,
          currentFrameName: frameId
            ? (this.data.frames.find(f => f._id === frameId) || {}).name || ''
            : '',
        })
        wx.hideLoading()
        wx.showToast({ title: '已保存', icon: 'success' })
      } else {
        wx.hideLoading()
        wx.showToast({ title: (result && result.message) || '保存失败', icon: 'none' })
      }
    } catch (err) {
      console.error('[avatar-frames] save failed:', err)
      wx.hideLoading()
      wx.showToast({ title: '网络错误', icon: 'none' })
    }
  },
})
