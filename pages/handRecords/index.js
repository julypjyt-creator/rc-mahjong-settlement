const { bindContentPageTheme } = require('../../utils/homeTheme');

Page({
  data: {
    homeTheme: 'classic',
    loading: true,
    submissions: [],
    totalCount: 0,
    pendingCount: 0,
    approvedCount: 0,
    rejectedCount: 0,
  },

  onLoad() {
    this.loadData();
  },

  onShow() {
    bindContentPageTheme(this, wx);
  },

  onPullDownRefresh() {
    this.loadData().then(() => wx.stopPullDownRefresh());
  },

  async loadData() {
    this.setData({ loading: true });
    try {
      var res = await wx.cloud.callFunction({
        name: 'getHandSubmissions',
        data: {},
      });
      if (res.result && res.result.success) {
        var r = res.result;
        var subs = r.submissions.map(function(s) {
          var tilesStr = s.tiles.map(function(t) {
            return t.emoji + '\u00d7' + t.count;
          }).join(' ');
          return Object.assign({}, s, { tilesStr: tilesStr });
        });
        this.setData({
          submissions: subs,
          totalCount: r.totalCount,
          pendingCount: r.pendingCount,
          approvedCount: r.approvedCount,
          rejectedCount: r.rejectedCount,
          loading: false,
        });
      } else {
        console.error('[handRecords] failed:', res.result);
        this.setData({ loading: false });
        wx.showToast({ title: '加载失败', icon: 'none' });
      }
    } catch (err) {
      console.error('[handRecords] error:', err);
      this.setData({ loading: false });
      wx.showToast({ title: '加载失败', icon: 'none' });
    }
  },

  onBack() {
    wx.navigateBack();
  },
});
