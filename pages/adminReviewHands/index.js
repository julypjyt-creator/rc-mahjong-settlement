"use strict";

Page({
  data: {
    isAdmin: false,
    loading: true,
    submissions: [],
    totalCount: 0,
    pendingCount: 0,
    approvedCount: 0,
    rejectedCount: 0,
    // 筛选
    statusFilter: '', // '' | 'pending' | 'approved' | 'rejected'
    // 番数编辑弹窗
    showHanModal: false,
    editingId: '',
    hanInput: '',
    // 驳回弹窗
    showRejectModal: false,
    rejectingId: '',
    rejectNote: '',
  },

  onLoad() {
    var app = getApp();
    var user = app.getCurrentUser ? app.getCurrentUser() : null;
    var isAdmin = !!(user && user.isAdmin);
    this.setData({ isAdmin });

    if (isAdmin) {
      this.loadData();
    } else {
      this.setData({ loading: false });
    }
  },

  onPullDownRefresh() {
    this.loadData().then(function () {
      wx.stopPullDownRefresh();
    });
  },

  // ───────── 加载全部提交记录 ─────────
  async loadData() {
    this.setData({ loading: true });
    try {
      var res = await wx.cloud.callFunction({
        name: 'reviewHandSubmission',
        data: {
          action: 'list',
          statusFilter: this.data.statusFilter || undefined,
        },
      });
      if (res.result && res.result.success) {
        var r = res.result;
        var subs = r.submissions.map(function (s) {
          var tilesStr = (s.tiles || []).map(function (t) {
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
        console.error('[reviewHands] failed:', res.result);
        this.setData({ loading: false });
        wx.showToast({ title: '加载失败', icon: 'none' });
      }
    } catch (err) {
      console.error('[reviewHands] error:', err);
      this.setData({ loading: false });
      wx.showToast({ title: '加载失败', icon: 'none' });
    }
  },

  // ───────── 筛选 ─────────
  onFilterChange(e) {
    var val = e.currentTarget.dataset.filter;
    this.setData({
      statusFilter: val === this.data.statusFilter ? '' : val,
    });
    this.loadData();
  },

  // ───────── 通过：打开番数编辑弹窗 ─────────
  onApprove(e) {
    var id = e.currentTarget.dataset.id;
    this.setData({
      showHanModal: true,
      editingId: id,
      hanInput: '',
    });
  },

  onHanInput(e) {
    this.setData({ hanInput: e.detail.value });
  },

  onCancelHan() {
    this.setData({ showHanModal: false, editingId: '', hanInput: '' });
  },

  async onConfirmHan() {
    var han = parseInt(this.data.hanInput, 10);
    if (isNaN(han) || han < 0) {
      wx.showToast({ title: '请输入有效番数', icon: 'none' });
      return;
    }

    wx.showLoading({ title: '审核中…' });
    try {
      var res = await wx.cloud.callFunction({
        name: 'reviewHandSubmission',
        data: {
          action: 'approve',
          submissionId: this.data.editingId,
          hanNumber: han,
        },
      });
      wx.hideLoading();
      if (res.result && res.result.success) {
        wx.showToast({ title: res.result.message, icon: 'success' });
        this.setData({ showHanModal: false, editingId: '', hanInput: '' });
        this.loadData();
      } else {
        wx.showToast({
          title: (res.result && res.result.message) || '审核失败',
          icon: 'none',
        });
      }
    } catch (err) {
      wx.hideLoading();
      console.error('[approve] error:', err);
      wx.showToast({ title: '请求失败', icon: 'none' });
    }
  },

  // ───────── 修改番数（已通过的记录） ─────────
  onEditHan(e) {
    var id = e.currentTarget.dataset.id;
    var currentHan = e.currentTarget.dataset.han || 0;
    this.setData({
      showHanModal: true,
      editingId: id,
      hanInput: String(currentHan),
    });
  },

  // ───────── 驳回 ─────────
  onReject(e) {
    var id = e.currentTarget.dataset.id;
    this.setData({
      showRejectModal: true,
      rejectingId: id,
      rejectNote: '',
    });
  },

  onRejectNoteInput(e) {
    this.setData({ rejectNote: e.detail.value });
  },

  onCancelReject() {
    this.setData({ showRejectModal: false, rejectingId: '', rejectNote: '' });
  },

  async onConfirmReject() {
    wx.showLoading({ title: '驳回中…' });
    try {
      var res = await wx.cloud.callFunction({
        name: 'reviewHandSubmission',
        data: {
          action: 'reject',
          submissionId: this.data.rejectingId,
          reviewNote: this.data.rejectNote || '',
        },
      });
      wx.hideLoading();
      if (res.result && res.result.success) {
        wx.showToast({ title: res.result.message, icon: 'success' });
        this.setData({ showRejectModal: false, rejectingId: '', rejectNote: '' });
        this.loadData();
      } else {
        wx.showToast({
          title: (res.result && res.result.message) || '驳回失败',
          icon: 'none',
        });
      }
    } catch (err) {
      wx.hideLoading();
      console.error('[reject] error:', err);
      wx.showToast({ title: '请求失败', icon: 'none' });
    }
  },

  onBack() {
    wx.navigateBack();
  },
});
