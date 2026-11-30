"use strict";
Object.defineProperty(exports, "__esModule", { value: true });

const { bindContentPageTheme } = require('../../utils/homeTheme');
const WEEK_CN = ['日', '一', '二', '三', '四', '五', '六'];

/** 北京时间今天 YYYY-MM-DD（与云函数口径一致） */
function bjTodayStr() {
    const d = new Date(Date.now() + 8 * 3600 * 1000);
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
}

/**
 * 名单排序：已勾选 → 普通玩家 → 昵称以「玩家」开头的账号
 * 同组内保持名单原顺序（用原始下标做稳定排序的兜底）
 */
function sortRoster(list) {
    var indexed = list.map(function (u, i) {
        return { u: u, i: i };
    });
    indexed.sort(function (a, b) {
        // 1. 已勾选的排最前
        if (a.u.selected !== b.u.selected)
            return a.u.selected ? -1 : 1;
        // 2. 以「玩家」开头的默认后置
        var aIsPlayer = (a.u.nickname || '').indexOf('玩家') === 0;
        var bIsPlayer = (b.u.nickname || '').indexOf('玩家') === 0;
        if (aIsPlayer !== bIsPlayer)
            return aIsPlayer ? 1 : -1;
        // 3. 同组按原顺序
        return a.i - b.i;
    });
    return indexed.map(function (x) { return x.u; });
}

function dateLabel(dateStr) {
    const today = bjTodayStr();
    const d = new Date(dateStr + 'T00:00:00Z');
    const md = Number(dateStr.split('-')[1]) + '月' + Number(dateStr.split('-')[2]) + '日';
    const weekday = '周' + WEEK_CN[d.getUTCDay()];
    // 明天判断：今天+1（按北京时间）
    const t = new Date(Date.now() + 8 * 3600 * 1000);
    t.setUTCDate(t.getUTCDate() + 1);
    const tomorrow = t.getUTCFullYear() + '-' + String(t.getUTCMonth() + 1).padStart(2, '0') + '-' + String(t.getUTCDate()).padStart(2, '0');
    if (dateStr === today)
        return '今天 · ' + md;
    if (dateStr === tomorrow)
        return '明天 · ' + md;
    return md + ' · ' + weekday;
}

