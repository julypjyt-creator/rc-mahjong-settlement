"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const auth_1 = require("../../services/auth");
const { formatDate, formatScore } = require('../../utils/index');
const { syncHomePageTheme, applyHomeNavigationTheme } = require('../../utils/homeTheme');
Page({
    data: {
        historyItems: [],
        loading: true,
        homeTheme: 'classic',
        formatDate,
    },
    async onShow() {
        const homeTheme = syncHomePageTheme(wx);
        if (homeTheme !== this.data.homeTheme)
            this.setData({ homeTheme });
        await (0, auth_1.waitForLogin)();
        this.loadHistory();
    },
    onHide() {
        applyHomeNavigationTheme('classic', wx);
    },
    async loadHistory() {
        this.setData({ loading: true });
        try {
            const res = await wx.cloud.callFunction({
                name: 'getHistory',
                data: {},
            });
            const result = res.result;
            if (!(result === null || result === void 0 ? void 0 : result.success)) {
                console.error('[history]', result === null || result === void 0 ? void 0 : result.message);
                this.setData({ historyItems: [], loading: false });
                return;
            }
            const items = (result.data || []).map(item => {
                const dt = item.createdAt || item.updatedAt || null;
                const memberScores = (item.memberScores || []).map(ms => ({
                    ...ms,
                    totalScoreStr: formatScore(ms.totalScore || 0),
                }));
                return {
                    ...item,
                    memberScores,
                    displayDate: dt,
                    displayDateStr: formatDate(dt),
                };
            });
            this.setData({ historyItems: items, loading: false });
        }
        catch (err) {
            console.error('[history] load failed:', err);
            this.setData({ loading: false });
        }
    },
    onTableFee() {
        wx.navigateTo({ url: '/pages/tableFee/index' });
    },
    onViewRoom(e) {
        const { id } = e.currentTarget.dataset;
        wx.navigateTo({ url: `/pages/room/index?id=${id}` });
    },
});
