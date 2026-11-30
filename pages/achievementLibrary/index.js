"use strict";
const auth = require("../../services/auth");
const { bindContentPageTheme } = require('../../utils/homeTheme');

Page({
    data: {
        homeTheme: 'classic',
        loading: true,
        allAchievements: [],
        // 分类标签
        typeTabs: [],
        activeTypeTab: 'all',
        // 成就详情 Modal
        showAchievementDetail: false,
        selectedAchievement: null,
        // 管理员：成就获得者
        isAdmin: false,
        showEarnersModal: false,
        earnersList: [],
        earnersLoading: false,
    },

    async onLoad() {
        await require('../../services/auth').waitForLogin();
        // 检查管理员身份
        var app = getApp();
        var user = app.getCurrentUser();
        if (user) {
            this.setData({ isAdmin: !!user.isAdmin });
        }
        this.loadAllAchievements();
    },
    onShow() {
        bindContentPageTheme(this, wx);
    },

    /** 加载全部成就（含解锁状态） */
    async loadAllAchievements() {
        this.setData({ loading: true });
        try {
            const res = await wx.cloud.callFunction({
                name: 'getAllAchievements',
            });
            const result = res.result;
            if (result && result.success) {
                const list = result.data || [];
                // 提取分类
                const typeSet = new Set();
                list.forEach(function (item) {
                    if (item.type) typeSet.add(item.type);
                });
                const typeTabs = ['全部'].concat(Array.from(typeSet));
                this.setData({
                    allAchievements: list,
                    typeTabs: typeTabs,
                    loading: false,
                });
            } else {
                console.error('[achievementLibrary]', result && result.message);
                this.setData({ loading: false });
            }
        } catch (err) {
            console.error('[achievementLibrary] load failed:', err);
            this.setData({ loading: false });
        }
    },

    /** 切换分类筛选 */
    onSwitchTypeTab(e) {
        const tab = e.currentTarget.dataset.tab;
        // 映射：'全部' → 'all'
        const tabKey = tab === '全部' ? 'all' : tab;
        this.setData({ activeTypeTab: tabKey });
    },

    onBack() {
        wx.navigateBack();
    },

    /** 点击成就项，展示详情 */
    onAchievementTap(e) {
        const index = e.currentTarget.dataset.index;
        const item = this.data.allAchievements[index];
        if (!item) return;
        this.setData({
            showAchievementDetail: true,
            selectedAchievement: item,
        });
    },

    /** 关闭成就详情 Modal */
    onCloseAchievementDetail() {
        this.setData({
            showAchievementDetail: false,
            selectedAchievement: null,
        });
    },

    /** 管理员：查看成就获得者 */
    async onViewAchievementEarners() {
        const ach = this.data.selectedAchievement;
        if (!ach || !ach._id) return;
        this.setData({ earnersLoading: true, showEarnersModal: true });
        try {
            const res = await wx.cloud.callFunction({
                name: 'getAchievementEarners',
                data: { achievementId: ach._id },
            });
            const result = res.result;
            if (result && result.success) {
                this.setData({
                    earnersList: result.data.earners || [],
                    earnersLoading: false,
                });
            } else {
                wx.showToast({ title: (result ? result.message : '查询失败'), icon: 'none' });
                this.setData({ earnersLoading: false });
            }
        } catch (err) {
            console.error('[getAchievementEarners] failed:', err);
            wx.showToast({ title: '查询失败', icon: 'none' });
            this.setData({ earnersLoading: false });
        }
    },

    /** 关闭获得者列表 Modal */
    onCloseEarnersModal() {
        this.setData({ showEarnersModal: false, earnersList: [], earnersLoading: false });
    },

    /** 管理员：跳转授予成就页面（携带当前选中的成就） */
    onGrantAchievement() {
        var ach = this.data.selectedAchievement;
        if (!ach || !ach._id) return;
        wx.navigateTo({
            url: '/pages/adminGrantAchievement/index?achievementId=' + ach._id,
        });
    },

    /** 管理员：跳转收回成就页面（携带当前选中的成就） */
    onRevokeAchievement() {
        var ach = this.data.selectedAchievement;
        if (!ach || !ach._id) return;
        wx.navigateTo({
            url: '/pages/adminRevokeAchievement/index?achievementId=' + ach._id,
        });
    },

    /** 阻止获得者 Modal 冒泡 */
    onEarnersModalCardTap() {
        // 不执行任何操作
    },

    /** 收集党成就 — 兑换 */
    async onClaimCollectionAchievement() {
        var ach = this.data.selectedAchievement;
        if (!ach || !ach._id) return;
        wx.showLoading({ title: '兑换中...' });
        try {
            const res = await wx.cloud.callFunction({
                name: 'claimCollectionAchievement',
                data: { achievementId: ach._id },
            });
            wx.hideLoading();
            var result = res.result;
            if (result && result.success) {
                if (result.claimed) {
                    // 兑换成功
                    wx.showToast({ title: result.message, icon: 'none', duration: 3000 });
                    this.onCloseAchievementDetail();
                    this.loadAllAchievements();
                } else if (result.alreadyEarned) {
                    wx.showToast({ title: result.message, icon: 'none' });
                } else {
                    // 收集不足
                    wx.showModal({
                        title: '兑换失败',
                        content: result.message,
                        showCancel: false,
                        confirmText: '知道了',
                    });
                }
            } else {
                wx.showToast({ title: (result ? result.message : '兑换失败'), icon: 'none' });
            }
        } catch (err) {
            wx.hideLoading();
            console.error('[claimCollectionAchievement] failed:', err);
            // 云函数未部署时提示
            if (err && err.errCode === -501000) {
                wx.showModal({
                    title: '提示',
                    content: '兑换云函数未部署，请先在云开发控制台部署 claimCollectionAchievement 云函数',
                    showCancel: false,
                });
            } else {
                wx.showToast({ title: '兑换失败', icon: 'none' });
            }
        }
    },
});
