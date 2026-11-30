"use strict";

Page({
  data: {
    isAdmin: false,
    // 成就列表
    achievementOptions: [],
    achievementIndex: -1,
    selectedAchievement: null,
    // 排名列表（授予对象）
    rankingList: [],
    rankingLoading: true,
    selectedUserIdx: -1,
    selectedUser: null,
    // 昵称模糊搜索
    searchKeyword: '',
    searchLoading: false,
    searchResults: [],
    showSearchResults: false,
    searchTimer: null,
    // 授予时间
    grantDate: '',
    today: '',
    // 提交
    canSubmit: false,
    submitResult: null,
  },

  onLoad(options) {
    var app = getApp();
    var user = app.getCurrentUser ? app.getCurrentUser() : null;
    var isAdmin = !!(user && user.isAdmin);
    this.setData({ isAdmin });

    // 默认日期今天
    var today = this._formatDate(new Date());
    this.setData({ today: today, grantDate: today });

    // 支持从 URL 参数预选成就（从成就库跳转过来）
    var preselectAchId = options && options.achievementId;

    if (isAdmin) {
      this._loadAchievements(preselectAchId);
      this._loadRanking();
    }
  },

  // ───────── 加载成就列表 ─────────
  async _loadAchievements(preselectAchId) {
    try {
      var res = await wx.cloud.callFunction({ name: 'getAllAchievements' });
      var result = res.result;
      if (result && result.success) {
        var list = (result.data || []).map(function (a) {
          return {
            _id: a._id,
            label: a.icon + ' ' + a.name,
            icon: a.icon,
            name: a.name,
            desc: a.desc,
            type: a.type,
            difficulty: a.difficulty,
          };
        });
        this.setData({ achievementOptions: list });

        // 预选成就
        if (preselectAchId) {
          var idx = list.findIndex(function (a) { return a._id === preselectAchId; });
          if (idx >= 0) {
            this.setData({
              achievementIndex: idx,
              selectedAchievement: list[idx],
            });
            this._checkCanSubmit();
          }
        }
      }
    } catch (err) {
      console.error('[adminGrant] load achievements failed', err);
      wx.showToast({ title: '加载成就失败', icon: 'none' });
    }
  },

  // ───────── 加载排名（授予对象） ─────────
  async _loadRanking() {
    this.setData({ rankingLoading: true });
    try {
      var res = await wx.cloud.callFunction({
        name: 'getRanking',
        data: {
          mode: 'comprehensive',
          startDate: '',
          endDate: '',
        },
      });
      var result = res.result;
      if (result && result.success) {
        var list = (result.data && result.data.list) || [];
        this.setData({ rankingList: list, rankingLoading: false });
      } else {
        this.setData({ rankingList: [], rankingLoading: false });
      }
    } catch (err) {
      console.error('[adminGrant] load ranking failed', err);
      this.setData({ rankingList: [], rankingLoading: false });
      wx.showToast({ title: '加载排名失败', icon: 'none' });
    }
  },

  // ───────── 选择成就 ─────────
  onAchievementChange(e) {
    var idx = parseInt(e.detail.value);
    var ach = this.data.achievementOptions[idx] || null;
    this.setData({
      achievementIndex: idx,
      selectedAchievement: ach,
    });
    this._checkCanSubmit();
  },

  // ───────── 昵称搜索 ─────────
  onSearchInput(e) {
    var keyword = e.detail.value || '';
    this.setData({ searchKeyword: keyword });

    if (this.data.searchTimer) {
      clearTimeout(this.data.searchTimer);
    }

    if (!keyword.trim()) {
      this.setData({
        searchResults: [],
        showSearchResults: false,
        searchLoading: false,
      });
      return;
    }

    var timer = setTimeout(function () {
      this._doSearchUsers(keyword.trim());
    }.bind(this), 300);
    this.setData({ searchTimer: timer });
  },

  async _doSearchUsers(keyword) {
    if (!keyword) return;
    this.setData({ searchLoading: true, showSearchResults: true });
    try {
      var res = await wx.cloud.callFunction({
        name: 'searchUsersByNickname',
        data: { keyword: keyword, limit: 20 },
      });
      var result = res.result || {};
      if (result.success) {
        this.setData({
          searchResults: result.data && result.data.users ? result.data.users : [],
          searchLoading: false,
        });
      } else {
        this.setData({
          searchResults: [],
          searchLoading: false,
        });
        wx.showToast({ title: result.message || '搜索失败', icon: 'none' });
      }
    } catch (err) {
      console.error('[adminGrant] search users failed', err);
      this.setData({ searchResults: [], searchLoading: false });
      wx.showToast({ title: '搜索失败', icon: 'none' });
    }
  },

  onClearSearch() {
    if (this.data.searchTimer) {
      clearTimeout(this.data.searchTimer);
    }
    this.setData({
      searchKeyword: '',
      searchResults: [],
      showSearchResults: false,
      searchLoading: false,
      searchTimer: null,
    });
  },

  onSelectSearchedUser(e) {
    var idx = e.currentTarget.dataset.index;
    var user = this.data.searchResults[idx];
    if (!user) return;
    this.setData({
      selectedUserIdx: -1,
      selectedUser: user,
      searchKeyword: user.nickname,
      searchResults: [],
      showSearchResults: false,
    });
    this._checkCanSubmit();
  },

  // ───────── 选择用户（从排名列表） ─────────
  onSelectUser(e) {
    var idx = e.currentTarget.dataset.index;
    var user = this.data.rankingList[idx] || null;
    this.setData({
      selectedUserIdx: idx,
      selectedUser: user,
    });
    this._checkCanSubmit();
  },

  // ───────── 选择日期 ─────────
  onDateChange(e) {
    this.setData({ grantDate: e.detail.value });
  },

  // ───────── 提交授予 ─────────
  async onSubmit() {
    if (!this.data.canSubmit) return;

    var ach = this.data.selectedAchievement;
    var user = this.data.selectedUser;
    var date = this.data.grantDate;

    wx.showLoading({ title: '授予中…' });

    try {
      var res = await wx.cloud.callFunction({
        name: 'grantAchievementToUser',
        data: {
          userId: user.userId,
          nickname: user.nickname,
          achievementId: ach._id,
          earnedAt: date, // 传日期字符串，云函数转成时间戳
        },
      });

      wx.hideLoading();

      var result = res.result;
      if (result && result.success) {
        this.setData({
          submitResult: { ok: true, message: '✅ 授予成功！' + user.nickname + ' 获得『' + ach.name + '』' },
        });
        // 重置选择
        this.setData({ achievementIndex: -1, selectedAchievement: null, selectedUserIdx: -1, selectedUser: null });
        this._checkCanSubmit();
      } else {
        this.setData({
          submitResult: { ok: false, message: '❌ 授予失败：' + (result ? result.message : '未知错误') },
        });
      }
    } catch (err) {
      wx.hideLoading();
      console.error('[adminGrant] submit failed', err);
      this.setData({
        submitResult: { ok: false, message: '❌ 请求失败：' + (err.message || '网络错误') },
      });
    }
  },

  _checkCanSubmit() {
    var ok = !!(
      this.data.selectedAchievement &&
      this.data.selectedUser &&
      this.data.grantDate
    );
    this.setData({ canSubmit: ok });
  },

  _formatDate(d) {
    var y = d.getFullYear();
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
  },

  onBack() {
    wx.navigateBack();
  },
});
