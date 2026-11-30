"use strict";
Object.defineProperty(exports, "__esModule", { value: true });

/**
 * 当前要发布的版本号 — 每次发版只改这一行，新建公告时自动带入。
 * 公告的版本号本身是可编辑字段，这里只是省去每次手打。
 */
const DEFAULT_VERSION = '2.4.0';

/** 公告时间显示（服务器 UTC+0，+8h 后用 UTC 方法读取） */
function formatAnnDate(ts) {
    if (!ts)
        return '';
    const d = new Date(ts + 8 * 3600 * 1000);
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth() + 1;
    const day = d.getUTCDate();
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const mm = String(d.getUTCMinutes()).padStart(2, '0');
    return y + '-' + String(m).padStart(2, '0') + '-' + String(day).padStart(2, '0') + ' ' + hh + ':' + mm;
}

/** 多行文本 → 条目数组（去空行、去重、限长） */
function parseItems(text) {
    const MAX_ITEMS = 12;
    const MAX_LEN = 120;
    const seen = {};
    const out = [];
    String(text || '')
        .split('\n')
        .forEach((line) => {
        const t = line.replace(/\s+/g, ' ').trim().slice(0, MAX_LEN);
        if (!t || seen[t])
            return;
        seen[t] = true;
        out.push(t);
    });
    return out.slice(0, MAX_ITEMS);
}

Page({
    data: {
        loading: true,
        list: [],
        publishedCount: 0,
        editing: false,
        saving: false,
        form: {
            id: '',
            version: '',
            title: '',
            itemsText: '',
            status: 'published',
        },
    },

    onLoad() {
        this.loadList();
    },

    /** 拉管理员列表（含草稿） */
    async loadList() {
        this.setData({ loading: true });
        try {
            const res = await wx.cloud.callFunction({
                name: 'announcement',
                data: { action: 'list' },
            });
            const r = res.result;
            if (!(r && r.success)) {
                const msg = (r && r.message) || '';
                // 权限被拒：不留在这页，直接退回首页（云函数白名单是唯一判据）
                if (msg.indexOf('无权限') >= 0) {
                    this.setData({ loading: false, list: [], publishedCount: 0 });
                    wx.showModal({
                        title: '无访问权限',
                        content: '版本公告只有管理员可以修改。',
                        showCancel: false,
                        success: () => wx.navigateBack(),
                    });
                    return;
                }
                wx.showToast({ title: msg || '加载失败', icon: 'none' });
                this.setData({ loading: false, list: [], publishedCount: 0 });
                return;
            }
            const list = (r.data.list || []).map((x) => ({
                id: x.id,
                version: x.version || '',
                title: x.title || '',
                items: x.items || [],
                status: x.status || 'published',
                publishedAt: x.publishedAt || 0,
                updatedAt: x.updatedAt || 0,
                verLabel: x.version ? 'v' + x.version : '未填版本',
                statusLabel: x.status === 'draft' ? '草稿' : '已发布',
                count: (x.items || []).length,
                dateStr: formatAnnDate(x.publishedAt || x.updatedAt),
            }));
            this.setData({
                loading: false,
                list: list,
                publishedCount: list.filter((x) => x.status === 'published').length,
            });
        }
        catch (err) {
            console.error('[adminAnnouncement] loadList failed:', err);
            this.setData({ loading: false });
            wx.showToast({ title: '云函数 announcement 未部署', icon: 'none' });
        }
    },

    onNew() {
        this.setData({
            editing: true,
            form: { id: '', version: DEFAULT_VERSION, title: '', itemsText: '', status: 'published' },
        });
    },

    onEdit(e) {
        const id = e.currentTarget.dataset.id;
        const row = this.data.list.find((x) => x.id === id);
        if (!row)
            return;
        this.setData({
            editing: true,
            form: {
                id: row.id,
                version: row.version,
                title: row.title,
                itemsText: (row.items || []).join('\n'),
                status: row.status === 'draft' ? 'draft' : 'published',
            },
        });
    },

    onCancel() {
        this.setData({ editing: false });
    },

    onFieldInput(e) {
        const field = e.currentTarget.dataset.field;
        if (!field)
            return;
        this.setData({ ['form.' + field]: e.detail.value });
    },

    onPickStatus(e) {
        const status = e.currentTarget.dataset.status === 'draft' ? 'draft' : 'published';
        this.setData({ 'form.status': status });
    },

    async onSave() {
        if (this.data.saving)
            return;
        const form = this.data.form;
        const title = String(form.title || '').trim();
        const items = parseItems(form.itemsText);
        if (!title) {
            wx.showToast({ title: '请填写标题', icon: 'none' });
            return;
        }
        if (items.length === 0) {
            wx.showToast({ title: '至少写一条更新内容', icon: 'none' });
            return;
        }
        this.setData({ saving: true });
        try {
            const payload = {
                action: 'save',
                version: String(form.version || '').trim(),
                title: title,
                items: items,
                status: form.status,
            };
            if (form.id)
                payload.id = form.id;
            const res = await wx.cloud.callFunction({ name: 'announcement', data: payload });
            const r = res.result;
            if (r && r.success) {
                this.setData({ saving: false, editing: false });
                wx.showToast({ title: form.status === 'published' ? '已发布' : '已存草稿', icon: 'success' });
                this.loadList();
            }
            else {
                this.setData({ saving: false });
                wx.showModal({
                    title: '保存失败',
                    content: (r && r.message) || '未知错误',
                    showCancel: false,
                });
            }
        }
        catch (err) {
            console.error('[adminAnnouncement] save failed:', err);
            this.setData({ saving: false });
            wx.showModal({
                title: '保存失败',
                content: '云函数调用异常，确认 announcement 已部署到云端',
                showCancel: false,
            });
        }
    },

    onRemove(e) {
        const id = e.currentTarget.dataset.id;
        const title = e.currentTarget.dataset.title || '';
        if (!id)
            return;
        wx.showModal({
            title: '删除公告',
            content: '确定删除「' + title + '」？删除后用户端立即不再显示，数据保留可回退。',
            confirmText: '删除',
            confirmColor: '#fa5151',
            success: async (res) => {
                if (!res.confirm)
                    return;
                try {
                    wx.showLoading({ title: '删除中…', mask: true });
                    const r2 = await wx.cloud.callFunction({
                        name: 'announcement',
                        data: { action: 'remove', id: id },
                    });
                    wx.hideLoading();
                    const rr = r2.result;
                    if (rr && rr.success) {
                        wx.showToast({ title: '已删除', icon: 'success' });
                        this.loadList();
                    }
                    else {
                        wx.showToast({ title: (rr && rr.message) || '删除失败', icon: 'none' });
                    }
                }
                catch (err) {
                    wx.hideLoading();
                    console.error('[adminAnnouncement] remove failed:', err);
                    wx.showToast({ title: '删除失败', icon: 'none' });
                }
            },
        });
    },
});
