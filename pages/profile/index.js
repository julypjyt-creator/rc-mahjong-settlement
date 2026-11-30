"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const auth_1 = require("../../services/auth");
const { bindContentPageTheme } = require('../../utils/homeTheme');
Page({
    data: {
        homeTheme: 'classic',
        user: null,
        nickname: '',
        avatarUrl: '',
        avatarFrameId: '',
        tempAvatarPath: '', // 用户刚选的临时路径
        saving: false,
        changed: false,
    },
    async onLoad() {
        const user = await (0, auth_1.waitForLogin)();
        if (user) {
            this.setData({
                user,
                nickname: user.nickname || '',
                avatarUrl: user.avatarUrl || '',
                avatarFrameId: user.avatarFrameId || '',
            });
        }
    },
    onShow() {
        bindContentPageTheme(this, wx);
        // 从头像框页面返回时刷新
        const app = getApp();
        const user = app.getCurrentUser();
        if (user && user.avatarFrameId !== this.data.avatarFrameId) {
            this.setData({ avatarFrameId: user.avatarFrameId || '' });
        }
    },
    /** 选择微信头像 */
    onChooseAvatar(e) {
        const { avatarUrl } = e.detail;
        this.setData({
            tempAvatarPath: avatarUrl,
            changed: true,
        });
    },
    /** 昵称输入 */
    onNicknameInput(e) {
        this.setData({
            nickname: e.detail.value,
            changed: true,
        });
    },
    /** 跳转头像框选择页 */
    onGoAvatarFrames() {
        wx.navigateTo({ url: '/pages/avatar-frames/index' });
    },
    /** 保存修改 */
    async onSave() {
        const { nickname, tempAvatarPath, saving, user } = this.data;
        if (saving)
            return;
        if (!user)
            return;
        const trimmed = nickname.trim();
        if (!trimmed) {
            wx.showToast({ title: '昵称不能为空', icon: 'none' });
            return;
        }
        this.setData({ saving: true });
        try {
            let avatarFileID = this.data.avatarUrl;
            // 如果选了新头像，上传到云存储
            if (tempAvatarPath) {
                wx.showLoading({ title: '上传头像...' });
                const cloudPath = `avatars/${user.id}_${Date.now()}.png`;
                const uploadRes = await wx.cloud.uploadFile({
                    cloudPath,
                    filePath: tempAvatarPath,
                });
                avatarFileID = uploadRes.fileID;
                wx.hideLoading();
                // 头像内容安全检测
                wx.showLoading({ title: '安全检测中...' });
                try {
                    const secRes = await wx.cloud.callFunction({
                        name: 'mediaSecurityCheck',
                        data: { fileId: avatarFileID },
                    });
                    const secResult = secRes.result;
                    if ((secResult === null || secResult === void 0 ? void 0 : secResult.success) && secResult.pass === false) {
                        wx.hideLoading();
                        wx.showToast({ title: (secResult === null || secResult === void 0 ? void 0 : secResult.message) || '头像包含违规内容', icon: 'none', duration: 3000 });
                        this.setData({ saving: false });
                        return;
                    }
                }
                catch (e) {
                    // 检测失败放行，不阻塞正常保存
                    console.warn('[profile] 头像安全检测失败:', e);
                }
                wx.hideLoading();
            }
            // 调用云函数更新
            wx.showLoading({ title: '保存中...' });
            const res = await wx.cloud.callFunction({
                name: 'updateProfile',
                data: {
                    nickname: trimmed,
                    avatarUrl: avatarFileID,
                },
            });
            wx.hideLoading();
            const result = res.result;
            if ((result === null || result === void 0 ? void 0 : result.success) && result.data) {
                // 更新本地 + 全局状态
                const app = getApp();
                app.setCurrentUser(result.data);
                wx.showToast({ title: '保存成功', icon: 'success' });
                setTimeout(() => wx.navigateBack(), 1200);
            }
            else {
                wx.showToast({ title: (result === null || result === void 0 ? void 0 : result.message) || '保存失败', icon: 'none' });
            }
        }
        catch (err) {
            wx.hideLoading();
            console.error('[profile] 保存失败:', err);
            wx.showToast({ title: '保存失败，请重试', icon: 'none' });
        }
        finally {
            this.setData({ saving: false });
        }
    },
});
