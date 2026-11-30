"use strict";
Object.defineProperty(exports, "__esModule", { value: true });

/** 北京时间工具：今天 / 明天等标签在 JS 侧预计算（WXML 不支持方法调用） */
const { bindContentPageTheme } = require('../../utils/homeTheme');
const WEEK_CN = ['日', '一', '二', '三', '四', '五', '六'];

function bjNow() {
    return new Date(Date.now() + 8 * 3600 * 1000);
}

/** 北京时间日期字符串 YYYY-MM-DD */
function bjDateStr(offsetDays) {
    const d = bjNow();
    if (offsetDays)
        d.setUTCDate(d.getUTCDate() + offsetDays);
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
}

/** 给预约补展示字段：dateLabel / tagLabel / isToday / 头像初始字 */
function decorate(item, today, tomorrow) {
    const isToday = item.playDate === today;
    const isTomorrow = item.playDate === tomorrow;
    const weekday = '周' + WEEK_CN[new Date(item.playDate + 'T00:00:00Z').getUTCDay()];
    const timeRange = item.startTime ? (item.startTime + (item.endTime ? '–' + item.endTime : '')) : '';
    let dateLabel;
    if (isToday)
        dateLabel = '今天';
    else if (isTomorrow)
        dateLabel = '明天';
    else {
        const parts = item.playDate.split('-');
        dateLabel = Number(parts[1]) + '月' + Number(parts[2]) + '日 · ' + weekday;
    }
    if (timeRange)
        dateLabel += ' ' + timeRange;
    const tagLabel = isToday ? '今天' : (isTomorrow ? '明天' : weekday);
    const joinedUsers = (item.joinedUsers || []).map(function (u) {
        u.initial = (u.nickname || '').slice(0, 1);
        return u;
    });
    return Object.assign(Object.assign({}, item), { joinedUsers: joinedUsers, dateLabel: dateLabel, tagLabel: tagLabel, isToday: isToday, creatorInitial: (item.creator.nickname || '').slice(0, 1) });
}

