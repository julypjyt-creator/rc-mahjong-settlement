"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const auth_1 = require("../../services/auth");
const { formatDate, formatScore, SEAT_LABELS, RANK_LABELS } = require('../../utils/index');
const { bindContentPageTheme } = require('../../utils/homeTheme');
Page({
    data: {
        homeTheme: 'classic',
        isDarkRoom: false,
        room: null,
        bonusKeyboardUserId: '',
        roomId: '',
        currentUser: null,
        isOwner: false,
        isMember: true,
        isDissolved: false,
        memberCount: 0,
        canAddHanchan: false,
        showRules: false,
        players: [],
        playersScrollWidth: 0,
        gameRows: [],
        hanchanList: [],
        loginReady: false,
        loading: true,
        bonusValues: {},
        bonusInputValues: {},
        showYakumanDots: false,
        ruleModeLabel: '',
        galleryImages: [],
        confirmedCount: 0,
        // 留言墙
        enterByCode: false,
        messages: [],
        msgSending: false,
        msgText: '',
        SEAT_LABELS,
        RANK_LABELS,
        formatDate,
        _pollTimer: null,
        imageErrors: {},
    },
    async onLoad(options) {
        const roomId = options.id;
        if (!roomId) {
            wx.showToast({ title: '房间参数错误', icon: 'none' });
            wx.navigateBack();
            return;
        }
        const enterByCode = options.entry === 'code';
        await (0, auth_1.waitForLogin)();
        const app = getApp();
        const user = app.getCurrentUser();
        this.setData({ currentUser: user, roomId, loginReady: true, enterByCode });
        await this.loadRoomData();
        this.startPolling();
        this._loadMessages();
    },
    onUnload() {
        this.stopPolling();
    },
    onShow() {
        if (!this.data.isDarkRoom) {
            bindContentPageTheme(this, wx);
        }
        if (this.data.roomId && this.data.loginReady) {
            this.loadRoomData();
        }
    },
    startPolling() {
        this.stopPolling();
        this.data._pollTimer = setInterval(() => {
            this.refreshSilently();
        }, 3000);
    },
    stopPolling() {
        if (this.data._pollTimer) {
            clearInterval(this.data._pollTimer);
            this.data._pollTimer = null;
        }
    },
    async refreshSilently() {
        try {
            const res = await wx.cloud.callFunction({
                name: 'getRoomDetail',
                data: { roomId: this.data.roomId },
            });
            const result = res.result;
            if ((result === null || result === void 0 ? void 0 : result.success) && result.data) {
                // 房间刚被解散，强制退出（从历史进入已解散房间的不踢）
                if (result.data.room.status === 'dissolved' && !this.data.isDissolved) {
                    const reason = result.data.room.dissolvedReason || ''
                    const title = reason === 'auto_24h' ? '房间满24小时，已自动解散' : '房间已解散'
                    wx.showToast({ title, icon: 'none' })
                    this.stopPolling()
                    wx.navigateBack()
                    return
                }
                // ★ 数据 diff：指纹不变则跳过硬刷新，避免头像频闪
                var fp = this._computeFingerprint(result.data);
                if (fp === this._lastFingerprint) return;
                this._lastFingerprint = fp;
                this.processRoomData(result.data.room);
                this.buildPlayerTable(result.data.room, result.data.profiles, result.data.hanchans || []);
            }
            // 留言墙独立轮询（轻量）
            this._loadMessages();
        }
        catch (_) {
            // 静默失败
        }
    },
    /**
     * 计算轮询数据指纹：用于跳过无变化的 setData
     */
    _computeFingerprint(data) {
        var parts = [];
        // 房间状态
        var room = data.room;
        parts.push(room.status, room.bonusValues ? JSON.stringify(room.bonusValues) : '{}');
        // 集锦变化
        parts.push(room.gallery ? room.gallery.length : 0);
        // 半庄数量 + 每条的状态和分数
        var records = data.hanchans || [];
        parts.push(records.length);
        for (var i = 0; i < records.length; i++) {
            var r = records[i];
            parts.push(r.status);
            if (r.calculatedScores) {
                var scores = r.calculatedScores.map(function (s) { return s.userId + ':' + s.calculatedScore; });
                parts.push(scores.join(','));
            }
        }
        return parts.join('|');
    },
    async loadRoomData() {
        this.setData({ loading: true });
        try {
            const res = await wx.cloud.callFunction({
                name: 'getRoomDetail',
                data: { roomId: this.data.roomId },
            });
            const result = res.result;
            if (!(result === null || result === void 0 ? void 0 : result.success) || !result.data) {
                wx.showToast({ title: (result === null || result === void 0 ? void 0 : result.message) || '房间不存在', icon: 'none' });
                wx.navigateBack();
                return;
            }
            const { room, profiles: profileList, hanchans } = result.data;
            console.log('[room] getRoomDetail result - memberUserIds:', room.memberUserIds, 'profiles count:', (profileList || []).length);
            // 保存原始数据，供 bonus 本地重算
            this._rawRoom = room;
            this._rawProfiles = profileList;
            this._rawHanchans = hanchans || [];
            // ★ 记录初始指纹，后续轮询对比用
            this._lastFingerprint = this._computeFingerprint(result.data);
            this.processRoomData(room);
            const hanchanList = hanchans || [];
            this.setData({ hanchanList });
            // 直接传 profiles 数组给 buildPlayerTable（含已离开玩家）
            this.buildPlayerTable(room, profileList, hanchanList);
        }
        catch (err) {
            console.error('[room] load failed:', err);
            wx.showToast({ title: '加载房间数据失败', icon: 'none' });
        }
        finally {
            this.setData({ loading: false });
        }
    },
    buildPlayerTable(room, profiles, records, bonusOverride) {
        // 使用所有 profile（含已离开玩家），键为 userId
        // getRoomDetail 已将 profiles 按 { id: ... } 返回，转换为 userId→profile 的 map
        const profileMap = {};
        for (const p of (profiles || [])) {
            const uid = p.id || p.userId || p._id;
            if (uid) {
                profileMap[uid] = {
                    userId: uid,
                    nickname: p.nickname || '\u73A9\u5BB6_' + uid.slice(0, 4),
                    avatarUrl: p.avatarUrl || '',
                    avatarFrameId: p.avatarFrameId || '',
                    totalScore: 0,
                };
            }
        }
        // 保持 profiles 的原始顺序（当前成员在前，已离开在后）
        const players = profiles.map(function (p) {
            var uid = p.id || p.userId || p._id;
            return profileMap[uid] || {
                userId: uid,
                nickname: p.nickname || '\u73A9\u5BB6_' + uid.slice(0, 4),
                avatarUrl: p.avatarUrl || '',
                totalScore: 0,
            };
        });
        const confirmed = records.filter(function (r) { return r.status === 'confirmed' && r.calculatedScores; });
        for (var _i = 0, confirmed_1 = confirmed; _i < confirmed_1.length; _i++) {
            var r = confirmed_1[_i];
            for (var _a = 0, _b = r.calculatedScores; _a < _b.length; _a++) {
                var s = _b[_a];
                var p = players.find(function (pp) { return pp.userId === s.userId; });
                if (p)
                    p.totalScore += s.calculatedScore;
            }
        }
        // 加入 bonus：totalScore += bonusValue * room.rules.bonus
        var bonusValues = bonusOverride !== undefined ? bonusOverride : ((room && room.bonusValues) || {});
        for (var _j = 0, players_1b = players; _j < players_1b.length; _j++) {
            var pp = players_1b[_j];
            var bv = bonusValues[pp.userId] || 0;
            pp.totalScore += bv * ((room && room.rules && room.rules.bonus) || 0);
        }
        for (var _k = 0, players_1 = players; _k < players_1.length; _k++) {
            var pp = players_1[_k];
            pp.scoreDisplay = formatScore(pp.totalScore);
        }
        // ★ 收集役满玩家（遍历所有半庄的 inputs）
        var yakumanSet = {};
        for (var _tmp = 0; _tmp < records.length; _tmp++) {
            var rec = records[_tmp];
            if (rec.inputs) {
                for (var _t2 = 0; _t2 < rec.inputs.length; _t2++) {
                    var inp = rec.inputs[_t2];
                    if (inp.limitTag && inp.limitTag.split(',').indexOf('yakuman') !== -1) {
                        yakumanSet[inp.userId] = true;
                    }
                }
            }
        }
        // 只显示已确认的半庄，不包含正在录入的那一局
        var confirmedRecords = records.filter(function (r) { return r.status === 'confirmed'; });
        var gameRows = confirmedRecords.map(function (r, ri) {
            var index = confirmedRecords.length - ri;
            var cells = {};
            for (var _i = 0, players_2 = players; _i < players_2.length; _i++) {
                var p = players_2[_i];
                cells[p.userId] = { score: null, rank: null, seat: null, finalPoint: null };
            }
            // 填充原始最终点数（从 inputs）+ 役满标记
            if (r.inputs) {
                for (var _a = 0, _b = r.inputs; _a < _b.length; _a++) {
                    var input = _b[_a];
                    if (cells[input.userId] && input.finalPoint !== undefined) {
                        cells[input.userId].finalPoint = input.finalPoint;
                    }
                    if (input.limitTag && input.limitTag.split(',').indexOf('yakuman') !== -1) {
                        cells[input.userId].yakuman = true;
                    }
                }
            }
            if (r.calculatedScores) {
                for (var _c = 0, _d = r.calculatedScores; _c < _d.length; _c++) {
                    var s = _d[_c];
                    if (cells[s.userId]) {
                        cells[s.userId].score = s.calculatedScore;
                        cells[s.userId].scoreStr = formatScore(s.calculatedScore);
                        cells[s.userId].rank = s.rank;
                        cells[s.userId].seat = s.seat;
                    }
                }
            }
            return { id: r.id, index: index, status: r.status, cells: cells };
        });
        // ★ 给玩家标注是否有役满记录
        for (var _y = 0; _y < players.length; _y++) {
            players[_y].hasYakuman = !!yakumanSet[players[_y].userId];
        }
        var showYakumanDots = players.some(function (p) { return p.hasYakuman; });
        // 已确认局数（不含录入中）
        var confirmedCount = records.filter(function (r) { return r.status === 'confirmed'; }).length;
        var PLAYER_COL_WIDTH = 130;
        this.setData({ players: players, gameRows: gameRows, bonusValues: bonusValues, showYakumanDots: showYakumanDots, confirmedCount: confirmedCount, playersScrollWidth: players.length * PLAYER_COL_WIDTH });
    },
    processRoomData(room) {
        const app = getApp();
        const currentUser = app.getCurrentUser();
        const isOwner = (currentUser === null || currentUser === void 0 ? void 0 : currentUser.id) === room.ownerUserId;
        const isMember = (room.memberUserIds || []).indexOf(currentUser === null || currentUser === void 0 ? void 0 : currentUser.id) !== -1;
        const isDissolved = room.status === 'dissolved';
        const memberCount = (room.memberUserIds || []).length;
        const canAddHanchan = !isDissolved && memberCount === 4 && isMember;
        // createdAt 可能缺失（老房间），前端兜底
        if (!room.createdAt || room.createdAt <= 0) {
            room.createdAt = room.updatedAt || Date.now();
        }
        const roomCreatedAt = formatDate(room.createdAt);
        // 规则模式标签
        const RULE_MODE_LABELS = { m: 'M规', high: '\u6700\u9AD8\u4F4D\u6218', c: 'C\u89C4', default: '\u9ED8\u8BA4\u89C4\u5219' };
        const ruleModeLabel = RULE_MODE_LABELS[room.ruleMode] || RULE_MODE_LABELS['default'];
        const isDarkRoom = room.code === '1234';
        this.setData({
            room,
            roomCreatedAt,
            isOwner,
            isMember,
            isDissolved,
            memberCount,
            canAddHanchan,
            ruleModeLabel,
            isDarkRoom,
        });
        // 动态设置页面背景色
        if (isDarkRoom) {
            wx.setBackgroundColor({ backgroundColor: '#0a1526' });
            wx.setBackgroundTextStyle({ textStyle: 'light' });
        }
        // 处理集锦图片（转换 cloud URL）
        this.processGalleryImages(room);
    },

    /**
     * 从 room.gallery 提取集锦图片数据
     * cloud:// URL → HTTPS URL 的转换已在 getRoomDetail 云函数完成
     */
    processGalleryImages(room) {
        const gallery = room.gallery || [];
        if (gallery.length === 0) {
            this.setData({ galleryImages: [] });
            return;
        }
        // 云函数已注入 tempUrl 字段，直接使用
        const images = gallery.map(function (img) {
            return {
                id: img.id,
                fileId: img.fileId,
                fileName: img.fileName,
                uploaderId: img.uploaderId,
                uploaderName: img.uploaderName,
                uploadedAt: img.uploadedAt,
                size: img.size,
                tempUrl: img.tempUrl || '',
            };
        });
        this.setData({ galleryImages: images });
    },

    /**
     * 选择并上传集锦图片
     */
    onChooseGalleryImage: function () {
        var self = this;
        if (!self.data.isMember) {
            wx.showToast({ title: '仅房间成员可上传', icon: 'none' });
            return;
        }
        var remaining = 5 - (self.data.galleryImages.length);
        if (remaining <= 0) {
            wx.showToast({ title: '集锦已满（最多5张）', icon: 'none' });
            return;
        }
        wx.chooseImage({
            count: remaining,
            sizeType: ['compressed'],
            sourceType: ['album', 'camera'],
            success: function (res) {
                self._uploadGalleryFiles(res.tempFilePaths);
            },
        });
    },

    _uploadGalleryFiles: function (paths) {
        var self = this;
        wx.showLoading({ title: '上传中...' });
        var total = paths.length;
        var done = 0;
        var errors = [];

        function checkAllDone() {
            done++;
            if (done >= total) {
                wx.hideLoading();
                if (errors.length > 0) {
                    wx.showToast({ title: errors.length + '张上传失败', icon: 'none' });
                }
                // 刷新房间数据
                self.refreshSilently();
            }
        }

        for (var i = 0; i < paths.length; i++) {
            (function (filePath, idx) {
                // 检查文件大小（chooseImage 不返回 size，用 getFileInfo）
                wx.getFileInfo({
                    filePath: filePath,
                    success: function (infoRes) {
                        if (infoRes.size > 10 * 1024 * 1024) {
                            errors.push('图片超过10MB');
                            checkAllDone();
                            return;
                        }
                        var cloudPath = 'gallery/' + self.data.roomId + '/' + Date.now() + '_' + idx;
                        wx.cloud.uploadFile({
                            cloudPath: cloudPath,
                            filePath: filePath,
                            success: function (uploadRes) {
                                var fileId = uploadRes.fileID;
                                // 图片内容安全检测
                                wx.cloud.callFunction({
                                    name: 'mediaSecurityCheck',
                                    data: { fileId: fileId },
                                    success: function (secRes) {
                                        var secResult = secRes.result;
                                        if (secResult && secResult.success && secResult.pass === false) {
                                            // 违规图片：不保存到集锦，云存储已由云函数删除
                                            errors.push('图片包含违规内容，已拦截');
                                            checkAllDone();
                                            return;
                                        }
                                        // 检测通过或检测异常：继续保存
                                        wx.cloud.callFunction({
                                            name: 'addGalleryImage',
                                            data: {
                                                roomId: self.data.roomId,
                                                fileId: fileId,
                                                fileName: 'gallery_' + idx,
                                                size: infoRes.size,
                                            },
                                            success: function () {
                                                checkAllDone();
                                            },
                                            fail: function (err) {
                                                console.error('[room] addGalleryImage failed:', err);
                                                errors.push('保存失败');
                                                checkAllDone();
                                            },
                                        });
                                    },
                                    fail: function () {
                                        // 安全检测调用失败，放行（不阻塞正常上传）
                                        wx.cloud.callFunction({
                                            name: 'addGalleryImage',
                                            data: {
                                                roomId: self.data.roomId,
                                                fileId: fileId,
                                                fileName: 'gallery_' + idx,
                                                size: infoRes.size,
                                            },
                                            success: function () { checkAllDone(); },
                                            fail: function (err) {
                                                console.error('[room] addGalleryImage failed:', err);
                                                errors.push('保存失败');
                                                checkAllDone();
                                            },
                                        });
                                    },
                                });
                            },
                            fail: function (err) {
                                console.error('[room] uploadFile failed:', err);
                                errors.push('上传失败');
                                checkAllDone();
                            },
                        });
                    },
                    fail: function () {
                        // getFileInfo 失败也继续上传
                        var cloudPath = 'gallery/' + self.data.roomId + '/' + Date.now() + '_' + idx;
                        wx.cloud.uploadFile({
                            cloudPath: cloudPath,
                            filePath: filePath,
                            success: function (uploadRes) {
                                var fileId = uploadRes.fileID;
                                // 图片内容安全检测
                                wx.cloud.callFunction({
                                    name: 'mediaSecurityCheck',
                                    data: { fileId: fileId },
                                    success: function (secRes) {
                                        var secResult = secRes.result;
                                        if (secResult && secResult.success && secResult.pass === false) {
                                            errors.push('图片包含违规内容，已拦截');
                                            checkAllDone();
                                            return;
                                        }
                                        wx.cloud.callFunction({
                                            name: 'addGalleryImage',
                                            data: {
                                                roomId: self.data.roomId,
                                                fileId: fileId,
                                                fileName: 'gallery_' + idx,
                                                size: 0,
                                            },
                                            success: function () { checkAllDone(); },
                                            fail: function () { errors.push('保存失败'); checkAllDone(); },
                                        });
                                    },
                                    fail: function () {
                                        wx.cloud.callFunction({
                                            name: 'addGalleryImage',
                                            data: {
                                                roomId: self.data.roomId,
                                                fileId: fileId,
                                                fileName: 'gallery_' + idx,
                                                size: 0,
                                            },
                                            success: function () { checkAllDone(); },
                                            fail: function () { errors.push('保存失败'); checkAllDone(); },
                                        });
                                    },
                                });
                            },
                            fail: function () { errors.push('上传失败'); checkAllDone(); },
                        });
                    }
                });
            })(paths[i], i);
        }
    },

    /**
     * 长按删除集锦图片
     */
    onLongPressGalleryImage: function (e) {
        var self = this;
        if (!self.data.isMember) {
            wx.showToast({ title: '仅房间成员可删除', icon: 'none' });
            return;
        }
        var imageId = e.currentTarget.dataset.imageid;
        var image = self.data.galleryImages.find(function (img) { return img.id === imageId; });
        if (!image) return;

        // 权限：上传者或房主
        var canDelete = image.uploaderId === self.data.currentUser.id || self.data.isOwner;
        if (!canDelete) {
            wx.showToast({ title: '仅上传者或房主可删除', icon: 'none' });
            return;
        }

        wx.showModal({
            title: '删除图片',
            content: '确定删除这张集锦图片吗？',
            confirmColor: '#fa5151',
            success: function (res) {
                if (!res.confirm) return;
                wx.showLoading({ title: '删除中...' });
                wx.cloud.callFunction({
                    name: 'deleteGalleryImage',
                    data: { roomId: self.data.roomId, imageId: imageId },
                    success: function () {
                        wx.hideLoading();
                        wx.showToast({ title: '已删除', icon: 'success' });
                        self.refreshSilently();
                    },
                    fail: function (err) {
                        wx.hideLoading();
                        wx.showToast({ title: err.message || '删除失败', icon: 'none' });
                    },
                });
            },
        });
    },

    /**
     * 预览集锦图片
     */
    onPreviewGalleryImage: function (e) {
        var imageId = e.currentTarget.dataset.imageid;
        var urls = this.data.galleryImages.map(function (img) { return img.tempUrl; }).filter(function (u) { return u; });
        var index = this.data.galleryImages.findIndex(function (img) { return img.id === imageId; });
        if (urls.length === 0) return;
        wx.previewImage({
            current: urls[index >= 0 ? index : 0],
            urls: urls,
        });
    },
    onDissolveRoom() {
        if (!(0, auth_1.requireLogin)('需要登录'))
            return;
        wx.showModal({
            title: '确认解散房间',
            content: '解散后所有数据将被锁定，成员退出房间，确定吗？',
            confirmColor: '#fa5151',
            success: async (res) => {
                if (!res.confirm)
                    return;
                try {
                    await wx.cloud.callFunction({
                        name: 'dissolveRoom',
                        data: { roomId: this.data.roomId },
                    });
                    wx.removeStorageSync('activeRoomId');
                    // 清除本地用户状态中的 activeRoomId，让首页不再显示当前房间
                    const app = getApp();
                    const user = app.getCurrentUser();
                    if (user) {
                        app.setCurrentUser(Object.assign(Object.assign({}, user), { activeRoomId: '' }));
                    }
                    this.setData({ isDissolved: true, canAddHanchan: false });
                    wx.showToast({ title: '房间已解散', icon: 'success' });
                    // 跳转到首页，可创建/加入新房间
                    setTimeout(() => {
                        wx.switchTab({ url: '/pages/index/index' });
                    }, 1200);
                }
                catch (err) {
                    wx.showToast({ title: err.message || '解散失败', icon: 'none' });
                }
            },
        });
    },
    async onAddHanchan() {
        if (!this.data.canAddHanchan) {
            wx.showToast({ title: '需4人全部加入房间', icon: 'none' });
            return;
        }
        wx.showLoading({ title: '准备中...' });
        try {
            // 先检查本地已有 hanchanList 里有没有 inputting 状态的
            const existing = (this.data.hanchanList || []).find(function (h) { return h.status === 'inputting'; });
            let hanchanId = existing ? (existing._id || existing.id) : null;
            if (!hanchanId) {
                // 没有则调轻量云函数
                var res = await wx.cloud.callFunction({
                    name: 'ensureHanchan',
                    data: { roomId: this.data.roomId },
                });
                var result = res.result;
                if (!result.success || !result.data) {
                    wx.hideLoading();
                    wx.showToast({ title: result.message || '操作失败', icon: 'none' });
                    return;
                }
                hanchanId = result.data.hanchanId;
            }
            wx.hideLoading();
            wx.navigateTo({
                url: '/pages/hanchanInput/index?roomId=' + this.data.roomId + '&hanchanId=' + hanchanId + '&roomCode=' + (this.data.room ? this.data.room.code : ''),
            });
        }
        catch (err) {
            wx.hideLoading();
            console.error('[room] ensureHanchan failed:', err);
            wx.showToast({ title: '网络错误，请重试', icon: 'none' });
        }
    },

    onCopyCode() {
        var _a;
        wx.setClipboardData({
            data: ((_a = this.data.room) === null || _a === void 0 ? void 0 : _a.code) || '',
            success: () => wx.showToast({ title: '房间码已复制', icon: 'success' }),
        });
    },
    onToggleRules() {
        this.setData({ showRules: !this.data.showRules });
    },
    /** 房主：修改房间规则（createRoom 页编辑模式） */
    onEditRules() {
        const room = this.data.room;
        if (!room || !room.id)
            return;
        wx.navigateTo({ url: '/pages/createRoom/index?roomId=' + room.id });
    },

    /* ========= Bonus 自定义键盘 ========= */
    onOpenBonusKeyboard(e) {
        if (this.data.isDissolved || !this.data.isMember) return;
        var userId = e.currentTarget.dataset.userid;
        this.setData({ bonusKeyboardUserId: userId });
        var kbd = this.selectComponent('#kbd-' + userId);
        if (kbd) kbd.open();
    },

    onBonusKbdInput(e) {
        var userId = this.data.bonusKeyboardUserId;
        if (!userId) return;
        var bonusInputValues = Object.assign({}, this.data.bonusInputValues);
        bonusInputValues[userId] = e.detail.value;
        this.setData({ bonusInputValues: bonusInputValues });
    },

    onBonusKbdClose() {
        var userId = this.data.bonusKeyboardUserId;
        if (!userId) return;
        this.setData({ bonusKeyboardUserId: '' });
        this._saveBonusFromInput(userId);
    },

    _saveBonusFromInput(userId) {
        var self = this;
        var raw = self.data.bonusInputValues[userId];
        if (raw === undefined) raw = String(self.data.bonusValues[userId] || '0');
        if (raw === '' || raw === '-') raw = '0';
        var num = Number(raw);
        if (!Number.isInteger(num)) {
            wx.showToast({ title: '请输入整数', icon: 'none' });
            return;
        }
        var bonusValues = Object.assign({}, self.data.bonusValues);
        bonusValues[userId] = num;
        var clearInput = Object.assign({}, self.data.bonusInputValues);
        delete clearInput[userId];
        self.setData({ bonusValues: bonusValues, bonusInputValues: clearInput }, function () {
            self._recalcWithBonus(bonusValues);
        });
        wx.cloud.callFunction({
            name: 'updateBonus',
            data: { roomId: self.data.roomId, userId: userId, value: num },
        }).catch(function (err) {
            console.error('[room] updateBonus failed:', err);
        });
    },
    /**
     * 使用本地 bonus 值重算累计总分（不查云端）
     */
    _recalcWithBonus(bonusValues) {
        if (!this._rawRoom || !this._rawProfiles)
            return;
        this.buildPlayerTable(this._rawRoom, this._rawProfiles, this._rawHanchans, bonusValues);
    },
    onAvatarError(e) {
        const uid = e.currentTarget.dataset.userid;
        if (uid) {
            this.setData({ ['imageErrors.' + uid]: true });
        }
    },

    /* ========= 留言墙 ========= */
    _loadMessages() {
        const self = this;
        wx.cloud.callFunction({
            name: 'getRoomMessages',
            data: { roomId: self.data.roomId },
        }).then(function (res) {
            var result = res.result;
            if (result && result.success && result.data) {
                var msgs = (result.data.messages || []).map(function (m) {
                    m.createdAtStr = formatDate(m.createdAt);
                    return m;
                });
                self.setData({ messages: msgs });
            }
        }).catch(function () {});
    },

    onMsgInput(e) {
        this.setData({ msgText: e.detail.value });
    },

    onSendMessage() {
        var self = this;
        var text = (self.data.msgText || '').trim();
        if (!text) {
            wx.showToast({ title: '请输入留言内容', icon: 'none' });
            return;
        }
        if (text.length > 200) {
            wx.showToast({ title: '留言不能超过200字', icon: 'none' });
            return;
        }
        if (!self.data.isMember) {
            wx.showToast({ title: '仅房间成员可留言', icon: 'none' });
            return;
        }
        if (self.data.isDissolved) {
            wx.showToast({ title: '房间已解散，不可留言', icon: 'none' });
            return;
        }
        self.setData({ msgSending: true });
        wx.cloud.callFunction({
            name: 'postRoomMessage',
            data: {
                roomId: self.data.roomId,
                content: text,
            },
        }).then(function (res) {
            var result = res.result;
            if (result && result.success) {
                self.setData({ msgText: '', msgSending: false });
                self._loadMessages();
            } else {
                self.setData({ msgSending: false });
                wx.showToast({ title: (result && result.message) || '发送失败', icon: 'none' });
            }
        }).catch(function () {
            self.setData({ msgSending: false });
            wx.showToast({ title: '网络错误', icon: 'none' });
        });
    },

    onDeleteMessage(e) {
        var self = this;
        var messageId = e.currentTarget.dataset.id;
        wx.showModal({
            title: '删除留言',
            content: '确定删除这条留言吗？',
            confirmColor: '#fa5151',
            success: function (res) {
                if (!res.confirm) return;
                wx.cloud.callFunction({
                    name: 'deleteRoomMessage',
                    data: { messageId: messageId },
                }).then(function (res) {
                    var result = res.result;
                    if (result && result.success) {
                        wx.showToast({ title: '已删除', icon: 'success' });
                        self._loadMessages();
                    } else {
                        wx.showToast({ title: (result && result.message) || '删除失败', icon: 'none' });
                    }
                }).catch(function () {
                    wx.showToast({ title: '网络错误', icon: 'none' });
                });
            },
        });
    },
});
