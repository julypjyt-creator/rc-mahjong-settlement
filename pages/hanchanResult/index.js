"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const { bindContentPageTheme } = require('../../utils/homeTheme');
Page({
    data: {
        homeTheme: 'classic',
        hanchanId: '',
        roomId: '',
        scores: [],
        basePoint: 0,
        multiplier: 0,
        loading: true,
        confirmedAt: 0,
    },
    onLoad(options) {
        const { hanchanId, roomId } = options;
        if (!hanchanId) {
            wx.showToast({ title: '参数错误', icon: 'none' });
            wx.navigateBack();
            return;
        }
        this.setData({ hanchanId, roomId: roomId || '' });
        this.loadResult();
    },
    onShow() {
        bindContentPageTheme(this, wx);
    },
    async loadResult() {
        var _a;
        this.setData({ loading: true });
        try {
            const db = wx.cloud.database();
            const [hanchanRes, roomRes] = await Promise.all([
                db.collection('hanchan_records').doc(this.data.hanchanId).get(),
                db.collection('rooms').doc(this.data.roomId).get().catch(() => ({ data: null })),
            ]);
            const hanchan = hanchanRes.data;
            const scores = (hanchan.calculatedScores || []);
            const rules = (_a = roomRes.data) === null || _a === void 0 ? void 0 : _a.rules;
            const totalPoint = (rules === null || rules === void 0 ? void 0 : rules.totalPoint) || 100000;
            this.setData({
                scores,
                basePoint: totalPoint / 4,
                multiplier: (rules === null || rules === void 0 ? void 0 : rules.multiplier) || 2,
                confirmedAt: hanchan.confirmedAt || 0,
                loading: false,
            });
        }
        catch (err) {
            console.error('[hanchanResult] load failed:', err);
            wx.showToast({ title: '加载失败', icon: 'none' });
            this.setData({ loading: false });
        }
    },
    onBackToRoom() {
        wx.navigateBack();
    },
    /** 格式化时间 */
    formatTime(ts) {
        if (!ts)
            return '';
        const d = new Date(ts);
        const pad = (n) => String(n).padStart(2, '0');
        return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    },
});