Page({
    data: {
        loading: true,
        homeTheme: 'classic',
        list: [],
        highlightId: '',
        // rid：从分享卡片带进来，定位高亮某条预约
        rid: '',
        // filter=mine：只显示我发起或已加入的预约
        onlyMine: false,
        // 参与人员弹窗
        detailVisible: false,
        detailItem: null,
        // 当前登录用户的 users._id（用于在弹窗里标「我」）
        myUserId: '',
    },
    onLoad(options) {
        // 分享卡片带 rid；扫小程序码进入时带 scene
        const rid = (options && (options.rid || options.scene)) || '';
        const onlyMine = !!(options && options.filter === 'mine');
        this.setData({ onlyMine: onlyMine });
        if (onlyMine) {
            wx.setNavigationBarTitle({ title: '我的预约' });
        }
        if (rid) {
            this.setData({ rid: decodeURIComponent(rid) });
        }
    },
    onShow() {
        bindContentPageTheme(this, wx);
        this.loadList();
        this.startPolling();
    },
    onHide() {
        this.stopPolling();
    },
    onUnload() {
        this.stopPolling();
    },
    /** 下拉刷新 */
    onPullDownRefresh() {
        this.loadList().then(function () {
            wx.stopPullDownRefresh();
        });
    },
    /** 30s 轮询，保持"实时同步"体感 */
    startPolling() {
        this.stopPolling();
        this._pollTimer = setInterval(() => {
            this.loadList(true);
        }, 30000);
    },
    stopPolling() {
        if (this._pollTimer) {
            clearInterval(this._pollTimer);
            this._pollTimer = null;
        }
    },
    /** 加载预约列表；silent = 轮询静默模式（不显示 loading，不打断操作） */
    async loadList(silent) {
        if (!silent) {
            this.setData({ loading: this.data.list.length === 0 });
        }
        try {
            const res = await wx.cloud.callFunction({
                name: 'reservation',
                data: { action: 'list' },
            });
            const result = res.result;
            if (result && result.success) {
                const today = result.data.today;
                const tomorrow = bjDateStr(1);
                const sourceList = result.data.list || [];
                const filteredList = this.data.onlyMine
                    ? sourceList.filter(function (item) { return item.mine || item.joined; })
                    : sourceList;
                const list = filteredList.map(function (item) { return decorate(item, today, tomorrow); });
                this.setData({ list: list, loading: false, myUserId: result.data.myUserId || this.data.myUserId });
                // 分享卡片带 rid：首帧后定位高亮
                const rid = this.data.rid;
                if (rid) {
                    const hit = list.some(function (item) { return item.id === rid; });
                    if (hit) {
                        this.setData({ highlightId: rid });
                        setTimeout(() => {
                            this.setData({ highlightId: '' });
                        }, 3000);
                    }
                }
            }
            else {
                this.setData({ loading: false });
                if (!silent)
                    wx.showToast({ title: (result ? result.message : '加载失败'), icon: 'none' });
            }
        }
        catch (err) {
            console.error('[reservation] loadList failed:', err);
            this.setData({ loading: false });
            if (!silent)
                wx.showToast({ title: '加载失败', icon: 'none' });
        }
    },
    onNavigateCreate() {
        wx.navigateTo({ url: '/pages/reservationCreate/index' });
    },
    /** 头像加载失败 → 回退到昵称首字占位（不再留空圆圈） */
    onAvatarError(e) {
        const d = e.currentTarget.dataset;
        if (d.kind === 'creator') {
            this.setData({ ['list[' + d.r + '].creator.avatarUrl']: '' });
        }
        else {
            this.setData({ ['list[' + d.r + '].joinedUsers[' + d.u + '].avatarUrl']: '' });
        }
    },
    /** 点击卡片 → 打开参与人员弹窗 */
    onShowDetail(e) {
        const idx = e.currentTarget.dataset.index;
        const item = this.data.list[idx];
        if (!item)
            return;
        this.setData({
            detailItem: Object.assign({}, item, { myUserId: this.data.myUserId }),
            detailVisible: true,
        });
    },
    onCloseDetail() {
        this.setData({ detailVisible: false });
    },
    /** 弹窗内点击某行 → 复制该用户 ID */
    onCopyUserId(e) {
        const uid = e.currentTarget.dataset.uid;
        if (!uid)
            return;
        wx.setClipboardData({ data: uid });
    },
    /** 阻止弹窗内容点击冒泡到遮罩 */
    noop() { },
    /** 弹窗内 → 生成海报（可发 QQ） */
    onGoPoster() {
        const item = this.data.detailItem;
        if (!item || !item.id)
            return;
        this.setData({ detailVisible: false });
        wx.navigateTo({ url: '/pages/reservationPoster/index?rid=' + item.id });
    },
    /** 发起人编辑预约 → 复用新建页的编辑模式 */
    onEdit(e) {
        const id = e.currentTarget.dataset.id;
        wx.navigateTo({ url: '/pages/reservationCreate/index?rid=' + id });
    },
    /** 加入 / 退出（乐观更新 + 云端写） */
    async onToggleJoin(e) {
        const id = e.currentTarget.dataset.id;
        const mine = !!e.currentTarget.dataset.mine;
        const item = this.data.list.find(function (x) { return x.id === id; });
        if (!item)
            return;
        if (item.joined) {
            // 退出（发起人也可退出：身份自动移交给最近加入的成员）
            const res = await wx.showModal({
                title: mine ? '退出预约（我是发起人）' : '退出预约',
                content: mine
                    ? '退出后你的发起人身份会移交给最近加入的成员。若没有其他成员，该预约将自动取消。确定退出吗？'
                    : '确定退出这个牌局预约吗？',
                confirmText: '退出',
                confirmColor: '#fa5151',
            });
            if (!res.confirm)
                return;
            try {
                wx.showLoading({ title: '退出中...', mask: true });
                const out = await wx.cloud.callFunction({
                    name: 'reservation',
                    data: { action: 'leave', reservationId: id },
                });
                wx.hideLoading();
                const r = out.result;
                if (r && r.success) {
                    let tip = '已退出';
                    if (r.data && r.data.cancelled)
                        tip = '已退出，无其他成员故预约取消';
                    else if (r.data && r.data.transferred)
                        tip = '已退出，发起人已移交';
                    wx.showToast({ title: tip, icon: 'none' });
                    this.loadList(true);
                }
                else {
                    wx.showToast({ title: (r ? r.message : '退出失败'), icon: 'none' });
                    this.loadList(true);
                }
            }
            catch (err) {
                wx.hideLoading();
                wx.showToast({ title: '退出失败', icon: 'none' });
            }
        }
        else {
            // 加入
            try {
                wx.showLoading({ title: '加入中...', mask: true });
                const res2 = await wx.cloud.callFunction({
                    name: 'reservation',
                    data: { action: 'join', reservationId: id },
                });
                wx.hideLoading();
                const result = res2.result;
                if (result && result.success) {
                    wx.showToast({ title: '已加入，开桌见！', icon: 'success' });
                    this.loadList(true);
                }
                else {
                    wx.showToast({ title: (result ? result.message : '加入失败'), icon: 'none' });
                    this.loadList(true);
                }
            }
            catch (err) {
                wx.hideLoading();
                wx.showToast({ title: '加入失败', icon: 'none' });
            }
        }
    },
    /** 发起人取消预约 */
    onCancel(e) {
        const id = e.currentTarget.dataset.id;
        wx.showModal({
            title: '取消预约',
            content: '确定取消这个预约吗？取消后所有人不再可见。',
            confirmText: '取消预约',
            confirmColor: '#fa5151',
            success: async (res) => {
                if (!res.confirm)
                    return;
                try {
                    wx.showLoading({ title: '取消中...', mask: true });
                    const res2 = await wx.cloud.callFunction({
                        name: 'reservation',
                        data: { action: 'cancel', reservationId: id },
                    });
                    wx.hideLoading();
                    const result = res2.result;
                    if (result && result.success) {
                        wx.showToast({ title: '已取消', icon: 'success' });
                        this.loadList(true);
                    }
                    else {
                        wx.showToast({ title: (result ? result.message : '取消失败'), icon: 'none' });
                    }
                }
                catch (err) {
                    wx.hideLoading();
                    wx.showToast({ title: '取消失败', icon: 'none' });
                }
            },
        });
    },
    /** 转发：分享某条预约卡片，path 带 rid 定位 */
    onShareAppMessage(e) {
        let item = null;
        if (e && e.target && e.target.dataset && typeof e.target.dataset.index !== 'undefined') {
            item = this.data.list[e.target.dataset.index];
        }
        else if (this.data.list.length > 0) {
            item = this.data.list[0];
        }
        if (!item) {
            return {
                title: '【约桌】来打麻将，凑个人数',
                path: '/pages/reservation/index',
            };
        }
        const when = item.dateLabel;
        // 不用 avatarUrl 做分享图：cloud:// 协议不被分享卡片支持，走默认截图
        return {
            title: '【约桌】' + when + ' 打牌，' + item.creator.nickname + '叫你来凑桌',
            path: '/pages/reservation/index?rid=' + item.id,
        };
    },
});
