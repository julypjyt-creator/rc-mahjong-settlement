"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const auth_1 = require("../../services/auth");
const { bindContentPageTheme } = require('../../utils/homeTheme');
Page({
    data: {
        homeTheme: 'classic',
        roomCode: '',
        digitCount: 4,
        submitting: false,
        shake: false,
    },
    onLoad() { },
    onShow() {
        bindContentPageTheme(this, wx);
    },
    /**
     * 输入过滤：只允许数字，最多4位
     */
    onCodeInput(e) {
        const value = e.detail.value.replace(/\D/g, '').slice(0, 4);
        this.setData({ roomCode: value });
    },
    /**
     * 提交加入房间
     */
    async onSubmit() {
        var _a, _b;
        if (this.data.submitting)
            return;
        const user = (0, auth_1.requireLogin)('需要登录后才能加入房间');
        if (!user)
            return;
        const { roomCode } = this.data;
        // 位数校验
        if (roomCode.length !== 4) {
            this.triggerShake();
            wx.showToast({ title: '请输入 4 位数字房间码', icon: 'none' });
            return;
        }
        this.setData({ submitting: true });
        wx.showLoading({ title: '加入中...', mask: true });
        try {
            const res = await wx.cloud.callFunction({
                name: 'joinRoom',
                data: { code: roomCode },
            });
            const result = res.result;
            if ((result === null || result === void 0 ? void 0 : result.success) && result.data) {
                const { id, code } = result.data;
                // 持久化 + 更新内存缓存
                wx.setStorageSync('activeRoomId', id);
                const app = getApp();
                app.setCurrentUser(Object.assign(Object.assign({}, user), { activeRoomId: id }));
                wx.hideLoading();
                wx.showToast({ title: `已加入房间 ${code}`, icon: 'success' });
                setTimeout(() => {
                    wx.redirectTo({ url: `/pages/room/index?id=${id}&entry=code` });
                }, 800);
            }
            else {
                wx.hideLoading();
                // 友好的错误提示
                const msg = (result === null || result === void 0 ? void 0 : result.message) || '加入失败';
                if (msg.includes('不存在')) {
                    this.triggerShake();
                    this.clearCode();
                }
                wx.showModal({
                    title: '加入失败',
                    content: msg,
                    showCancel: false,
                    confirmText: '知道了',
                });
            }
        }
        catch (err) {
            console.error('[joinRoom] failed:', err);
            wx.hideLoading();
            if (((_a = err === null || err === void 0 ? void 0 : err.errMsg) === null || _a === void 0 ? void 0 : _a.includes('cloud')) || ((_b = err === null || err === void 0 ? void 0 : err.message) === null || _b === void 0 ? void 0 : _b.includes('cloud'))) {
                wx.showModal({
                    title: '云开发未初始化',
                    content: '请先在 app.ts 中配置云环境 ID 并取消 initCloud 注释',
                    showCancel: false,
                });
            }
            else {
                wx.showToast({ title: '加入失败，请检查网络', icon: 'none' });
            }
        }
        finally {
            this.setData({ submitting: false });
        }
    },
    /**
     * 清空重新输入
     */
    clearCode() {
        this.setData({ roomCode: '' });
    },
    /**
     * 抖动动画（错误提示）
     */
    triggerShake() {
        this.setData({ shake: true });
        setTimeout(() => {
            this.setData({ shake: false });
        }, 600);
    },
});
