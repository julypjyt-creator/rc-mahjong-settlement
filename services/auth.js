"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.waitForLogin = waitForLogin;
exports.requireLogin = requireLogin;
exports.logout = logout;
/**
 * 等待登录完成（页面 onLoad 中调用）
 * 若尚未登录，显示 loading 并等待
 */
function waitForLogin() {
    return new Promise((resolve) => {
        const app = getApp();
        const user = app.getCurrentUser();
        if (user) {
            resolve(user);
            return;
        }
        // 等待登录事件
        const onLoginDone = (u) => {
            resolve(u);
            wx.offAppShow(onLoginDone);
        };
        // 如果 app.ts 的 login 还在执行中，通过轮询 + 事件等待
        let retries = 0;
        const check = () => {
            const u = app.getCurrentUser();
            if (u) {
                resolve(u);
                return;
            }
            if (retries++ > 30) {
                resolve(null);
                return;
            }
            setTimeout(check, 200);
        };
        check();
    });
}
/**
 * 确保已登录，未登录则提示并返回 false
 * 用于操作前的守卫检查
 */
function requireLogin(title = '需要登录') {
    const app = getApp();
    const user = app.getCurrentUser();
    if (!user) {
        wx.showModal({
            title,
            content: '请等待登录完成后重试',
            showCancel: false,
            confirmText: '知道了',
        });
        return null;
    }
    return user;
}
/**
 * 退出登录（清除本地状态）
 */
function logout() {
    const app = getApp();
    app.globalData.currentUser = undefined;
    wx.removeStorageSync('currentUser');
}
