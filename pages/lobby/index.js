"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const auth_1 = require("../../services/auth");
const { formatDate, formatScore } = require('../../utils/index');
const { syncHomePageTheme, applyHomeNavigationTheme } = require('../../utils/homeTheme');
Page({
    data: {
        roomList: [],
        loading: true,
        homeTheme: 'classic',
    },
    async onShow() {
        const homeTheme = syncHomePageTheme(wx);
        if (homeTheme !== this.data.homeTheme) {
            this.setData({ homeTheme });
        }
        await (0, auth_1.waitForLogin)();
        this.loadActiveRooms();
    },
    onHide() {
        applyHomeNavigationTheme('classic', wx);
    },
    onPullDownRefresh() {
        this.loadActiveRooms().then(() => wx.stopPullDownRefresh());
    },
    async loadActiveRooms() {
        this.setData({ loading: true });
        try {
            const res = await wx.cloud.callFunction({
                name: 'getActiveRooms',
                data: {},
            });
            const result = res.result;
            if (!(result === null || result === void 0 ? void 0 : result.success)) {
                console.error('[lobby]', result === null || result === void 0 ? void 0 : result.message);
                this.setData({ roomList: [], loading: false });
                return;
            }
            const RULE_MODE_LABELS = { m: 'M规', high: '\u6700\u9AD8\u4F4D\u6218', c: 'C\u89C4', default: '\u9ED8\u8BA4\u89C4\u5219' };
            const items = (result.data || [])
                .filter(function (item) { return (item.memberCount || 0) >= 4; })
                .map(function (item) {
                var dt = item.createdAt || item.updatedAt || null;
                var memberScores = (item.memberScores || []).map(function (ms) {
                    return Object.assign(Object.assign({}, ms), { totalScoreStr: formatScore(ms.totalScore || 0) });
                });
                var ruleModeLabel = RULE_MODE_LABELS[item.ruleMode] || RULE_MODE_LABELS['default'];
                var ruleModeKey = item.ruleMode || 'default';
                return Object.assign(Object.assign({}, item), { memberScores: memberScores,
                    displayDate: dt,
                    displayDateStr: formatDate(dt),
                    ruleModeLabel: ruleModeLabel,
                    ruleModeKey: ruleModeKey });
            });
            this.setData({ roomList: items, loading: false });
        }
        catch (err) {
            console.error('[lobby] load failed:', err);
            this.setData({ loading: false });
        }
    },
    onViewRoom(e) {
        var id = e.currentTarget.dataset.id;
        wx.navigateTo({ url: '/pages/room/index?id=' + id });
    },
});