Page({
    data: {
        homeTheme: 'classic',
        today: '',
        playDate: '',
        playDateLabel: '',
        startTime: '',
        endTime: '',
        note: '',
        // 名单（selected 在 JS 预计算：WXML 不支持方法调用）
        roster: [],
        visibleRoster: [],
        searchKey: '',
        selectedCount: 0,
        canSubmit: false,
        submitting: false,
        // 编辑模式：从预约卡「编辑」带 rid 进入
        isEdit: false,
        editId: '',
    },

    onLoad(options) {
        const today = bjTodayStr();
        this.setData({
            today,
            playDate: today,
            playDateLabel: dateLabel(today),
            canSubmit: true, // 默认日期=今天，可直接提交
        });
        if (options && options.rid) {
            this.setData({ isEdit: true, editId: options.rid });
            wx.setNavigationBarTitle({ title: '编辑预约' });
            this.loadReservation(options.rid);
        }
        this.loadRoster();
    },

    onShow() {
        bindContentPageTheme(this, wx);
    },

    /** 编辑模式：拉取预约详情并预填表单 */
    async loadReservation(rid) {
        try {
            const res = await wx.cloud.callFunction({
                name: 'reservation',
                data: { action: 'detail', reservationId: rid },
            });
            const result = res.result;
            if (!(result && result.success)) {
                wx.showToast({ title: (result && result.message) || '加载失败', icon: 'none' });
                setTimeout(() => wx.navigateBack(), 800);
                return;
            }
            if (!result.data.canEdit) {
                wx.showToast({ title: '只有发起人或已加入的成员可以修改', icon: 'none' });
                setTimeout(() => wx.navigateBack(), 800);
                return;
            }
            const item = result.data.item;
            // 回填基准优先用 selectedIds（= 全部参与人，含外部自己点进来的人）
            this._editInviteeIds = result.data.selectedIds || item.inviteeIds || [];
            this.setData({
                playDate: item.playDate,
                playDateLabel: dateLabel(item.playDate),
                startTime: item.startTime || '',
                endTime: item.endTime || '',
                note: item.note || '',
            });
            // 名单可能还没回来，回来后自动回填勾选态
            this.applyInviteeSelection();
        }
        catch (err) {
            console.error('[reservationCreate] loadReservation failed:', err);
            wx.showToast({ title: '加载失败', icon: 'none' });
            setTimeout(() => wx.navigateBack(), 800);
        }
    },

    /** 把编辑态的人员 id 回填到勾选态（selected 预计算） */
    applyInviteeSelection() {
        const ids = this._editInviteeIds;
        if (!ids || !ids.length || !this.data.roster.length)
            return;
        const roster = this.data.roster.map(function (u) {
            return Object.assign({}, u, { selected: ids.indexOf(u.id) >= 0 });
        });
        this.setData({ roster: roster });
        this.refreshVisible();
    },

    /** 拉取人员名单 */
    async loadRoster() {
        try {
            const res = await wx.cloud.callFunction({
                name: 'reservation',
                data: { action: 'roster' },
            });
            const result = res.result;
            if (result && result.success) {
                const roster = (result.data.list || []).map(function (u) {
                    return {
                        id: u.id,
                        nickname: u.nickname,
                        avatarUrl: u.avatarUrl,
                        initial: (u.nickname || '').slice(0, 1),
                        selected: false, // 勾选态预计算
                    };
                });
                this.setData({ roster: roster });
                // 编辑模式下名单回来后回填勾选态（内部会刷新可见列表）
                this.applyInviteeSelection();
                this.refreshVisible();
            }
            else {
                wx.showToast({ title: (result ? result.message : '名单加载失败'), icon: 'none' });
            }
        }
        catch (err) {
            console.error('[reservationCreate] loadRoster failed:', err);
            wx.showToast({ title: '名单加载失败', icon: 'none' });
        }
    },

    /** 日期 */
    onDateChange(e) {
        const v = e.detail.value;
        this.setData({ playDate: v, playDateLabel: dateLabel(v) });
        this.refreshCanSubmit();
    },

    /** 时间 */
    onStartTimeChange(e) {
        this.setData({ startTime: e.detail.value });
        this.refreshCanSubmit();
    },
    onEndTimeChange(e) {
        this.setData({ endTime: e.detail.value });
        this.refreshCanSubmit();
    },
    onClearTime() {
        this.setData({ startTime: '', endTime: '' });
    },

    /** 按搜索词过滤 + 排序，刷新可见名单与已选计数 */
    refreshVisible() {
        const key = (this.data.searchKey || '').trim().toLowerCase();
        const matched = this.data.roster.filter(function (u) {
            return !key || (u.nickname || '').toLowerCase().indexOf(key) >= 0;
        });
        this.setData({
            visibleRoster: sortRoster(matched),
            selectedCount: this.data.roster.filter(function (u) { return u.selected; }).length,
        });
    },

    /** 搜索过滤 */
    onSearchInput(e) {
        this.setData({ searchKey: e.detail.value });
        this.refreshVisible();
    },
    onClearSearch() {
        this.setData({ searchKey: '' });
        this.refreshVisible();
    },

    /** 勾选/取消人员（selected 全量重算，避免漏同步） */
    onToggleUser(e) {
        const id = e.currentTarget.dataset.id;
        const roster = this.data.roster.map(function (u) {
            if (u.id === id)
                return Object.assign({}, u, { selected: !u.selected });
            return u;
        });
        this.setData({ roster: roster });
        // 勾选后立即重排：已选的人跳到最前
        this.refreshVisible();
        this.refreshCanSubmit();
    },

    /** 备注 */
    onNoteInput(e) {
        this.setData({ note: e.detail.value });
    },

    refreshCanSubmit() {
        const ok = !!this.data.playDate &&
            (!this.data.startTime || !this.data.endTime || this.data.endTime > this.data.startTime);
        this.setData({ canSubmit: ok });
    },

    /** 提交 */
    async onSubmit() {
        if (this.data.submitting)
            return;
        if (!this.data.playDate) {
            wx.showToast({ title: '请选择日期', icon: 'none' });
            return;
        }
        if (this.data.startTime && this.data.endTime && this.data.endTime <= this.data.startTime) {
            wx.showToast({ title: '结束时间需晚于开始时间', icon: 'none' });
            return;
        }
        this.setData({ submitting: true });
        wx.showLoading({ title: this.data.isEdit ? '保存中...' : '发起中...', mask: true });
        try {
            const inviteeIds = this.data.roster
                .filter(function (u) { return u.selected; })
                .map(function (u) { return u.id; });
            const payload = {
                playDate: this.data.playDate,
                startTime: this.data.startTime,
                endTime: this.data.endTime,
                note: this.data.note,
                inviteeIds: inviteeIds,
            };
            const res = await wx.cloud.callFunction({
                name: 'reservation',
                data: this.data.isEdit
                    ? Object.assign({ action: 'update', reservationId: this.data.editId }, payload)
                    : Object.assign({ action: 'create' }, payload),
            });
            wx.hideLoading();
            const result = res.result;
            if (result && result.success) {
                wx.showToast({ title: this.data.isEdit ? '预约已更新' : '预约已发起', icon: 'success' });
                setTimeout(function () {
                    wx.navigateBack();
                }, 800);
            }
            else {
                this.setData({ submitting: false });
                wx.showToast({ title: (result ? result.message : (this.data.isEdit ? '保存失败' : '发起失败')), icon: 'none' });
            }
        }
        catch (err) {
            wx.hideLoading();
            this.setData({ submitting: false });
            console.error('[reservationCreate] onSubmit failed:', err);
            wx.showToast({ title: this.data.isEdit ? '保存失败' : '发起失败', icon: 'none' });
        }
    },
});
