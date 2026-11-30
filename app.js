"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
App({
    globalData: {
        currentUser: undefined,
        systemInfo: undefined,
        loginReady: false,
        avatarFramesMap: null,   // { [id]: { name, imageStyle } }
    },
    onLaunch() {
        console.log('[App] Launch v1.0');
        // 初始化系统信息
        try {
            this.globalData.systemInfo = wx.getSystemInfoSync();
        }
        catch (e) {
            console.warn('[App] getSystemInfoSync failed:', e);
        }
        // 初始化云开发
        this.initCloud();
        // 启动时自动登录
        this.login()
            .then(user => {
            if (user) {
                console.log('[App] 登录成功:', user.nickname);
            }
            else {
                console.warn('[App] 登录返回空用户');
            }
        })
            .catch(err => {
            console.error('[App] 登录异常:', err);
        });
        // 加载头像框数据
        this.loadAvatarFrames();
    },
    onShow() {
        console.log('[App] onShow');
    },
    onHide() {
        console.log('[App] onHide');
    },
    onError(err) {
        console.error('[App] onError:', err);
    },
    /**
     * 加载头像框数据到 globalData.avatarFramesMap
     */
    loadAvatarFrames() {
        try {
            wx.cloud.callFunction({
                name: 'getAvatarFrames',
            }).then(res => {
                const result = res.result;
                if (result && result.success && result.data && result.data.frames) {
                    const map = {};
                    for (const f of result.data.frames) {
                        map[f._id] = f;
                    }
                    this.globalData.avatarFramesMap = map;
                    console.log('[App] 头像框数据加载完成，共', result.data.frames.length, '个');
                }
            }).catch(err => {
                console.warn('[App] 加载头像框失败（非致命）:', err.message || err);
            });
        }
        catch (e) {
            console.warn('[App] loadAvatarFrames 异常:', e);
        }
    },

    /**
     * 登录主流程
     * 1. wx.login 获取临时 code
     * 2. 调用 login 云函数换取用户信息
     * 3. 持久化存储
     */
    async login() {
        // 防止重复登录
        if (this.globalData.loginReady && this.globalData.currentUser) {
            return this.globalData.currentUser;
        }
        try {
            const { code } = await wx.login();
            console.log('[App] wx.login success:', code.slice(0, 8) + '...');
            const res = await wx.cloud.callFunction({
                name: 'login',
                data: { code },
            });
            const result = res.result;
            if (!result || !result.success) {
                console.error('[App] 登录云函数返回失败:', result === null || result === void 0 ? void 0 : result.message);
                return this.handleLoginFallback('服务端登录失败');
            }
            const user = result.data;
            if (!user) {
                return this.handleLoginFallback('登录数据异常');
            }
            // 登录成功
            this.setCurrentUser(user);
            this.globalData.loginReady = true;
            // 同步 activeRoomId 到本地
            if (user.activeRoomId) {
                wx.setStorageSync('activeRoomId', user.activeRoomId);
            }
            else {
                wx.removeStorageSync('activeRoomId');
            }
            return user;
        }
        catch (err) {
            console.error('[App] 登录异常:', err);
            return this.handleLoginFallback('网络异常');
        }
    },
    /**
     * 登录降级：尝试本地缓存恢复
     */
    handleLoginFallback(reason) {
        try {
            const cached = wx.getStorageSync('currentUser');
            if (cached === null || cached === void 0 ? void 0 : cached.id) {
                console.log('[App] 使用本地缓存用户:', cached.nickname);
                this.globalData.currentUser = cached;
                this.globalData.loginReady = true;
                // Toast 提示（首次登录失败时）
                if (!this.globalData.currentUser) {
                    wx.showToast({
                        title: '使用离线状态',
                        icon: 'none',
                        duration: 2000,
                    });
                }
                return cached;
            }
        }
        catch (e) {
            console.error('[App] 缓存恢复失败:', e);
        }
        // 完全离线也无缓存：提示用户检查网络
        wx.showToast({
            title: reason + '，请检查网络后重试',
            icon: 'none',
            duration: 2500,
        });
        this.globalData.loginReady = true;
        return null;
    },
    /**
     * 设置当前用户（内存 + 持久化）
     */
    setCurrentUser(user) {
        this.globalData.currentUser = user;
        try {
            wx.setStorageSync('currentUser', user);
        }
        catch (e) {
            console.warn('[App] setStorageSync failed:', e);
        }
    },
    /**
     * 获取当前用户（内存 > 本地缓存）
     */
    getCurrentUser() {
        if (this.globalData.currentUser) {
            return this.globalData.currentUser;
        }
        try {
            const cached = wx.getStorageSync('currentUser');
            if (cached) {
                this.globalData.currentUser = cached;
                return cached;
            }
        }
        catch (e) {
            /* ignore */
        }
        return null;
    },
    /**
     * 登录是否就绪（不论成功与否）
     */
    isLoginReady() {
        return this.globalData.loginReady;
    },
    /**
     * 初始化云开发环境
     * 需要在微信开发者工具中创建云环境后填入 env ID
     */
    initCloud() {
        if (typeof wx.cloud !== 'undefined') {
            // 云环境 ID 外置到 config/env.js（已被 .gitignore 排除，不入库）
            var envId = '';
            try {
                envId = require('./config/env').envId;
            }
            catch (e) {
                console.error('[App] 缺少 config/env.js，请照 config/env.example.js 创建');
            }
            if (!envId) {
                console.error('[App] 未配置云环境 ID，云开发不可用');
                return;
            }
            wx.cloud.init({
                env: envId,
                traceUser: true,
            });
            console.log('[App] 云开发初始化完成');
        }
        else {
            console.warn('[App] 当前环境不支持云开发');
        }
    },
});
