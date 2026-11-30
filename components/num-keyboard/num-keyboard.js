Component({
  properties: {
    /**
     * 当前值（字符串），由父页面通过 this.setData 传入
     */
    value: {
      type: String,
      value: ''
    },
    /**
     * 深色主题（特殊房间用）
     */
    dark: {
      type: Boolean,
      value: false
    }
  },

  data: {
    show: false   // 键盘是否显示
  },

  methods: {
    /**
     * 打开键盘
     */
    open() {
      this.setData({ show: true })
    },

    /**
     * 关闭键盘
     */
    close() {
      this.setData({ show: false })
    },

    /**
     * 点击遮罩层 → 关闭键盘
     */
    onMaskTap() {
      this.close()
      this.triggerEvent('close')
    },

    /**
     * 阻止冒泡（点击面板本身不关闭）
     */
    noop() {},

    /**
     * 核心：处理每个按键
     */
    onKeyTap(e) {
      const key = e.currentTarget.dataset.val
      let val = this.data.value || ''

      if (key === 'DEL') {
        // 删除最后一位
        val = val.slice(0, -1)
      } else if (key === 'SIGN') {
        // 切换正负号
        if (!val || val === '0') return
        if (val[0] === '-') {
          val = val.slice(1)
        } else {
          val = '-' + val
        }
      } else {
        // 数字键：防止超长
        if (val.length >= 8) return
        // 首位 0 自动替换（负号后面除外）
        if (val === '0') val = key
        else if (val === '-0') val = '-' + key
        else val += key
      }

      // 同时更新组件内部和通知父页面
      this.setData({ value: val })
      this.triggerEvent('input', { value: val })
    },

    /**
     * 父页面通过 this.selectComponent 调用此方法获取当前值
     */
    getValue() {
      return this.data.value || ''
    }
  }
})
