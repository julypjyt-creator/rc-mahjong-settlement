"use strict";

Page({
  data: {
    isAdmin: false,
    // 排名列表（选择派发对象）
    rankingList: [],
    rankingLoading: true,
    // 多选：selectedMap = { [userId]: userObj }
    selectedMap: {},
    selectedCount: 0,
    // 昵称模糊搜索
    searchKeyword: '',
    searchLoading: false,
    searchResults: [],
    showSearchResults: false,
    searchTimer: null,
    // 派发参数
    grantAmount: '',
    grantReason: '',
    // 提交
    canSubmit: false,
    submitResult: null,
    // ── 全员配额管理 ──
    quotaList: [],
    quotaLoading: false,
    quotaSearchKey: '',
    filteredQuotaList: [],
    showQuotaSection: false,
    // ── 派发记录 ──
    showHistorySection: false,
    historyLoading: false,
    historyList: [],
    filteredHistoryList: [],
    historySearchKey: '',
    historyTotal: 0,
    historyTotalAmount: 0,
    historyUniqueUsers: 0,
  },

  onLoad() {
    var app = getApp();
    var user = app.getCurrentUser ? app.getCurrentUser() : null;
    var isAdmin = !!(user && user.isAdmin);
    this.setData({ isAdmin });

    if (isAdmin) {
      this._loadRanking();
    }
  },

  // ───────── 加载排名（选择对象） ─────────
  async _loadRanking() {
    this.setData({ rankingLoading: true });
    try {
      var res = await wx.cloud.callFunction({
        name: 'getRanking',
        data: { mode: 'comprehensive', startDate: '', endDate: '' },
      });
      var result = res.result;
      if (result && result.success) {
        var list = (result.data && result.data.list) || [];
        this.setData({ rankingList: list, rankingLoading: false });
      } else {
        this.setData({ rankingList: [], rankingLoading: false });
      }
    } catch (err) {
      console.error('[grantTileDraws] load ranking failed', err);
      this.setData({ rankingList: [], rankingLoading: false });
    }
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
        this.setData({ searchResults: [], searchLoading: false });
      }
    } catch (err) {
      console.error('[grantTileDraws] search failed', err);
      this.setData({ searchResults: [], searchLoading: false });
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

  // ───────── 多选：搜索结果点击 ─────────
  onSelectSearchedUser(e) {
    var idx = e.currentTarget.dataset.index;
    var user = this.data.searchResults[idx];
    if (!user) return;
    this._toggleSelect(user);
    // 清空搜索框，方便继续搜下一个
    this.setData({
      searchKeyword: '',
      searchResults: [],
      showSearchResults: false,
    });
  },

  // ───────── 多选：排名列表点击 ─────────
  onSelectUser(e) {
    var idx = e.currentTarget.dataset.index;
    var user = this.data.rankingList[idx];
    if (!user) return;
    this._toggleSelect(user);
  },

  // ───────── 多选：toggle ─────────
  _toggleSelect(user) {
    var map = Object.assign({}, this.data.selectedMap);
    if (map[user.userId]) {
      delete map[user.userId];
    } else {
      map[user.userId] = {
        userId: user.userId,
        nickname: user.nickname,
        avatarUrl: user.avatarUrl || '',
      };
    }
    var count = Object.keys(map).length;
    this.setData({
      selectedMap: map,
      selectedCount: count,
    });
    this._checkCanSubmit();
  },

  // ───────── 多选：从已选列表移除 ─────────
  onRemoveSelected(e) {
    var uid = e.currentTarget.dataset.uid;
    var map = Object.assign({}, this.data.selectedMap);
    delete map[uid];
    var count = Object.keys(map).length;
    this.setData({
      selectedMap: map,
      selectedCount: count,
    });
    this._checkCanSubmit();
  },

  // ───────── 多选：全选/取消全选（排名列表） ─────────
  onToggleSelectAll() {
    var list = this.data.rankingList;
    if (!list || list.length === 0) return;
    var map = Object.assign({}, this.data.selectedMap);
    // 判断是否已全部选中
    var allSelected = list.every(function (u) { return !!map[u.userId]; });
    if (allSelected) {
      // 取消全选 — 移除排名列表中的用户
      list.forEach(function (u) { delete map[u.userId]; });
    } else {
      // 全选 — 补充排名列表中未选的
      list.forEach(function (u) {
        if (!map[u.userId]) {
          map[u.userId] = {
            userId: u.userId,
            nickname: u.nickname,
            avatarUrl: u.avatarUrl || '',
          };
        }
      });
    }
    var count = Object.keys(map).length;
    this.setData({ selectedMap: map, selectedCount: count });
    this._checkCanSubmit();
  },

  // ───────── 多选：清空全部 ─────────
  onClearAllSelected() {
    this.setData({
      selectedMap: {},
      selectedCount: 0,
    });
    this._checkCanSubmit();
  },

  // ───────── 派发参数 ─────────
  onAmountInput(e) {
    this.setData({ grantAmount: e.detail.value });
    this._checkCanSubmit();
  },

  onReasonInput(e) {
    this.setData({ grantReason: e.detail.value });
  },

  // ───────── 提交派发（批量） ─────────
  async onSubmit() {
    if (!this.data.canSubmit) return;

    var map = this.data.selectedMap;
    var users = Object.keys(map).map(function (uid) {
      return { userId: uid, nickname: map[uid].nickname };
    });
    var amount = parseInt(this.data.grantAmount, 10);
    var reason = this.data.grantReason || '';

    wx.showLoading({ title: '派发中…' });

    try {
      var res = await wx.cloud.callFunction({
        name: 'grantTileDraws',
        data: {
          action: 'grant',
          users: users,
          amount: amount,
          reason: reason,
        },
      });

      wx.hideLoading();

      var result = res.result;
      if (result && result.success) {
        this.setData({
          submitResult: { ok: true, message: '✅ ' + result.message },
        });
        // 清空已选和输入
        this.setData({
          selectedMap: {},
          selectedCount: 0,
          grantAmount: '',
          grantReason: '',
        });
        this._checkCanSubmit();
        // 如果配额区已展开，刷新
        if (this.data.showQuotaSection) {
          this._loadQuotaList();
        }
      } else {
        this.setData({
          submitResult: { ok: false, message: '❌ 派发失败：' + (result ? result.message : '未知错误') },
        });
      }
    } catch (err) {
      wx.hideLoading();
      console.error('[grantTileDraws] submit failed', err);
      this.setData({
        submitResult: { ok: false, message: '❌ 请求失败：' + (err.message || '网络错误') },
      });
    }
  },

  _checkCanSubmit() {
    var amt = parseInt(this.data.grantAmount, 10);
    var ok = !!(this.data.selectedCount > 0 && amt > 0);
    this.setData({ canSubmit: ok });
  },

  // ═══════════ 全员配额管理 ═══════════

  onToggleQuotaSection() {
    var show = !this.data.showQuotaSection;
    this.setData({ showQuotaSection: show });
    if (show && this.data.quotaList.length === 0) {
      this._loadQuotaList();
    }
  },

  async _loadQuotaList() {
    this.setData({ quotaLoading: true });
    try {
      var res = await wx.cloud.callFunction({
        name: 'grantTileDraws',
        data: { action: 'list' },
      });
      var result = res.result;
      if (result && result.success) {
        var list = (result.data && result.data.list) || [];
        this.setData({
          quotaList: list,
          filteredQuotaList: list,
          quotaLoading: false,
        });
      } else {
        this.setData({ quotaList: [], filteredQuotaList: [], quotaLoading: false });
        wx.showToast({ title: (result && result.message) || '加载失败', icon: 'none' });
      }
    } catch (err) {
      console.error('[loadQuotaList] error', err);
      this.setData({ quotaList: [], filteredQuotaList: [], quotaLoading: false });
      wx.showToast({ title: '加载失败', icon: 'none' });
    }
  },

  onQuotaSearchInput(e) {
    var key = e.detail.value || '';
    this.setData({ quotaSearchKey: key });
    if (!key.trim()) {
      this.setData({ filteredQuotaList: this.data.quotaList });
      return;
    }
    var filtered = this.data.quotaList.filter(function (item) {
      return item.nickname && item.nickname.indexOf(key.trim()) >= 0;
    });
    this.setData({ filteredQuotaList: filtered });
  },

  async onResetUserQuota(e) {
    var uid = e.currentTarget.dataset.uid;
    var nickname = e.currentTarget.dataset.nickname;
    var self = this;

    wx.showModal({
      title: '确认重置',
      content: '将 "' + nickname + '" 的剩余次数清零？',
      success: async function (res) {
        if (!res.confirm) return;
        wx.showLoading({ title: '重置中…' });
        try {
          var r = await wx.cloud.callFunction({
            name: 'grantTileDraws',
            data: { action: 'reset', userId: uid },
          });
          wx.hideLoading();
          if (r.result && r.result.success) {
            wx.showToast({ title: '已重置', icon: 'success' });
            self._loadQuotaList();
          } else {
            wx.showToast({ title: (r.result && r.result.message) || '重置失败', icon: 'none' });
          }
        } catch (err) {
          wx.hideLoading();
          wx.showToast({ title: '请求失败', icon: 'none' });
        }
      },
    });
  },

  async onResetAllQuota() {
    var self = this;
    wx.showModal({
      title: '⚠️ 危险操作',
      content: '将所有用户的剩余抽牌次数清零，此操作不可撤销！确认继续？',
      confirmColor: '#e74c3c',
      success: async function (res) {
        if (!res.confirm) return;
        wx.showLoading({ title: '批量重置中…' });
        try {
          var r = await wx.cloud.callFunction({
            name: 'grantTileDraws',
            data: { action: 'reset', resetAll: true },
          });
          wx.hideLoading();
          if (r.result && r.result.success) {
            wx.showToast({ title: r.result.message, icon: 'none', duration: 2500 });
            self._loadQuotaList();
          } else {
            wx.showToast({ title: (r.result && r.result.message) || '重置失败', icon: 'none' });
          }
        } catch (err) {
          wx.hideLoading();
          wx.showToast({ title: '请求失败', icon: 'none' });
        }
      },
    });
  },

  onBack() {
    wx.navigateBack();
  },

  // ═══════════ 派发记录 ═══════════

  onToggleHistorySection() {
    var show = !this.data.showHistorySection;
    this.setData({ showHistorySection: show });
    if (show && this.data.historyList.length === 0) {
      this._loadHistory();
    }
  },

  async _loadHistory() {
    this.setData({ historyLoading: true });
    try {
      var res = await wx.cloud.callFunction({
        name: 'grantTileDraws',
        data: { action: 'history' },
      });
      var result = res.result;
      if (result && result.success) {
        var data = result.data || {};
        var entries = data.entries || [];
        // 格式化时间
        entries = entries.map(function (e) {
          var d = new Date(e.grantedAt);
          var pad = function (n) { return n < 10 ? '0' + n : '' + n; };
          e.grantedAtStr = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
            ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
          return e;
        });
        var userIds = {};
        entries.forEach(function (e) { userIds[e.userId] = true; });
        this.setData({
          historyList: entries,
          filteredHistoryList: entries,
          historyLoading: false,
          historyTotal: entries.length,
          historyTotalAmount: data.totalAmount || 0,
          historyUniqueUsers: Object.keys(userIds).length,
        });
      } else {
        this.setData({
          historyList: [],
          filteredHistoryList: [],
          historyLoading: false,
          historyTotal: 0,
          historyTotalAmount: 0,
          historyUniqueUsers: 0,
        });
        wx.showToast({ title: (result && result.message) || '加载失败', icon: 'none' });
      }
    } catch (err) {
      console.error('[loadHistory] error', err);
      this.setData({ historyList: [], filteredHistoryList: [], historyLoading: false });
      wx.showToast({ title: '加载失败', icon: 'none' });
    }
  },

  onHistorySearchInput(e) {
    var key = (e.detail.value || '').trim().toLowerCase();
    this.setData({ historySearchKey: e.detail.value });
    if (!key) {
      this.setData({ filteredHistoryList: this.data.historyList });
      return;
    }
    var filtered = this.data.historyList.filter(function (item) {
      var name = (item.nickname || '').toLowerCase();
      var reason = (item.reason || '').toLowerCase();
      return name.indexOf(key) >= 0 || reason.indexOf(key) >= 0;
    });
    this.setData({ filteredHistoryList: filtered });
  },
});
