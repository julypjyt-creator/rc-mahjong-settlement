"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const auth_1 = require("../../services/auth");
const index_1 = require("../../utils/index");
const { bindContentPageTheme } = require('../../utils/homeTheme');
Page({

    // ★ 实例属性：首次数据加载标记（不放在 data 里，不走 setData，绝对可靠）
    _initialDataLoaded: false,
    _navigatedBack: false,

    data: {
        homeTheme: 'classic',
        isDarkRoom: false,
        roomId: '',
        hanchanId: '',
        totalPoint: 0,
        currentUser: null,
        // 当前玩家输入
        seat: '',
        finalPoint: '',
        limitTags: [],
        // 显式选中态对象（避免 WXML indexOf 不稳定）
        limitTagStates: { baiman: false, sanbaiman: false, yakuman: false },
        // 校验状态
        allSubmitted: false,
        validationPassed: false,
        validationError: '',
        remainingCount: 4,
        loading: true,
        submitting: false,
        // 4 位玩家状态
        playerRows: [],
        // 轮询
        _pollTimer: null,
        // 常量
        SEAT_LABELS: index_1.SEAT_LABELS,
        // 标签选项
        limitTagOptions: [
            { value: 'baiman', label: '倍满' },
            { value: 'sanbaiman', label: '三倍满' },
            { value: 'yakuman', label: '役满' },
        ],
    },
    async onLoad(options) {
        const roomId = options.roomId;
        const hanchanId = options.hanchanId;
        const roomCode = options.roomCode || '';
        if (!roomId) {
            wx.showToast({ title: '参数错误', icon: 'none' });
            wx.navigateBack();
            return;
        }
        await (0, auth_1.waitForLogin)();
        const app = getApp();
        const isDarkRoom = roomCode === '1234';
        this.setData({ roomId, hanchanId: hanchanId || '', currentUser: app.getCurrentUser(), isDarkRoom });
        if (isDarkRoom) {
            wx.setBackgroundColor({ backgroundColor: '#0a1526' });
            wx.setBackgroundTextStyle({ textStyle: 'light' });
        }
        await this.initHanchan();
    },
    onShow() {
        if (!this.data.isDarkRoom) {
            bindContentPageTheme(this, wx);
        }
    },
    onUnload() {
        this.stopPolling();
    },
    /** 初始化：用 hanchanId 直读（轻量，仅 3 次 DB 读，无写操作） */
    async initHanchan() {
        this.setData({ loading: true });
        try {
            const hanchanId = this.data.hanchanId;
            if (!hanchanId) {
                wx.showToast({ title: '缺少半庄ID', icon: 'none' });
                wx.navigateBack();
                return;
            }
            const res = await wx.cloud.callFunction({
                name: 'getHanchanDetail',
                data: { hanchanId: hanchanId },
            });
            const result = res.result;
            if (!(result === null || result === void 0 ? void 0 : result.success) || !result.data) {
                wx.showToast({ title: result.message || '加载失败', icon: 'none' });
                wx.navigateBack();
                return;
            }
            const { hanchan } = result.data;
            this.setData({ hanchanId: hanchan._id || hanchan.id });
            // 直接用返回数据渲染，省掉二次请求
            this.renderData(result.data);
            this.startPolling();
        }
        catch (err) {
            console.error('[hanchanInput] init failed:', err);
            wx.showToast({ title: '加载半庄失败，请检查网络', icon: 'none' });
            wx.navigateBack();
        }
        finally {
            this.setData({ loading: false });
        }
    },
    /** 用云函数返回的数据直接渲染 */
    renderData(data) {
        var _a;
        const { hanchan, room, profiles: profileList } = data;
        // ★ 半庄已结算：自动回到房间页
        if (hanchan.status === 'confirmed' || hanchan.status === 'locked') {
            if (!this._navigatedBack) {
                this._navigatedBack = true;
                this.stopPolling();
                wx.showToast({ title: '结算完成', icon: 'success' });
                setTimeout(function () { wx.navigateBack({ delta: 1 }); }, 800);
            }
            return;
        }
        const inputs = hanchan.inputs || [];
        const memberIds = room.memberUserIds || [];
        // 构建 profileMap
        const profileMap = {};
        for (const p of (profileList || [])) {
            profileMap[p.id] = p;
        }
        // 构建玩家行
        const currentUserId = ((_a = this.data.currentUser) === null || _a === void 0 ? void 0 : _a.id) || '';
        const playerRows = memberIds.map((uid) => {
            const profile = profileMap[uid] || { nickname: `玩家_${uid.slice(0, 4)}`, avatarUrl: '' };
            const input = inputs.find((i) => i.userId === uid);
            // 解析服务器上的 limitTag（逗号分隔 → 数组）
            const serverTag = (input === null || input === void 0 ? void 0 : input.limitTag) || '';
            const parsedTags = serverTag.split(',').filter(function (t) { return t; });
            return {
                userId: uid,
                nickname: profile.nickname || `玩家_${uid.slice(0, 4)}`,
                avatarUrl: profile.avatarUrl || '',
                seat: (input === null || input === void 0 ? void 0 : input.seat) || '',
                finalPoint: (input === null || input === void 0 ? void 0 : input.finalPoint) !== undefined ? String(input.finalPoint) : '',
                limitTags: parsedTags,
                submitted: !!(input === null || input === void 0 ? void 0 : input.submittedAt),
                isMe: uid === currentUserId,
            };
        });
        // 当前玩家预填
        const myRow = playerRows.find((r) => r.isMe);
        const allSubmitted = playerRows.every((r) => r.submitted);
        const remainingCount = 4 - playerRows.filter((r) => r.submitted).length;
        // 校验
        const { passed, error } = this.checkValidations(allSubmitted, playerRows);
        // 基础数据始终更新
        const updates = {
            playerRows,
            allSubmitted,
            validationPassed: passed,
            validationError: error,
            remainingCount,
            totalPoint: ((_a = room.rules) === null || _a === void 0 ? void 0 : _a.totalPoint) || 100000,
        };
        // ★ 只在首次数据加载时用服务器数据恢复当前用户的编辑态；之后轮询不再覆盖本地输入
        if (!this._initialDataLoaded && myRow && myRow.submitted) {
            updates.seat = (myRow === null || myRow === void 0 ? void 0 : myRow.seat) || '';
            updates.finalPoint = (myRow === null || myRow === void 0 ? void 0 : myRow.finalPoint) || '';
            updates.limitTags = (myRow === null || myRow === void 0 ? void 0 : myRow.limitTags) || [];
            var states = { baiman: false, sanbaiman: false, yakuman: false };
            for (var _i = 0, _b = updates.limitTags; _i < _b.length; _i++) {
                var t = _b[_i];
                if (states.hasOwnProperty(t))
                    states[t] = true;
            }
            updates.limitTagStates = states;
        }
        this._initialDataLoaded = true;
        this.setData(updates);
    },
    /** 轮询刷新：复用 renderData */
    async loadHanchanData() {
        try {
            const res = await wx.cloud.callFunction({
                name: 'getHanchanDetail',
                data: { hanchanId: this.data.hanchanId },
            });
            const result = res.result;
            if (!(result === null || result === void 0 ? void 0 : result.success) || !result.data) {
                console.error('[hanchanInput] getHanchanDetail failed:', result);
                return;
            }
            this.renderData(result.data);
        }
        catch (err) {
            console.error('[hanchanInput] loadHanchanData failed:', err);
        }
    },
    /** 校验结算条件 */
    checkValidations(allSubmitted, rows) {
        if (!allSubmitted) {
            return { passed: false, error: '等待所有玩家提交' };
        }
        // 校验：四人各有不同座位
        const seats = rows.map((r) => r.seat).filter(Boolean);
        const seatSet = new Set(seats);
        if (seatSet.size !== 4) {
            return { passed: false, error: '四人的座位必须各不同（東南西北各一人）' };
        }
        // 校验：分数总和
        const sum = rows.reduce((acc, r) => acc + (parseInt(r.finalPoint, 10) || 0), 0);
        const totalPoint = this.data.totalPoint;
        if (sum !== totalPoint) {
            const diff = sum - totalPoint;
            const suffix = diff > 0 ? `多出 ${diff} 分` : `缺少 ${-diff} 分`;
            return { passed: false, error: `四人总分 ${sum}，应为 ${totalPoint}（${suffix}）` };
        }
        return { passed: true, error: '' };
    },
    /** 3秒轮询，刷新其他玩家的提交状态 */
    startPolling() {
        this.stopPolling();
        this.data._pollTimer = setInterval(() => {
            this.loadHanchanData();
        }, 3000);
    },
    stopPolling() {
        if (this.data._pollTimer) {
            clearInterval(this.data._pollTimer);
            this.data._pollTimer = null;
        }
    },
    onSelectSeat(e) {
        const { seat } = e.currentTarget.dataset;
        this.setData({ seat });
    },

    /* ========= 自定义键盘 ========= */
    onOpenKeyboard() {
        const kbd = this.selectComponent('#kbd');
        if (kbd) kbd.open();
    },

    onKbdInput(e) {
        this.setData({ finalPoint: e.detail.value });
    },

    onKbdClose() {
        // 键盘关闭后的回调（可选）
    },

    onSelectLimitTag(e) {
        const { tag } = e.currentTarget.dataset;
        const states = Object.assign({}, this.data.limitTagStates);
        states[tag] = !states[tag];
        const limitTags = Object.keys(states).filter(function (k) { return states[k]; });
        this.setData({ limitTagStates: states, limitTags: limitTags });
    },
    /** 提交/更新当前玩家的输入（随时可修改） */
    async onSubmit() {
        if (!(0, auth_1.requireLogin)('需要登录'))
            return;
        const { roomId, finalPoint, seat, limitTags } = this.data;
        if (!finalPoint || !seat) {
            wx.showToast({ title: '请选择座位并输入点数', icon: 'none' });
            return;
        }
        this.setData({ submitting: true });
        try {
            const res = await wx.cloud.callFunction({
                name: 'submitHanchan',
                data: {
                    roomId,
                    hanchanId: this.data.hanchanId,
                    finalPoint: parseInt(finalPoint, 10),
                    seat,
                    limitTag: limitTags.join(','),
                },
            });
            const result = res.result;
            if (result === null || result === void 0 ? void 0 : result.success) {
                wx.showToast({ title: '已更新', icon: 'success' });
                await this.loadHanchanData();
            }
            else {
                wx.showToast({ title: (result === null || result === void 0 ? void 0 : result.message) || '提交失败', icon: 'none' });
            }
        }
        catch (err) {
            wx.showToast({ title: '更新失败，请检查网络', icon: 'none' });
        }
        finally {
            this.setData({ submitting: false });
        }
    },
    /** 发起结算 */
    async onCalculate() {
        if (!(0, auth_1.requireLogin)('需要登录'))
            return;
        this.setData({ submitting: true });
        try {
            const res = await wx.cloud.callFunction({
                name: 'confirmHanchan',
                data: { roomId: this.data.roomId },
            });
            const result = res.result;
            if (result === null || result === void 0 ? void 0 : result.success) {
                wx.showToast({ title: '结算完成', icon: 'success' });
                // 异步触发成就判定（不阻塞用户操作），对全桌每个玩家扫描
                var calculatedScores = (result === null || result === void 0 ? void 0 : result.data && result.data.calculatedScores) || [];
                var playerIds_1 = Array.from(new Set(calculatedScores.map(function (s) { return s.userId; }).filter(Boolean)));
                if (playerIds_1.length > 0) {
                    Promise.all(playerIds_1.map(function (userId) {
                        return wx.cloud.callFunction({ name: 'checkAchievements', data: { userId: userId } }).catch(function () { });
                    })).catch(function () { });
                }
                // 单局 ≥5w 分 → 提示抽奖次数派发
                var grants = ((result === null || result === void 0 ? void 0 : result.data && result.data.tileDrawGrants) || []);
                if (grants.length > 0) {
                    var detail = grants.map(function (g) { return (g.nickname || '玩家') + '（' + g.finalPoint + ' 分）'; }).join('、');
                    wx.showModal({
                        title: '🎉 单局超过 5w 分',
                        content: detail + '\n小游戏抽奖次数 +1',
                        showCancel: false,
                        confirmText: '回房间',
                        complete: function () {
                            setTimeout(function () {
                                wx.navigateBack({ delta: 1 });
                            }, 200);
                        },
                    });
                }
                else {
                    setTimeout(function () {
                        wx.navigateBack({ delta: 1 });
                    }, 800);
                }
            }
            else {
                wx.showToast({ title: (result === null || result === void 0 ? void 0 : result.message) || '结算失败', icon: 'none' });
            }
        }
        catch (err) {
            wx.showToast({ title: '结算失败，请检查网络', icon: 'none' });
        }
        finally {
            this.setData({ submitting: false });
        }
    },
});
