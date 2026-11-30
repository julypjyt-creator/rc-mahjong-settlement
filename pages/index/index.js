"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const auth_1 = require("../../services/auth");
const { formatDate, formatScore } = require('../../utils/index');
const { normalizeHomeTheme, getStoredHomeTheme, applyHomeNavigationTheme, applyHomeThemeChrome } = require('../../utils/homeTheme');

/** 公告时间显示（服务器 UTC+0，+8h 后用 UTC 方法读取）：同年只显示「M月D日」 */
function formatAnnDate(ts) {
    if (!ts)
        return '';
    const d = new Date(ts + 8 * 3600 * 1000);
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth() + 1;
    const day = d.getUTCDate();
    const now = new Date(Date.now() + 8 * 3600 * 1000);
    if (y === now.getUTCFullYear())
        return m + '月' + day + '日';
    return y + '年' + m + '月' + day + '日';
}

Page({
    data: {
        currentUser: null,
        loginReady: false,
        loading: true,
        isAdmin: false,
        // 首页展示风格：classic / noir / wabi，仅存本地，不影响业务数据
        homeTheme: 'classic',
        // 活跃房间信息（从云端获取）
        activeRoom: null,
        activeRoomId: '',
        formatDate,
        // 今日签运
        // remainingDraws：今日剩余可抽次数（抽到「强欲之壶」会变成 2）
        fortuneData: { alreadyDrawn: false, fortune: null, remainingDraws: 0, drawCount: 0, totalAllowance: 1 },
        fortuneModalVisible: false,
        fortuneDrawing: false,
        // 卡牌收集（首页入口用，取自本地缓存 + 一次云端同步）
        cardStat: { owned: 0, total: 36, percent: 0, unlocked: false },
        // 我的预约（与我有关的：我发起/我加入；取消/过期后云函数不再返回 → 自动消失）
        myReservations: [],
        // ===== 版本公告 =====
        announceVisible: false,
        // 当前弹窗里展示的公告（含 dateStr 预格式化，WXML 不支持方法调用）
        announce: { id: '', version: '', title: '', items: [], dateStr: '' },
        // 全部已发布公告（弹窗内切换历史用，一次拉全，切换不再请求）
        annoAll: [],
        // 除当前展示之外的历史公告
        annoHistory: [],
        // 折叠态：历史版本列表
        historyOpen: false,
        // 未读红点
        announceUnread: false,
        // 是否公告管理员（由云函数按 openid 白名单判定，前端 isAdmin 字段不作数）
        announceCanManage: false,
        // 最新公告的变更时间（用于本地已读比对）
        announceLatestTs: 0,
        announceLoading: false,
    },
    async onLoad() {
        this.initHomeTheme();
        const user = await (0, auth_1.waitForLogin)();
        if (user) {
            this.setData({
                currentUser: user,
                loginReady: true,
                isAdmin: !!user.isAdmin,
            });
            await this.syncActiveRoom();
            await this.checkFortune();
            this.loadMyReservations();
            this.loadCardStat();
            this.checkAnnouncement();
            // 首次进入时 onShow 早于登录完成，这里补启轮询（onShow 里会先 stop 再 start，幂等）
            this.startAnnouncePolling();
        }
        else {
            this.setData({ loginReady: true, loading: false });
        }
    },
    async onShow() {
        this.applyHomeThemeChrome(this.data.homeTheme);
        // 从 profile 页返回时同步最新用户信息
        const app = getApp();
        const user = app.getCurrentUser();
        if (user) {
            this.setData({ currentUser: user, isAdmin: !!user.isAdmin });
        }
        if (this.data.loginReady) {
            await this.syncActiveRoom();
            this.loadMyReservations();
            // 每次回到首页都探一次公告：管理员在后台发布后，返回首页立即出现红点
            this.checkAnnouncement();
            this.startAnnouncePolling();
        }
        // 卡册页返回时把最新收集度带回来
        this.readCardStatCache();
    },
    onHide() {
        // 非首页仍使用原顶部导航；底部 Tab 在四个主页面间保持当前主题
        applyHomeNavigationTheme('classic', wx);
        this.stopAnnouncePolling();
    },
    onUnload() {
        this.stopAnnouncePolling();
    },
    initHomeTheme() {
        const theme = getStoredHomeTheme(wx);
        if (theme !== this.data.homeTheme) {
            this.setData({ homeTheme: theme });
        }
        this.applyHomeThemeChrome(theme);
    },
    onOpenHomeThemeSwitcher() {
        const themes = ['classic', 'noir', 'wabi'];
        wx.showActionSheet({
            itemList: ['经典版', '墨金竞技', '竹白道场'],
            success: (res) => {
                if (res.tapIndex >= 0 && res.tapIndex < themes.length) {
                    this.setHomeTheme(themes[res.tapIndex]);
                }
            },
        });
    },
    setHomeTheme(theme) {
        const normalized = normalizeHomeTheme(theme);
        if (normalized === this.data.homeTheme)
            return;
        this.setData({ homeTheme: normalized });
        this.applyHomeThemeChrome(normalized);
        try {
            wx.setStorageSync('homeTheme', normalized);
        }
        catch (err) {
            console.warn('[index] save homeTheme failed:', err);
        }
    },
    applyHomeThemeChrome(theme) {
        applyHomeThemeChrome(theme, wx);
    },
    /** 从云端同步活跃房间信息 */
    async syncActiveRoom() {
        this.setData({ loading: true });
        try {
            const app = getApp();
            const user = app.getCurrentUser();
            if (!user) {
                this.setData({ activeRoom: null, activeRoomId: '', loading: false });
                return;
            }
            // 直接用登录时缓存的 activeRoomId
            const activeRoomId = user.activeRoomId || '';
            if (!activeRoomId) {
                this.setData({ activeRoom: null, activeRoomId: '', loading: false });
                return;
            }
            // 通过云函数查活跃房间（前端无 DB 直读权限）
            const res = await wx.cloud.callFunction({
                name: 'getRoomDetail',
                data: { roomId: activeRoomId },
            });
            const result = res.result;
            if (!(result === null || result === void 0 ? void 0 : result.success) || !result.data) {
                this.setData({ activeRoom: null, activeRoomId: '', loading: false });
                return;
            }
            const room = result.data.room;
            if (!room || room.status !== 'active') {
                this.setData({ activeRoom: null, activeRoomId: '', loading: false });
                return;
            }
            // 算本人累计得分（仅已确认半庄）
            const hanchans = result.data.hanchans || [];
            const confirmed = hanchans.filter((h) => h.status === 'confirmed');
            let myTotalScore = 0;
            for (const h of confirmed) {
                if (h.calculatedScores) {
                    const myScore = h.calculatedScores.find((s) => s.userId === user.id);
                    if (myScore)
                        myTotalScore += myScore.calculatedScore;
                }
            }
            // 同步本地 Storage
            wx.setStorageSync('activeRoomId', activeRoomId);
            this.setData({
                activeRoomId,
                activeRoom: {
                    id: room.id,
                    code: room.code,
                    memberCount: (room.memberUserIds || []).length,
                    hanchanCount: hanchans.length,
                    myTotalScore,
                    myTotalScoreStr: formatScore(myTotalScore),
                    updatedAt: room.updatedAt,
                },
                loading: false,
            });
        }
        catch (err) {
            console.error('[index] syncActiveRoom failed:', err);
            this.setData({ loading: false });
        }
    },
    onNavigateCreateRoom() {
        if (this.data.activeRoomId) {
            wx.showModal({
                title: '已在房间中',
                content: '你当前在房间 ' + (this.data.activeRoom ? this.data.activeRoom.code : '') + ' 中，创建新房间将自动退出当前房间，确定继续吗？',
                confirmText: '创建新房间',
                cancelText: '取消',
                success: (res) => {
                    if (res.confirm) {
                        wx.navigateTo({ url: '/pages/createRoom/index' });
                    }
                },
            });
            return;
        }
        wx.navigateTo({ url: '/pages/createRoom/index' });
    },
    onNavigateJoinRoom() {
        if (this.data.activeRoomId) {
            wx.showModal({
                title: '已在房间中',
                content: '你当前在房间 ' + (this.data.activeRoom ? this.data.activeRoom.code : '') + ' 中，加入新房间将自动退出当前房间，确定继续吗？',
                confirmText: '加入新房间',
                cancelText: '取消',
                success: (res) => {
                    if (res.confirm) {
                        wx.navigateTo({ url: '/pages/joinRoom/index' });
                    }
                },
            });
            return;
        }
        wx.navigateTo({ url: '/pages/joinRoom/index' });
    },
    /** 进入约桌预约一级界面 */
    onNavigateReservation() {
        wx.navigateTo({ url: '/pages/reservation/index' });
    },
    /** 只看我发起或已加入的预约 */
    onNavigateMyReservations() {
        wx.navigateTo({ url: '/pages/reservation/index?filter=mine' });
    },
    /** 加载与我有关的预约（简略版上首页；失败静默，不影响主流程） */
    async loadMyReservations() {
        try {
            const res = await wx.cloud.callFunction({
                name: 'reservation',
                data: { action: 'list' },
            });
            const result = res.result;
            if (result && result.success) {
                const WEEK_CN = ['日', '一', '二', '三', '四', '五', '六'];
                const today = result.data.today;
                const tm = new Date(Date.now() + 8 * 3600 * 1000);
                tm.setUTCDate(tm.getUTCDate() + 1);
                const tomorrow = tm.getUTCFullYear() + '-' + String(tm.getUTCMonth() + 1).padStart(2, '0') + '-' + String(tm.getUTCDate()).padStart(2, '0');
                const list = (result.data.list || [])
                    .filter(function (item) { return item.mine || item.joined; })
                    .map(function (item) {
                    const isToday = item.playDate === today;
                    const isTomorrow = item.playDate === tomorrow;
                    let dateLabel;
                    if (isToday)
                        dateLabel = '今天';
                    else if (isTomorrow)
                        dateLabel = '明天';
                    else {
                        const p = item.playDate.split('-');
                        dateLabel = Number(p[1]) + '月' + Number(p[2]) + '日 · 周' + WEEK_CN[new Date(item.playDate + 'T00:00:00Z').getUTCDay()];
                    }
                    if (item.startTime)
                        dateLabel += ' ' + item.startTime + (item.endTime ? '–' + item.endTime : '');
                    return {
                        id: item.id,
                        dateLabel: dateLabel,
                        creatorName: (item.creator && item.creator.nickname) || '',
                        joinedCount: item.joinedCount || 0,
                        note: item.note || '',
                        mine: item.mine,
                        joined: item.joined,
                    };
                });
                this.setData({ myReservations: list });
            }
        }
        catch (err) {
            // 静默失败：云函数未部署/网络异常时首页其他功能照常
            console.warn('[index] loadMyReservations failed:', err);
        }
    },
    /** 点击我的预约 → 穿透到预约页并定位该条 */
    onTapMyReservation(e) {
        const rid = e.currentTarget.dataset.rid;
        wx.navigateTo({ url: '/pages/reservation/index?rid=' + rid });
    },
    onNavigateCurrentRoom() {
        if (!this.data.activeRoomId)
            return;
        wx.navigateTo({ url: '/pages/room/index?id=' + this.data.activeRoomId });
    },
    onNavigateProfile() {
        wx.navigateTo({ url: '/pages/profile/index' });
    },
    /** 退出当前房间 */
    async onExitRoom() {
        const room = this.data.activeRoom;
        wx.showModal({
            title: '退出房间',
            content: '确定要退出房间 ' + (room ? room.code : '') + ' 吗？退出后可从历史记录查看对局。',
            confirmText: '退出',
            confirmColor: '#fa5151',
            success: async (res) => {
                if (!res.confirm)
                    return;
                try {
                    wx.showLoading({ title: '退出中...', mask: true });
                    await wx.cloud.callFunction({
                        name: 'leaveRoom',
                        data: { roomId: this.data.activeRoomId },
                    });
                    // 清除本地状态
                    wx.removeStorageSync('activeRoomId');
                    const app = getApp();
                    const user = app.getCurrentUser();
                    if (user)
                        app.setCurrentUser(Object.assign(Object.assign({}, user), { activeRoomId: '' }));
                    this.setData({ activeRoom: null, activeRoomId: '' });
                    wx.hideLoading();
                    wx.showToast({ title: '已退出房间', icon: 'success' });
                }
                catch (err) {
                    wx.hideLoading();
                    wx.showToast({ title: (err ? err.message : '退出失败'), icon: 'none' });
                }
            },
        });
    },
    /** 查询今日签运状态 */
    async checkFortune() {
        try {
            const res = await wx.cloud.callFunction({
                name: 'drawFortune',
                data: { action: 'check' },
            });
            const result = res.result;
            if (result && result.success && result.alreadyDrawn && result.fortune) {
                this.setData({
                    fortuneData: {
                        alreadyDrawn: true,
                        fortune: result.fortune,
                        remainingDraws: result.remainingDraws || 0,
                        drawCount: result.drawCount || 0,
                        totalAllowance: result.totalAllowance || 1,
                    },
                });
            }
        }
        catch (err) {
            console.error('[index] checkFortune failed:', err);
        }
    },
    /** 跳转收集度页面 */
    onNavigateFortuneCollection() {
        wx.navigateTo({ url: '/pages/fortuneCollection/index' });
    },
    /** 读取卡牌收集度缓存（卡册页退出时会写回） */
    readCardStatCache() {
        try {
            const cached = wx.getStorageSync('cardStatCache');
            if (cached) {
                // 每次进卡册都要重输密码，所以入口永远显示锁定态
                this.setData({
                    cardStat: {
                        owned: cached.owned || 0,
                        total: cached.total || 36,
                        percent: cached.percent || 0,
                        unlocked: false,
                    },
                });
            }
        }
        catch (err) {
            console.error('[index] readCardStatCache failed:', err);
        }
    },
    /** 云端同步一次收集度（进首页时跑一次，失败不影响主流程） */
    async loadCardStat() {
        try {
            // 不再传 token：首页只需要数字，卡面数据必须验密码才下发
            const res = await wx.cloud.callFunction({
                name: 'getCardCollection',
                data: {},
            });
            const result = res.result;
            if (result && result.success) {
                this.setData({
                    cardStat: {
                        owned: result.totalOwned || 0,
                        total: result.totalTypes || 36,
                        percent: result.percent || 0,
                        unlocked: false,
                    },
                });
            }
        }
        catch (err) {
            // 静默失败：入口照样能点，进了卡册会自己加载
            console.warn('[index] loadCardStat failed:', err);
            this.readCardStatCache();
        }
    },
    /** 进入卡牌收集 */
    onNavigateCardAlbum() {
        wx.navigateTo({ url: '/pages/cardAlbum/index' });
    },
    /** 点击签运卡片 — 打开弹窗（不自动抽签） */
    onTapFortune() {
        if (this.data.fortuneData.alreadyDrawn) {
            // 已抽签，直接弹窗显示结果
            this.setData({ fortuneModalVisible: true });
            return;
        }
        // 未抽签，弹窗显示可点击的竹签图标
        this.setData({ fortuneModalVisible: true });
    },
    /** 点击竹签 — 摇晃动画 + 调用抽签 */
    async onShakeFortune() {
        if (this.data.fortuneDrawing) return; // 防止重复点击
        this.setData({ fortuneDrawing: true });
        // 最少摇晃 1.5 秒，保证动画完整
        const minDelay = new Promise(resolve => setTimeout(resolve, 1500));
        try {
            const [res] = await Promise.all([
                wx.cloud.callFunction({
                    name: 'drawFortune',
                    data: { action: 'draw' },
                }),
                minDelay,
            ]);
            const result = res.result;
            if (result && result.success) {
                this.setData({
                    fortuneData: {
                        alreadyDrawn: true,
                        fortune: result.fortune,
                        remainingDraws: result.remainingDraws || 0,
                        drawCount: result.drawCount || 0,
                        totalAllowance: result.totalAllowance || 1,
                    },
                    fortuneDrawing: false,
                });
                // 抽到隐藏签「3165 / 霉」→ 异步兜底补发对应成就（呆P / 霉P）
                // drawFortune 内联授予失败时会静默漏发，这里补一次；失败也不影响抽签结果
                const fTitle = result.fortune && result.fortune.title;
                if (fTitle === '3165' || fTitle === '霉') {
                    wx.cloud.callFunction({
                        name: 'syncHiddenFortuneAchievements',
                        data: {},
                    }).catch(err => {
                        console.warn('[index] sync hidden fortune achievement failed:', err);
                    });
                }
            }
            else {
                this.setData({ fortuneDrawing: false });
                wx.showToast({ title: (result ? result.message : '抽签失败'), icon: 'none' });
            }
        }
        catch (err) {
            console.error('[index] onShakeFortune failed:', err);
            this.setData({ fortuneDrawing: false });
            wx.showToast({ title: '抽签失败', icon: 'none' });
        }
    },
    /** 关闭签运弹窗 */
    onCloseFortune() {
        this.setData({ fortuneModalVisible: false, fortuneDrawing: false });
    },
    // ===================== 版本公告 =====================
    /** 轻量探测：只比对时间戳决定红点，首页可见时每分钟一次 */
    async checkAnnouncement() {
        try {
            const res = await wx.cloud.callFunction({
                name: 'announcement',
                data: { action: 'check' },
            });
            const r = res.result;
            if (!(r && r.success))
                return;
            const ts = (r.data && r.data.ts) || 0;
            let readTs = 0;
            try {
                readTs = wx.getStorageSync('announceReadTs') || 0;
            }
            catch (e) { /* storage 不可用时按未读处理 */ }
            this.setData({
                announceLatestTs: ts,
                announceUnread: ts > 0 && ts > readTs,
                announceCanManage: !!(r.data && r.data.canManage),
            });
        }
        catch (err) {
            // 云函数未部署 / 网络异常：静默，不影响首页其他功能
            console.warn('[index] checkAnnouncement failed:', err);
        }
    },
    startAnnouncePolling() {
        this.stopAnnouncePolling();
        this._annTimer = setInterval(() => {
            // 弹窗打开时不打扰（用户正在读，别刷新内容）
            if (this.data.announceVisible)
                return;
            this.checkAnnouncement();
        }, 60000);
    },
    stopAnnouncePolling() {
        if (this._annTimer) {
            clearInterval(this._annTimer);
            this._annTimer = null;
        }
    },
    /** 点击入口：先开弹窗，再拉最新覆盖 */
    onOpenAnnouncement() {
        this.setData({ announceVisible: true, historyOpen: false });
        this.loadAnnouncement();
    },
    /** 拉最新公告全文 + 最近 20 条历史（一次拉全，切换历史不再请求） */
    async loadAnnouncement() {
        this.setData({ announceLoading: true });
        if (!this.data.announce.id) {
            this.setData({ announce: { id: '', version: '', title: '正在加载…', items: [], dateStr: '' } });
        }
        try {
            const res = await wx.cloud.callFunction({
                name: 'announcement',
                data: { action: 'latest' },
            });
            const r = res.result;
            if (!(r && r.success)) {
                this.setData({ announceLoading: false });
                return;
            }
            if (r.data && typeof r.data.canManage === 'boolean') {
                this.setData({ announceCanManage: r.data.canManage });
            }
            const list = (r.data.list || []).map((x) => ({
                id: x.id,
                version: x.version || '',
                title: x.title || '',
                items: x.items || [],
                // 版本号徽章文案预计算（WXML 内不做拼接）
                verLabel: x.version ? 'v' + x.version : '—',
                dateStr: formatAnnDate(x.publishedAt || x.updatedAt),
                ts: Math.max(x.publishedAt || 0, x.updatedAt || 0),
            }));
            if (list.length === 0) {
                this.setData({
                    announceLoading: false,
                    annoAll: [],
                    annoHistory: [],
                    announce: { id: '', version: '', title: '暂无版本公告', items: [], dateStr: '' },
                });
                return;
            }
            this.applyAnnounceList(list, list[0].id);
            this.setData({ announceLoading: false });
        }
        catch (err) {
            console.error('[index] loadAnnouncement failed:', err);
            this.setData({ announceLoading: false });
            if (!this.data.announce.id) {
                wx.showToast({ title: '公告加载失败', icon: 'none' });
            }
        }
    },
    /** 设定当前展示项并重算历史列表 */
    applyAnnounceList(list, currentId) {
        const cur = list.find((x) => x.id === currentId) || list[0];
        this.setData({
            announce: cur,
            annoAll: list,
            annoHistory: list.filter((x) => x.id !== cur.id),
        });
    },
    onCloseAnnouncement() {
        this.setData({ announceVisible: false, historyOpen: false });
        const ts = this.data.announceLatestTs || (this.data.announce && this.data.announce.ts) || 0;
        if (ts > 0) {
            try {
                wx.setStorageSync('announceReadTs', ts);
            }
            catch (e) { /* 忽略 */ }
        }
        if (this.data.announceUnread) {
            this.setData({ announceUnread: false });
        }
    },
    onToggleHistory() {
        this.setData({ historyOpen: !this.data.historyOpen });
    },
    onPickHistory(e) {
        const id = e.currentTarget.dataset.id;
        if (!id)
            return;
        const list = this.data.annoAll || [];
        if (!list.find((x) => x.id === id))
            return;
        this.applyAnnounceList(list, id);
        this.setData({ historyOpen: false });
    },
    /** 管理员：进入公告后台 */
    onManageAnnouncement() {
        this.setData({ announceVisible: false });
        wx.navigateTo({ url: '/pages/adminAnnouncement/index' });
    },
    /** 弹窗内容区阻止冒泡 */
    noop() { },
});