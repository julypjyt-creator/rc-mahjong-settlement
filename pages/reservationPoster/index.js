"use strict";
Object.defineProperty(exports, "__esModule", { value: true });

const { bindContentPageTheme } = require('../../utils/homeTheme');
const WEEK_CN = ['日', '一', '二', '三', '四', '五', '六'];
// 海报逻辑尺寸（px），导出按 3 倍放大保证清晰
const W = 375;
const H = 560;
const DPR = 3;

function bjTodayStr() {
    const d = new Date(Date.now() + 8 * 3600 * 1000);
    return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0');
}

/** 海报用日期文案：10月30日 周五 19:00–23:00 */
function posterDate(item) {
    const p = item.playDate.split('-');
    const d = new Date(item.playDate + 'T00:00:00Z');
    let head = Number(p[1]) + '月' + Number(p[2]) + '日 周' + WEEK_CN[d.getUTCDay()];
    if (item.playDate === bjTodayStr())
        head = '今天 · ' + head;
    const time = item.startTime ? (item.startTime + (item.endTime ? '–' + item.endTime : '')) : '';
    return time ? head + ' ' + time : head;
}

Page({
    data: {
        homeTheme: 'classic',
        rid: '',
        loading: true,
        errMsg: '',
        item: null,
        dateText: '',
        canvasW: W,
        canvasH: H,
        saving: false,
        generated: false,
        // 屏宽不足 375 时的整体缩放系数（canvas 位图尺寸不变，仅视觉缩放）
        scale: 1,
        wrapH: H,
    },

    onLoad(options) {
        // 屏宽适配
        try {
            const sys = wx.getSystemInfoSync();
            const avail = sys.windowWidth - (30 / 750) * sys.windowWidth * 2;
            const scale = Math.min(1, avail / W);
            this.setData({ scale: Number(scale.toFixed(3)), wrapH: Math.round(H * scale) });
        }
        catch (e) { /* 取不到就按原尺寸 */ }

        const rid = (options && (options.rid || options.scene)) || '';
        this.setData({ rid });
        bindContentPageTheme(this, wx);
        if (!rid) {
            this.setData({ loading: false, errMsg: '缺少预约信息' });
            return;
        }
        this.loadAndDraw(rid);
    },

    /** 拉详情 → 生成小程序码 → 下载码图 → 画海报 */
    async loadAndDraw(rid) {
        try {
            const detailRes = await wx.cloud.callFunction({
                name: 'reservation',
                data: { action: 'detail', reservationId: rid },
            });
            const d = detailRes.result;
            if (!(d && d.success)) {
                this.setData({ loading: false, errMsg: (d && d.message) || '预约不存在' });
                return;
            }
            const item = d.data.item;
            this.setData({ item, dateText: posterDate(item) });

            // 生成并下载小程序码
            const qrRes = await wx.cloud.callFunction({
                name: 'reservation',
                data: { action: 'qrcode', reservationId: rid },
            });
            const qr = qrRes.result;
            if (!(qr && qr.success)) {
                this.setData({ loading: false, errMsg: (qr && qr.message) || '小程序码生成失败' });
                return;
            }
            const qrPath = await this.downloadFile(qr.data.url, qr.data.fileID);
            this.draw(item, qrPath);
        }
        catch (err) {
            console.error('[reservationPoster] loadAndDraw failed:', err);
            this.setData({ loading: false, errMsg: '生成失败，请重试' });
        }
    },

    /** 下载图片到本地临时路径（云存储 fileID 走 cloud.downloadFile） */
    downloadFile(url, fileID) {
        return new Promise(function (resolve, reject) {
            if (url) {
                wx.downloadFile({
                    url: url,
                    success: function (res) { resolve(res.tempFilePath); },
                    fail: reject,
                });
            }
            else if (fileID) {
                wx.cloud.downloadFile({
                    fileID: fileID,
                    success: function (res) { resolve(res.tempFilePath); },
                    fail: reject,
                });
            }
            else {
                reject(new Error('无可用的小程序码地址'));
            }
        });
    },

    /** canvas 绘制海报 */
    draw(item, qrPath) {
        const ctx = wx.createCanvasContext('poster-canvas', this);
        const M = 24; // 左右边距

        // 背景
        ctx.setFillStyle('#FFFFFF');
        ctx.fillRect(0, 0, W, H);

        // 顶部绿色区块
        const grad = ctx.createLinearGradient(0, 0, W, 96);
        grad.addColorStop(0, '#A3B899');
        grad.addColorStop(1, '#7D9468');
        ctx.setFillStyle(grad);
        ctx.fillRect(0, 0, W, 96);

        // 顶部文案
        ctx.setFillStyle('#FFFFFF');
        ctx.setFontSize(24);
        ctx.setTextAlign('left');
        ctx.fillText('约 桌', M, 46);
        ctx.setFontSize(11);
        ctx.setGlobalAlpha(0.85);
        ctx.fillText('RC立直计分 · 牌局预约', M, 68);
        ctx.setGlobalAlpha(1);

        // 日期时间
        ctx.setFillStyle('#1A1A1A');
        ctx.setFontSize(23);
        ctx.fillText(this.data.dateText, M, 142);

        // 发起人
        ctx.setFillStyle('#8A8A8A');
        ctx.setFontSize(12);
        const creatorName = (item.creator && item.creator.nickname) || '未知';
        ctx.fillText('发起人：' + creatorName, M, 168);

        // 分隔线
        ctx.setStrokeStyle('#EEF1EC');
        ctx.setLineWidth(1);
        ctx.beginPath();
        ctx.moveTo(M, 186);
        ctx.lineTo(W - M, 186);
        ctx.stroke();

        // 参与人员标题
        const users = (item.joinedUsers || []).map(function (u) { return u.nickname || '未知'; });
        ctx.setFillStyle('#8A8A8A');
        ctx.setFontSize(12);
        ctx.fillText('参与人员（' + users.length + ' 人）', M, 212);

        // 人员名单：两列多行，最多显示 10 个
        const MAX_SHOW = 10;
        const shown = users.slice(0, MAX_SHOW);
        const restCount = users.length - shown.length;
        ctx.setFillStyle('#2C2C2C');
        ctx.setFontSize(14);
        const listY = 240;
        const colW = (W - M * 2) / 2;
        for (let i = 0; i < shown.length; i++) {
            const col = i % 2;
            const row = Math.floor(i / 2);
            const x = M + col * colW;
            const y = listY + row * 28;
            // 序号点
            ctx.setFillStyle('#A3B899');
            ctx.beginPath();
            ctx.arc(x + 3, y - 5, 2.5, 0, Math.PI * 2);
            ctx.fill();
            // 昵称（超长截断）
            ctx.setFillStyle('#2C2C2C');
            let name = shown[i];
            if (name.length > 8)
                name = name.slice(0, 8) + '…';
            ctx.fillText(name, x + 12, y);
        }
        if (restCount > 0) {
            const row = Math.ceil(shown.length / 2);
            ctx.setFillStyle('#8A8A8A');
            ctx.setFontSize(12);
            ctx.fillText('等共 ' + users.length + ' 人', M, listY + row * 28);
        }
        const listRows = Math.ceil(Math.max(shown.length, 1) / 2);
        let cursorY = listY + listRows * 28 + (restCount > 0 ? 20 : 0);

        // 备注（最多两行）
        if (item.note) {
            ctx.setFillStyle('#F6F8F4');
            const boxH = 46;
            ctx.fillRect(M, cursorY - 14, W - M * 2, boxH);
            ctx.setFillStyle('#6B6B6B');
            ctx.setFontSize(12);
            const noteLines = this.wrapText(ctx, '备注：' + item.note, W - M * 2 - 24, 2);
            noteLines.forEach((line, i) => {
                ctx.fillText(line, M + 12, cursorY + 6 + i * 18);
            });
            cursorY += boxH + 14;
        }

        // 小程序码
        const qrSize = 108;
        const qrX = (W - qrSize) / 2;
        const qrY = Math.max(cursorY + 8, H - 150);
        ctx.drawImage(qrPath, qrX, qrY, qrSize, qrSize);

        // 底部提示
        ctx.setFillStyle('#8A8A8A');
        ctx.setFontSize(12);
        ctx.setTextAlign('center');
        ctx.fillText('微信扫码 · 查看并加入这场牌局', W / 2, qrY + qrSize + 26);
        ctx.setFillStyle('#C0C0C0');
        ctx.setFontSize(10);
        ctx.fillText('RC立直计分', W / 2, H - 16);
        ctx.setTextAlign('left');

        ctx.draw(false, () => {
            this.setData({ loading: false, generated: true });
        });
    },

    /** 文本按宽度折行，超出 maxLines 用省略号 */
    wrapText(ctx, text, maxWidth, maxLines) {
        const lines = [];
        let line = '';
        for (let i = 0; i < text.length; i++) {
            const test = line + text[i];
            if (ctx.measureText(test).width > maxWidth && line) {
                lines.push(line);
                line = text[i];
                if (lines.length === maxLines) {
                    lines[maxLines - 1] = lines[maxLines - 1].slice(0, -1) + '…';
                    return lines;
                }
            }
            else {
                line = test;
            }
        }
        if (line)
            lines.push(line);
        return lines.slice(0, maxLines);
    },

    /** 保存到相册 */
    onSave() {
        if (!this.data.generated || this.data.saving)
            return;
        this.setData({ saving: true });
        wx.showLoading({ title: '生成图片...', mask: true });
        wx.canvasToTempFilePath({
            canvasId: 'poster-canvas',
            destWidth: W * DPR,
            destHeight: H * DPR,
            success: (res) => {
                wx.hideLoading();
                wx.saveImageToPhotosAlbum({
                    filePath: res.tempFilePath,
                    success: () => {
                        this.setData({ saving: false });
                        wx.showModal({
                            title: '已保存到相册',
                            content: '现在可以把这张图发到 QQ 群或任何地方，对方扫码即可加入预约。',
                            showCancel: false,
                            confirmText: '知道了',
                        });
                    },
                    fail: (err) => {
                        this.setData({ saving: false });
                        if (String(err.errMsg || '').indexOf('auth') >= 0 || String(err.errMsg || '').indexOf('denied') >= 0) {
                            wx.showModal({
                                title: '需要相册权限',
                                content: '保存海报需要「保存到相册」权限，去设置里打开即可。',
                                confirmText: '去设置',
                                success: (r) => {
                                    if (r.confirm)
                                        wx.openSetting();
                                },
                            });
                        }
                        else {
                            wx.showToast({ title: '保存失败', icon: 'none' });
                        }
                    },
                });
            },
            fail: (err) => {
                wx.hideLoading();
                this.setData({ saving: false });
                console.error('[reservationPoster] canvasToTempFilePath failed:', err);
                wx.showToast({ title: '生成图片失败', icon: 'none' });
            },
        }, this);
    },

    /** 预览大图 */
    onPreview() {
        if (!this.data.generated)
            return;
        wx.canvasToTempFilePath({
            canvasId: 'poster-canvas',
            destWidth: W * DPR,
            destHeight: H * DPR,
            success: (res) => {
                wx.previewImage({ urls: [res.tempFilePath] });
            },
        }, this);
    },

    onRetry() {
        this.setData({ loading: true, errMsg: '' });
        this.loadAndDraw(this.data.rid);
    },
});
