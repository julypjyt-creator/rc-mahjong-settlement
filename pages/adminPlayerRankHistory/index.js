"use strict";

Page({
  data: {
    isAdmin: false,
    keyword: '',
    loading: false,
    hasSearched: false,
    errorMsg: '',
    result: {
      user: null,
      totalGames: 0,
      rankCount: { 1: 0, 2: 0, 3: 0, 4: 0 },
      maxNo1Streak: 0,
      currentNo1Streak: 0,
      no1Streaks: [],
      ranks: [],
    },
  },

  onLoad() {
    // 该功能对所有用户开放，不再做管理员权限拦截
  },

  onKeywordInput(e) {
    this.setData({ keyword: e.detail.value });
  },

  onClearKeyword() {
    this.setData({
      keyword: '',
      hasSearched: false,
      errorMsg: '',
      result: {
        user: null,
        totalGames: 0,
        rankCount: { 1: 0, 2: 0, 3: 0, 4: 0 },
        maxNo1Streak: 0,
        currentNo1Streak: 0,
        no1Streaks: [],
        ranks: [],
      },
    });
  },

  async onSearch() {
    var keyword = (this.data.keyword || '').trim();
    if (!keyword) {
      wx.showToast({ title: '请输入昵称', icon: 'none' });
      return;
    }

    this.setData({ loading: true, hasSearched: true, errorMsg: '' });

    try {
      var res = await wx.cloud.callFunction({
        name: 'getPlayerRecentRanks',
        data: { nickname: keyword, limit: 20 },
      });
      var result = res.result || {};

      if (result.success) {
        // 格式化时间文本
        var ranks = (result.ranks || []).map(function (r) {
          var ts = r.confirmedAt || r.createdAt;
          r._timeText = ts ? this._formatDateTime(new Date(ts)) : '-';
          return r;
        }.bind(this));

        this.setData({
          result: {
            user: result.user || null,
            totalGames: result.totalGames || 0,
            rankCount: result.rankCount || { 1: 0, 2: 0, 3: 0, 4: 0 },
            maxNo1Streak: result.maxNo1Streak || 0,
            currentNo1Streak: result.currentNo1Streak || 0,
            no1Streaks: result.no1Streaks || [],
            ranks: ranks,
          },
        });
      } else {
        this.setData({
          errorMsg: result.message || '查询失败',
          result: {
            user: null,
            totalGames: 0,
            rankCount: { 1: 0, 2: 0, 3: 0, 4: 0 },
            maxNo1Streak: 0,
            currentNo1Streak: 0,
            no1Streaks: [],
            ranks: [],
          },
        });
      }
    } catch (err) {
      console.error('[adminPlayerRankHistory] search failed', err);
      this.setData({ errorMsg: err.message || '请求失败' });
    } finally {
      this.setData({ loading: false });
    }
  },

  _formatDateTime(d) {
    var y = d.getFullYear();
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    var h = String(d.getHours()).padStart(2, '0');
    var min = String(d.getMinutes()).padStart(2, '0');
    return y + '-' + m + '-' + day + ' ' + h + ':' + min;
  },
});
