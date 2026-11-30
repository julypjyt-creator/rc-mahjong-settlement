"use strict";

Page({
  data: {
    isAdmin: false,
    // 成就
    achievementOptions: [],
    achievementIndex: -1,
    selectedAchievement: null,
    // 已获得此成就的人
    earnersList: [],
    displayEarnersList: [],
    earnersLoading: false,
    selectedUserIds: [],
    allSelected: false,
    // 昵称本地筛选
    filterKeyword: '',
    // 收回方式
    revokeMode: 'delete', // delete / set_false / pop
    // 提交
    canSubmit: false,
    submitResult: null,
  },

  onLoad(options) {
    var app = getApp();
    var user = app.getCurrentUser ? app.getCurrentUser() : null;
    var isAdmin = !!(user && user.isAdmin);
    this.setData({ isAdmin });

    if (isAdmin) {
      this._loadAchievements(options && options.achievementId);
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

        if (preselectAchId) {
          var idx = list.findIndex(function (a) { return a._id === preselectAchId; });
          if (idx >= 0) {
            this.setData({
              achievementIndex: idx,
              selectedAchievement: list[idx],
            });
            this._loadEarners(list[idx]._id);
            this._checkCanSubmit();
          }
        }
      }
    } catch (err) {
      console.error('[adminRevoke] load achievements failed', err);
      wx.showToast({ title: '加载成就失败', icon: 'none' });
    }
  },

  // ───────── 加载此成就的获得者 ─────────
  async _loadEarners(achievementId) {
    this.setData({ earnersLoading: true, earnersList: [], selectedUserIds: [], allSelected: false });
    try {
      var res = await wx.cloud.callFunction({
        name: 'getAchievementEarners',
        data: { achievementId: achievementId },
      });
      var result = res.result;
      if (result && result.success) {
        var earners = (result.data && result.data.earners) || [];
        earners = earners.map(function (e) {
          return Object.assign({}, e, { __selected: false });
        });
        this.setData({
          earnersList: earners,
          displayEarnersList: earners,
          earnersLoading: false,
        });
      } else {
        this.setData({ earnersList: [], displayEarnersList: [], earnersLoading: false });
      }
    } catch (err) {
      console.error('[adminRevoke] load earners failed', err);
      this.setData({ earnersList: [], displayEarnersList: [], earnersLoading: false });
    }
  },

  // ───────── 本地昵称筛选 ─────────
  onFilterInput(e) {
    var keyword = (e.detail.value || '').trim().toLowerCase();
    this.setData({ filterKeyword: e.detail.value || '' });
    this._updateDisplayEarners(keyword);
  },

  onClearFilter() {
    this.setData({ filterKeyword: '' });
    this._updateDisplayEarners('');
  },

  _updateDisplayEarners(keyword) {
    var list = this.data.earnersList;
    var displayList = list;
    if (keyword) {
      displayList = list.filter(function (x) {
        var nickname = (x.nickname || '').toLowerCase();
        return nickname.indexOf(keyword) >= 0;
      });
    }
    var selectedSet = new Set(this.data.selectedUserIds);
    var allSelected = displayList.length > 0 && displayList.every(function (x) { return selectedSet.has(x.userId); });
    this.setData({ displayEarnersList: displayList, allSelected: allSelected });
  },

  // ───────── 选择成就 ─────────
  onAchievementChange(e) {
    var idx = parseInt(e.detail.value);
    var ach = this.data.achievementOptions[idx] || null;
    this.setData({
      achievementIndex: idx,
      selectedAchievement: ach,
    });
    if (ach && ach._id) {
      this._loadEarners(ach._id);
    } else {
      this.setData({ earnersList: [], selectedUserIds: [] });
    }
    this._checkCanSubmit();
  },

  // ───────── 勾选/取消单个人 ─────────
  onToggleUser(e) {
    var uid = e.currentTarget.dataset.userId;
    var list = this.data.earnersList.slice();
    var selectedSet = new Set(this.data.selectedUserIds);
    var idx = list.findIndex(function (x) { return x.userId === uid; });
    if (idx < 0) return;
    if (selectedSet.has(uid)) {
      selectedSet.delete(uid);
      list[idx].__selected = false;
    } else {
      selectedSet.add(uid);
      list[idx].__selected = true;
    }
    this.setData({
      earnersList: list,
      selectedUserIds: Array.from(selectedSet),
      allSelected: selectedSet.size === this.data.displayEarnersList.length && this.data.displayEarnersList.length > 0,
    });
    this._checkCanSubmit();
  },

  // ───────── 全选/取消全选（针对当前展示列表） ─────────
  onToggleAll() {
    var fullList = this.data.earnersList.slice();
    var displayList = this.data.displayEarnersList;
    var all = !this.data.allSelected;
    var selectedSet = new Set(this.data.selectedUserIds);

    displayList.forEach(function (x) {
      var idx = fullList.findIndex(function (item) { return item.userId === x.userId; });
      if (idx < 0) return;
      fullList[idx].__selected = all;
      if (all) selectedSet.add(x.userId);
      else selectedSet.delete(x.userId);
    });

    this.setData({
      earnersList: fullList,
      allSelected: all,
      selectedUserIds: Array.from(selectedSet),
    });
    this._checkCanSubmit();
  },

  // ───────── 选择收回方式 ─────────
  onSelectMode(e) {
    var mode = e.currentTarget.dataset.mode;
    this.setData({ revokeMode: mode });
  },

  // ───────── 提交收回 ─────────
  async onSubmit() {
    if (!this.data.canSubmit) return;
    var ach = this.data.selectedAchievement;
    var mode = this.data.revokeMode;
    var userIds = this.data.selectedUserIds.slice();

    wx.showLoading({ title: '收回中…' });

    var successCount = 0;
    var failCount = 0;
    var messages = [];

    for (var i = 0; i < userIds.length; i++) {
      var uid = userIds[i];
      try {
        var res = await wx.cloud.callFunction({
          name: 'revokeAchievementFromUser',
          data: {
            userId: uid,
            achievementId: ach._id,
            mode: mode,
          },
        });
        var r = res.result;
        if (r && r.success) {
          successCount++;
        } else {
          failCount++;
          messages.push(r && r.message);
        }
      } catch (err) {
        failCount++;
        messages.push(err.message);
      }
    }

    wx.hideLoading();

    var msg = '✅ 收回完成：成功 ' + successCount + ' 人';
    if (failCount > 0) msg += '，失败 ' + failCount + ' 人';
    this.setData({
      submitResult: {
        ok: failCount === 0,
        message: msg,
      },
    });

    // 重新加载获得者列表
    this._loadEarners(ach._id);
    this.setData({ selectedUserIds: [], allSelected: false });
    this._checkCanSubmit();
  },

  _checkCanSubmit() {
    var ok = !!(
      this.data.selectedAchievement &&
      this.data.selectedUserIds.length > 0
    );
    this.setData({ canSubmit: ok });
  },

  onBack() {
    wx.navigateBack();
  },
});
