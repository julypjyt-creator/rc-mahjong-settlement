const App = getApp()

Component({
  properties: {
    src: { type: String, value: '' },
    size: { type: Number, value: 80 },
    fallback: { type: String, value: '' },
    placeholderBg: { type: String, value: '' },
    placeholderFontSize: { type: Number, value: 0 },
    // 头像框 ID（从 avatar_frames 集合中获取样式）
    avatarFrameId: { type: String, value: '' },
    // 也可直接传入样式覆盖
    frameStyle: { type: Object, value: null },
  },

  data: {
    imgError: false,
    _frameStyle: null,
  },

  lifetimes: {
    attached() {
      this._resolveFrame()
    },
  },

  observers: {
    'avatarFrameId'() {
      this._resolveFrame()
    },
  },

  methods: {
    _resolveFrame() {
      // 优先使用直接传入的 frameStyle
      if (this.properties.frameStyle) {
        this.setData({ _frameStyle: this.properties.frameStyle })
        return
      }
      const fid = this.properties.avatarFrameId
      if (!fid) {
        this.setData({ _frameStyle: null })
        return
      }
      const app = getApp()
      const framesMap = app.globalData.avatarFramesMap
      if (framesMap && framesMap[fid]) {
        this.setData({ _frameStyle: framesMap[fid].imageStyle || framesMap[fid] })
      } else {
        this.setData({ _frameStyle: null })
      }
    },

    onImgError() {
      this.setData({ imgError: true })
    },
  },
})
