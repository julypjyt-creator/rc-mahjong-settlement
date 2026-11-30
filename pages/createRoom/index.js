"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const index_1 = require("../../types/index");
const auth_1 = require("../../services/auth");
const { bindContentPageTheme } = require('../../utils/homeTheme');
const RULE_FIELDS = [
    { key: 'rankPoint1', label: '第 1 位顺位分', tip: '一位玩家得分' },
    { key: 'rankPoint2', label: '第 2 位顺位分', tip: '二位玩家得分' },
    { key: 'rankPoint3', label: '第 3 位顺位分', tip: '三位玩家得分' },
    { key: 'rankPoint4', label: '第 4 位顺位分', tip: '四位玩家得分' },
    { key: 'multiplier', label: '倍数', tip: '最终得分的倍数' },
    { key: 'bonus', label: 'Bonus', tip: '额外加成系数' },
    { key: 'totalPoint', label: '总分数', tip: '四人点数合计基准' },
];
const PRESETS = {
    m: {
        rankPoint1: 45000, rankPoint2: 5000, rankPoint3: -15000, rankPoint4: -35000,
        multiplier: 1, bonus: 0, totalPoint: 100000, seatBreakTie: false,
        label: 'M规',
    },
    high: {
        rankPoint1: 25000, rankPoint2: 5000, rankPoint3: -15000, rankPoint4: -35000,
        multiplier: 1, bonus: 0, totalPoint: 120000, seatBreakTie: false,
        label: '最高位战',
    },
    c: {
        rankPoint1: 7000, rankPoint2: -1000, rankPoint3: -9000, rankPoint4: -17000,
        multiplier: 1, bonus: 1, totalPoint: 120000, seatBreakTie: false,
        label: 'C规',
    },
};
Page({
    data: {
        homeTheme: 'classic',
        rules: { ...index_1.DEFAULT_ROOM_RULES },
        fields: RULE_FIELDS,
        submitting: false,
        presetActive: '',
        // 自定义键盘
        kbdField: '',   // 当前正在编辑的字段名
        kbdValue: '',   // 键盘当前显示的值
        // 编辑模式：从房间页「修改规则」带 roomId 进入
        isEdit: false,
        editRoomId: '',
        editRoomCode: '',
    },
    onLoad(options) {
        // 编辑模式：预填房间当前规则
        if (options && options.roomId) {
            this.setData({ isEdit: true, editRoomId: options.roomId });
            wx.setNavigationBarTitle({ title: '修改房间规则' });
            this.loadRoomRules(options.roomId);
        }
        // 确保登录守卫在 onShow 时也生效
    },
    onShow() {
        bindContentPageTheme(this, wx);
    },
    /** 编辑模式：拉取房间当前规则 */
    async loadRoomRules(roomId) {
        try {
            wx.showLoading({ title: '加载中...', mask: true });
            const res = await wx.cloud.callFunction({
                name: 'getRoomDetail',
                data: { roomId },
            });
            wx.hideLoading();
            const result = res.result;
            if (result === null || result === void 0 ? void 0 : result.success) {
                const room = result.data.room;
                if (room.status !== 'active') {
                    wx.showToast({ title: '房间已解散，无法修改', icon: 'none' });
                    setTimeout(() => wx.navigateBack(), 800);
                    return;
                }
                this.setData({
                    rules: Object.assign(Object.assign({}, index_1.DEFAULT_ROOM_RULES), room.rules),
                    presetActive: room.ruleMode && room.ruleMode !== 'default' ? room.ruleMode : '',
                    editRoomCode: room.code,
                });
            }
            else {
                wx.showToast({ title: (result === null || result === void 0 ? void 0 : result.message) || '加载失败', icon: 'none' });
                setTimeout(() => wx.navigateBack(), 800);
            }
        }
        catch (err) {
            wx.hideLoading();
            console.error('[createRoom] loadRoomRules failed:', err);
            wx.showToast({ title: '加载失败', icon: 'none' });
            setTimeout(() => wx.navigateBack(), 800);
        }
    },
    // ===== 自定义键盘 =====
    onOpenKeyboard(e) {
        const field = e.currentTarget.dataset.field;
        const current = this.data.rules[field];
        this.setData({
            kbdField: field,
            kbdValue: String(current !== undefined ? current : ''),
        });
        this.selectComponent('#create-kbd').open();
    },
    onKbdInput(e) {
        const { value } = e.detail;
        this.setData({ kbdValue: value });
    },
    onKbdClose() {
        const { kbdField, kbdValue } = this.data;
        if (!kbdField) return;
        const raw = kbdValue;
        if (raw === '' || raw === '-') {
            // 空值不写入，直接关闭
            this.setData({ kbdField: '', kbdValue: '' });
            return;
        }
        const value = parseInt(raw, 10);
        if (!isNaN(value)) {
            this.setData({
                [`rules.${kbdField}`]: value,
                kbdField: '',
                kbdValue: '',
                presetActive: '',
            });
        } else {
            this.setData({ kbdField: '', kbdValue: '' });
        }
    },
    onTieChange(e) {
        this.setData({
            'rules.seatBreakTie': e.detail.value,
            presetActive: '',
        });
    },
    /**
     * 预设模式点击
     */
    onPresetTap(e) {
        const key = e.currentTarget.dataset.preset;
        const preset = PRESETS[key];
        if (!preset) return;
        // 如果已经选中，取消选中（恢复默认）
        if (this.data.presetActive === key) {
            this.setData({
                rules: { ...index_1.DEFAULT_ROOM_RULES },
                presetActive: '',
            });
            return;
        }
        this.setData({
            rules: { ...preset },
            presetActive: key,
        });
    },
    /**
     * 重置为默认规则
     */
    onReset() {
        wx.showModal({
            title: '重置规则',
            content: '确定要将所有规则恢复为默认值吗？',
            success: (res) => {
                if (res.confirm) {
                    this.setData({ rules: { ...index_1.DEFAULT_ROOM_RULES }, presetActive: '' });
                }
            },
        });
    },
    /**
     * 提交：编辑模式 → updateRoomRules；创建模式 → createRoom
     */
    async onSubmit() {
        var _a, _b;
        const user = (0, auth_1.requireLogin)(this.data.isEdit ? '需要登录后才能修改规则' : '需要登录后才能创建房间');
        if (!user)
            return;
        // 防止重复提交
        if (this.data.submitting)
            return;
        // 表单验证
        const errors = this.validateForm();
        if (errors.length > 0) {
            wx.showToast({ title: errors[0], icon: 'none', duration: 2500 });
            return;
        }
        this.setData({ submitting: true });
        // ===== 编辑模式 =====
        if (this.data.isEdit) {
            try {
                wx.showLoading({ title: '保存中...', mask: true });
                const res = await wx.cloud.callFunction({
                    name: 'updateRoomRules',
                    data: {
                        roomId: this.data.editRoomId,
                        rules: this.data.rules,
                        ruleMode: this.data.presetActive || 'default',
                    },
                });
                wx.hideLoading();
                const result = res.result;
                if (result === null || result === void 0 ? void 0 : result.success) {
                    wx.showToast({ title: '规则已更新', icon: 'success' });
                    setTimeout(() => wx.navigateBack(), 800);
                }
                else {
                    wx.showToast({ title: (result === null || result === void 0 ? void 0 : result.message) || '保存失败，请重试', icon: 'none', duration: 2500 });
                }
            }
            catch (err) {
                wx.hideLoading();
                console.error('[createRoom] updateRoomRules failed:', err);
                wx.showToast({ title: '保存失败，请检查网络', icon: 'none' });
            }
            finally {
                this.setData({ submitting: false });
            }
            return;
        }
        // ===== 创建模式（原逻辑不动） =====
        wx.showLoading({ title: '创建中...', mask: true });
        try {
            const res = await wx.cloud.callFunction({
                name: 'createRoom',
                data: { rules: this.data.rules, ruleMode: this.data.presetActive || 'default' },
            });
            const result = res.result;
            if ((result === null || result === void 0 ? void 0 : result.success) && result.data) {
                const { id, code } = result.data;
                // 持久化 activeRoomId + 更新内存缓存
                wx.setStorageSync('activeRoomId', id);
                const app = getApp();
                app.setCurrentUser(Object.assign(Object.assign({}, user), { activeRoomId: id }));
                wx.hideLoading();
                wx.showToast({ title: `房间 ${code} 创建成功`, icon: 'success' });
                // 延迟跳转，让 toast 展示
                setTimeout(() => {
                    wx.redirectTo({ url: `/pages/room/index?id=${id}` });
                }, 800);
            }
            else {
                wx.hideLoading();
                wx.showToast({
                    title: (result === null || result === void 0 ? void 0 : result.message) || '创建失败，请重试',
                    icon: 'none',
                    duration: 2500,
                });
            }
        }
        catch (err) {
            console.error('[createRoom] failed:', err);
            wx.hideLoading();
            // 未初始化云开发的友好提示
            if (((_a = err === null || err === void 0 ? void 0 : err.errMsg) === null || _a === void 0 ? void 0 : _a.includes('cloud')) || ((_b = err === null || err === void 0 ? void 0 : err.message) === null || _b === void 0 ? void 0 : _b.includes('cloud'))) {
                wx.showModal({
                    title: '云开发未初始化',
                    content: '请先在 app.ts 中配置云环境 ID 并取消 initCloud 注释',
                    showCancel: false,
                });
            }
            else {
                wx.showToast({ title: '创建失败，请检查网络', icon: 'none' });
            }
        }
        finally {
            this.setData({ submitting: false });
        }
    },
    /**
     * 表单校验
     */
    validateForm() {
        const errors = [];
        const { rules } = this.data;
        for (const field of RULE_FIELDS) {
            const val = rules[field.key];
            if (val === '' || val === '-' || typeof val !== 'number' || isNaN(val)) {
                errors.push(`请填写「${field.label}」`);
                break;
            }
        }
        if (typeof rules.totalPoint === 'number' && rules.totalPoint <= 0) {
            errors.push('总分数必须大于 0');
        }
        if (typeof rules.multiplier === 'number' && rules.multiplier <= 0) {
            errors.push('倍数必须大于 0');
        }
        return errors;
    },
});
