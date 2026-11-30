"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const auth_1 = require("../../services/auth");
const { syncHomePageTheme, applyHomeNavigationTheme } = require('../../utils/homeTheme');
const { RANK_DATE_PRESETS, buildRankingDatePreset } = require('../../utils/datePresets');

const PIE_COLORS = ['#d4a843', '#4a6fa5', '#7b8c9d', '#4a5568'];
const PIE_RANKS = ['1位', '2位', '3位', '4位'];

Page({
    data: {
        loading: true,
        homeTheme: 'classic',
        stats: null,
        activeTab: 'basic',        // basic | opponent | ranking | minigame | achievement
        achTip: null,              // 点按 emoji 后展示的成就气泡；null = 隐藏
        opponentTab: 'avgRank',    // avgRank | totalScore | myFortune | pigKing
        opponentStats: { avgRankList: [], totalScoreList: [], myFortuneList: [], pigKingList: [] },
        opponentLoading: false,
        rankTab: 'totalScore',     // totalScore | pigKing | yakuman | point
        rankData: { list: [], pigKingList: [], yakumanList: [], pointRecordsList: [] },
        rankLoading: false,
        // 统一日期筛选器（基础数据/对手数据/排名共用）
        filterStartDate: '',
        filterStartTime: '00:00',
        filterEndDate: '',
        filterEndTime: '23:59',
        rankDatePresets: RANK_DATE_PRESETS,
        rankPresetOpen: false,
        rankPresetActive: '',
        // 分布图
        scatterData: { points: [] },
        scatterAllOpponents: [],
        scatterFilteredOpponents: [],
        scatterPoints: [],
        scatterLoading: false,
        scatterStartDate: '',
        scatterStartTime: '00:00',
        scatterEndDate: '',
        scatterEndTime: '23:59',
        scatterTooltip: null,
        scatterFullscreen: false,
        scatterFullscreenTooltip: null,
        // 小游戏 — 麻将牌
        tileRemaining: 0,
        tileTotalDraws: 0,
        tileCollectedCount: 0,
        tileTotalTypes: 37,
        tileGroups: [],
        tileDrawResult: null,
        tileDrawing: false,
        tileLoading: false,
        // 小游戏 — 次日奖励提醒弹窗
        showRewardNotice: false,
        rewardNotice: null,
        // 小游戏 — 提交和牌
        handSubmitMode: false,
        handSelectedMap: {},       // { tileId: count }
        handSelectedList: [],      // [{ tileId, name, emoji, suit, count }]
        handSelectedTotal: 0,
        handleSubmitting: false,
        handSubmissionCount: 0,
        // 成就
        achievementList: [],
        totalAchievementCount: 0,
        achievementLoading: false,
        showAchievementDetail: false,
        selectedAchievement: null,
        achievementStatusTabs: [
            { label: '已获得', key: 'earned' },
            { label: '进行中', key: 'progress' },
            { label: '佩戴成就', key: 'equip' },
            { label: '成就排行', key: 'rank' },
        ],
        activeAchievementStatusTab: 'earned',
        filteredAchievementCount: 0,
        earnedAchievementCount: 0,
        equippedAchievementCount: 0,
        useEquippedOnly: false,
        // 佩戴成就弹窗
        showEquipAchievementModal: false,
        equipAchievementList: [],
        equipSelectedIds: [],
        equipSaving: false,
        // 成就排行（页面内列表，非弹窗）
        achievementRankList: [],
        achievementRankLoading: false,
        achievementRankMeta: null,
        // 管理员：成就获得者
        isAdmin: false,
        showEarnersModal: false,
        earnersList: [],
        earnersLoading: false,
    },
    async onShow() {
        const homeTheme = syncHomePageTheme(wx);
        const themeChanged = homeTheme !== this.data.homeTheme;
        if (themeChanged) {
            this.setData({ homeTheme }, () => {
                if (this.data.stats)
                    this.drawPieChart();
            });
        }
        await (0, auth_1.waitForLogin)();
        // 检查管理员身份
        var app = getApp();
        var user = app.getCurrentUser();
        if (user) {
            this.setData({ isAdmin: !!user.isAdmin });
        }
        this.loadStats();
    },
    onHide() {
        applyHomeNavigationTheme('classic', wx);
    },
    onPullDownRefresh() {
        const tasks = [this.loadStats()];
        if (this.data.activeTab === 'opponent') {
            tasks.push(this.loadOpponentStats());
        }
        if (this.data.activeTab === 'ranking') {
            tasks.push(this.loadRanking());
        }
        if (this.data.activeTab === 'minigame') {
            tasks.push(this.loadTileCollection());
        }
        Promise.all(tasks).then(() => wx.stopPullDownRefresh());
    },

    /** 切换顶层 Tab */
    switchTab(e) {
        const tab = e.currentTarget.dataset.tab;
        if (tab === this.data.activeTab) return;
        this.setData({ activeTab: tab, rankPresetOpen: false }, () => {
            if (tab === 'basic') {
                setTimeout(() => this.drawPieChart(), 100);
            } else if (tab === 'opponent' && this.data.opponentStats.avgRankList.length === 0) {
                this.loadOpponentStats();
            } else if (tab === 'ranking' && this.data.rankData.list.length === 0) {
                this.loadRanking();
            } else if (tab === 'minigame') {
                this.loadTileCollection();
            } else if (tab === 'achievement' && this.data.achievementList.length === 0) {
                this.loadAchievements();
            }
        });
    },

    /** 切换对手子 Tab */
    switchOpponentTab(e) {
        const sub = e.currentTarget.dataset.sub;
        this.setData({ opponentTab: sub });
    },

    /** 切换排名子 Tab */
    switchRankTab(e) {
        const sub = e.currentTarget.dataset.sub;
        this.setData({ rankTab: sub });
    },

    /** 统一日期筛选 */
    onFilterStartChange(e) {
        this.setData({ filterStartDate: e.detail.value, rankPresetOpen: false, rankPresetActive: '' }, () => {
            this.reloadCurrentTab();
        });
    },
    onFilterStartTimeChange(e) {
        this.setData({ filterStartTime: e.detail.value, rankPresetOpen: false, rankPresetActive: '' }, () => {
            this.reloadCurrentTab();
        });
    },
    onFilterEndChange(e) {
        this.setData({ filterEndDate: e.detail.value, rankPresetOpen: false, rankPresetActive: '' }, () => {
            this.reloadCurrentTab();
        });
    },
    onFilterEndTimeChange(e) {
        this.setData({ filterEndTime: e.detail.value, rankPresetOpen: false, rankPresetActive: '' }, () => {
            this.reloadCurrentTab();
        });
    },
    onClearFilter() {
        this.setData({ filterStartDate: '', filterEndDate: '', filterStartTime: '00:00', filterEndTime: '23:59', rankPresetOpen: false, rankPresetActive: '' }, () => {
            this.reloadCurrentTab();
        });
    },

    /** 排名日期快捷下拉 */
    onToggleRankPreset() {
        this.setData({ rankPresetOpen: !this.data.rankPresetOpen });
    },
    onSelectRankPreset(e) {
        const key = e.currentTarget.dataset.preset;
        const preset = RANK_DATE_PRESETS.find(item => item.key === key);
        if (!preset)
            return;
        const range = buildRankingDatePreset(key);
        this.setData({
            filterStartDate: range.startDate,
            filterStartTime: range.startTime,
            filterEndDate: range.endDate,
            filterEndTime: range.endTime,
            rankPresetActive: preset.label,
            rankPresetOpen: false,
        }, () => {
            this.loadRanking();
        });
    },

    /** 根据当前 activeTab 重新加载对应数据 */
    reloadCurrentTab() {
        if (this.data.activeTab === 'basic') {
            this.loadStats();
        } else if (this.data.activeTab === 'opponent') {
            this.loadOpponentStats();
        } else if (this.data.activeTab === 'ranking') {
            this.loadRanking();
        }
    },

    /** 构建筛选参数（日期 + 时间，共用） */
    _getFilterParams() {
        var params = {};
        if (this.data.filterStartDate) {
            var startTime = this.data.filterStartTime || '00:00';
            params.startTime = new Date(this.data.filterStartDate + 'T' + startTime + ':00+08:00').getTime();
        }
        if (this.data.filterEndDate) {
            var endTime = this.data.filterEndTime || '23:59';
            params.endTime = new Date(this.data.filterEndDate + 'T' + endTime + ':00+08:00').getTime();
        }
        return params;
    },

    async loadStats() {
        this.setData({ loading: true });
        try {
            var data = this._getFilterParams();
            const res = await wx.cloud.callFunction({ name: 'getStats', data: data });
            const result = res.result;
            if (!(result === null || result === void 0 ? void 0 : result.success)) {
                console.error('[stats]', result === null || result === void 0 ? void 0 : result.message);
                this.setData({ stats: null, loading: false });
                return;
            }
            this.setData({ stats: result.data, loading: false }, () => {
                if (this.data.activeTab === 'basic') {
                    // 延迟一帧等 WXML 渲染完成再查询 Canvas
                    setTimeout(() => this.drawPieChart(), 100);
                }
            });
        }
        catch (err) {
            console.error('[stats] load failed:', err);
            this.setData({ loading: false });
        }
    },

    /** 加载对手统计数据 */
    async loadOpponentStats() {
        this.setData({ opponentLoading: true });
        try {
            var data = this._getFilterParams();
            const res = await wx.cloud.callFunction({ name: 'getOpponentStats', data: data });
            const result = res.result;
            if (result === null || result === void 0 ? void 0 : result.success) {
                const data = result.data;
                // 格式化小数位：平顺保留两位，综点保留一位
                data.avgRankList = (data.avgRankList || []).map(function (o) {
                    o.avgRank = Number(o.avgRank).toFixed(2);
                    return o;
                });
                data.totalScoreList = (data.totalScoreList || []).map(function (o) {
                    o.totalScore = Number(o.totalScore).toFixed(1);
                    return o;
                });
                data.myFortuneList = (data.myFortuneList || []).map(function (o) {
                    o.myScore = Number(o.myScore).toFixed(1);
                    return o;
                });
                data.pigKingList = (data.pigKingList || []).map(function (o) {
                    o.totalBonus = Number(o.totalBonus).toFixed(1);
                    return o;
                });
                this.setData({ opponentStats: data, opponentLoading: false });
            } else {
                console.error('[opponentStats]', result === null || result === void 0 ? void 0 : result.message);
                this.setData({ opponentLoading: false });
            }
        }
        catch (err) {
            console.error('[opponentStats] load failed:', err);
            this.setData({ opponentLoading: false });
        }
    },

    /**
     * 异步给综点排名列表的每个用户附加 recentAchievements 字段
     * @param {Array} list - 包含 userId 字段的对象数组
     * @param {string} dataKey - data 里的字段名（rankData）
     */
    async _attachRecentAchievements(list, dataKey) {
        // console.log('[成就条] 开始拉取，list 长度 =', list.length, 'dataKey =', dataKey);
        if (!list || list.length === 0) return;
        try {
            const userIds = [...new Set(list.map(o => o.userId).filter(Boolean))];
            // console.log('[成就条] 去重后 userIds =', userIds);
            if (userIds.length === 0) return;
            const res = await wx.cloud.callFunction({
                name: 'getRecentAchievements',
                data: { userIds, limit: 10 },
            });
            // console.log('[成就条] 云函数返回:', JSON.stringify(res).slice(0, 500));
            if (res && res.result && res.result.success) {
                const map = res.result.data || {};
                const newObj = { ...this.data[dataKey] };
                if (Array.isArray(newObj.list)) {
                    newObj.list = newObj.list.map(function (item) {
                        // 兼容新旧格式：新格式返回 { list, totalCount }，旧格式返回纯数组
                        const achs = map[item.userId];
                        const achList = achs && achs.list
                            ? achs.list
                            : (Array.isArray(achs) ? achs : []);
                        return Object.assign({}, item, { recentAchievements: achList });
                    });
                }
                // console.log('[成就条] setData 完成, newObj.list[0] =', JSON.stringify(newObj.list[0]).slice(0, 300));
                this.setData({ [dataKey]: newObj });
            }
        } catch (err) {
            console.error('[_attachRecentAchievements] failed:', err);
        }
    },

    /** 点按成就 emoji：弹出详情气泡 */
    showAchTip(e) {
        const ach = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.ach) || null;
        if (!ach) return;
        this.setData({ achTip: ach });
    },

    /** 点按遮罩或卡片空白处：关闭 */
    hideAchTip() {
        this.setData({ achTip: null });
    },

    /** 加载全服排名 */
    async loadRanking() {
        this.setData({ rankLoading: true });
        try {
            var data = this._getFilterParams();
            const res = await wx.cloud.callFunction({ name: 'getRanking', data: data });
            const result = res.result;
            if (result && result.success) {
                const data = result.data;
                data.pigKingList = (data.pigKingList || []).map(function (o) {
                    o.totalBonus = Number(o.totalBonus).toFixed(1);
                    return o;
                });
                data.yakumanList = data.yakumanList || [];
                // 调试：打印排名数据
                console.log('[loadRanking] 排名 list 长度 =', (data.list || []).length);
                if (data.list && data.list.length > 0) {
                    console.log('[loadRanking] 第一个用户 =', JSON.stringify(data.list[0]));
                }
                this.setData({ rankData: data, rankLoading: false });
                // getRanking 已返回佩戴成就（含 desc/count/earnedAtStr），无需再额外拉取
            } else {
                console.error('[ranking]', result && result.message);
                this.setData({ rankLoading: false });
            }
        } catch (err) {
            console.error('[ranking] load failed:', err);
            this.setData({ rankLoading: false });
        }
    },

    /** 简化的成就附加方法 */
    async _attachSimpleAchievements(list, dataKey) {
        if (!list || list.length === 0) return;
        try {
            const userIds = [...new Set(list.map(o => o.userId).filter(Boolean))];
            if (userIds.length === 0) return;

            const res = await wx.cloud.callFunction({
                name: 'getSimpleAchievements',
                data: { userIds, limit: 10 }
            });

            // 调试输出
            console.log('[成就debug] userIds =', userIds);
            console.log('[成就debug] 云函数完整返回 =', JSON.stringify(res));

            if (res && res.result && res.result.success) {
                const map = res.result.data || {};
                console.log('[成就debug] map 键 =', Object.keys(map));
                console.log('[成就debug] map[userId] 示例 =', JSON.stringify(map[userIds[0]]));

                const newObj = { ...this.data[dataKey] };
                if (Array.isArray(newObj.list)) {
                    newObj.list = newObj.list.map(item => {
                        const achs = map[item.userId] || [];
                        console.log('[成就debug]', item.nickname, '→', achs.length, '个成就');
                        return Object.assign({}, item, {
                            recentAchievements: achs
                        });
                    });
                }
                console.log('[成就debug] 最终 newObj.list[0] =', JSON.stringify(newObj.list[0]));
                this.setData({ [dataKey]: newObj });
            } else {
                console.error('[成就debug] 云函数返回失败:', res);
            }
        } catch (err) {
            console.error('[_attachSimpleAchievements] failed:', err);
        }
    },

    /** 绘制顺位环形饼图：标签在环内，百分比在环外 */
    drawPieChart() {
        var _a, _b, _c, _d;
        const stats = this.data.stats;
        if (!stats || stats.totalGames === 0) return;

        const counts = [
            ((_a = stats.rankCounts) === null || _a === void 0 ? void 0 : _a[0]) || 0,
            ((_b = stats.rankCounts) === null || _b === void 0 ? void 0 : _b[1]) || 0,
            ((_c = stats.rankCounts) === null || _c === void 0 ? void 0 : _c[2]) || 0,
            ((_d = stats.rankCounts) === null || _d === void 0 ? void 0 : _d[3]) || 0,
        ];
        const total = counts.reduce((s, c) => s + c, 0);
        if (total === 0) return;

        const query = wx.createSelectorQuery();
        query.select('#pieCanvas')
            .fields({ node: true, size: true })
            .exec((res) => {
                if (!res[0]) return;
                const canvas = res[0].node;
                const ctx = canvas.getContext('2d');

                const dpr = wx.getSystemInfoSync().pixelRatio;
                const w = res[0].width;
                const h = res[0].height;
                canvas.width = w * dpr;
                canvas.height = h * dpr;
                ctx.scale(dpr, dpr);

                const cx = w / 2;
                const cy = h / 2;
                // 环形自适应：外侧留 44px 给百分比文字
                const outerR = Math.min(w, h) / 2 - 44;
                const innerR = outerR * 0.6;

                let startAngle = -Math.PI / 2;
                for (let i = 0; i < 4; i++) {
                    if (counts[i] === 0) continue;
                    const angle = (counts[i] / total) * Math.PI * 2;
                    const endAngle = startAngle + angle;

                    ctx.beginPath();
                    ctx.arc(cx, cy, outerR, startAngle, endAngle);
                    ctx.arc(cx, cy, innerR, endAngle, startAngle, true);
                    ctx.closePath();
                    ctx.fillStyle = PIE_COLORS[i];
                    ctx.fill();

                    const midAngle = startAngle + angle / 2;
                    const pct = ((counts[i] / total) * 100).toFixed(0);
                    if (parseFloat(pct) > 0) {
                        // ① 标签写在环内（色块区域中间）
                        const midR = (innerR + outerR) / 2;
                        const ix = cx + Math.cos(midAngle) * midR;
                        const iy = cy + Math.sin(midAngle) * midR;

                        ctx.fillStyle = '#fff';
                        ctx.textAlign = 'center';
                        ctx.textBaseline = 'middle';
                        ctx.font = '12px -apple-system, sans-serif';
                        ctx.fillText(PIE_RANKS[i], ix, iy);

                        // ② 百分比写在环外侧白色区域
                        const labelR = outerR + 26;
                        const lx = cx + Math.cos(midAngle) * labelR;
                        const ly = cy + Math.sin(midAngle) * labelR;

                        ctx.fillStyle = this.data.homeTheme === 'noir' ? '#C3C9CF' : (this.data.homeTheme === 'wabi' ? '#66766D' : '#333');
                        ctx.font = '16px -apple-system, sans-serif';
                        ctx.fillText(pct + '%', lx, ly);
                    }

                    startAngle = endAngle;
                }
            });
    },

    /* ========== 分布图 ========== */

    /** 加载散点数据 */
    async loadScatterData() {
        this.setData({ scatterLoading: true });
        try {
            const data = {};
            if (this.data.scatterStartDate) {
                var scatterStartTime = this.data.scatterStartTime || '00:00';
                data.startTime = new Date(this.data.scatterStartDate + 'T' + scatterStartTime + ':00+08:00').getTime();
            }
            if (this.data.scatterEndDate) {
                var scatterEndTime = this.data.scatterEndTime || '23:59';
                data.endTime = new Date(this.data.scatterEndDate + 'T' + scatterEndTime + ':00+08:00').getTime();
            }
            const res = await wx.cloud.callFunction({ name: 'getScatterData', data });
            const result = res.result;
            if (result && result.success) {
                const points = result.data.points || [];
                const allOpponents = points.map(function (p) {
                    return { opponentId: p.opponentId, nickname: p.nickname };
                });
                this.setData({
                    scatterData: { points: points },
                    scatterAllOpponents: allOpponents,
                }, () => {
                    this.applyScatterFilter();
                });
            }
            this.setData({ scatterLoading: false });
        } catch (err) {
            console.error('[scatter] load failed:', err);
            this.setData({ scatterLoading: false });
        }
    },

    /** 应用对手筛选 */
    applyScatterFilter() {
        var all = this.data.scatterData.points;
        var filtered = this.data.scatterFilteredOpponents;
        var points;
        if (filtered.length === 0) {
            points = all;
        } else {
            points = all.filter(function (p) { return filtered.indexOf(p.opponentId) >= 0; });
        }
        this.setData({ scatterPoints: points, scatterTooltip: null }, () => {
            setTimeout(() => this.drawScatterChart(), 150);
        });
    },

    /** 时间筛选 */
    onScatterStartChange(e) {
        this.setData({ scatterStartDate: e.detail.value, scatterTooltip: null }, () => {
            this.loadScatterData();
        });
    },
    onScatterStartTimeChange(e) {
        this.setData({ scatterStartTime: e.detail.value, scatterTooltip: null }, () => {
            this.loadScatterData();
        });
    },
    onScatterEndChange(e) {
        this.setData({ scatterEndDate: e.detail.value, scatterTooltip: null }, () => {
            this.loadScatterData();
        });
    },
    onScatterEndTimeChange(e) {
        this.setData({ scatterEndTime: e.detail.value, scatterTooltip: null }, () => {
            this.loadScatterData();
        });
    },
    onScatterClearFilter() {
        this.setData({ scatterStartDate: '', scatterEndDate: '', scatterStartTime: '00:00', scatterEndTime: '23:59', scatterTooltip: null }, () => {
            this.loadScatterData();
        });
    },

    /** 对手筛选：全选 */
    onScatterFilterAll() {
        this.setData({ scatterFilteredOpponents: [], scatterTooltip: null }, () => {
            this.applyScatterFilter();
        });
    },

    /** 对手筛选：切换单个 */
    onToggleScatterOpponent(e) {
        var oid = e.currentTarget.dataset.oid;
        var list = this.data.scatterFilteredOpponents.slice();
        var idx = list.indexOf(oid);
        if (idx >= 0) {
            list.splice(idx, 1);
        } else {
            list.push(oid);
        }
        this.setData({ scatterFilteredOpponents: list, scatterTooltip: null }, () => {
            this.applyScatterFilter();
        });
    },

    /** 绘制散点图 Canvas 2D */
    drawScatterChart() {
        var self = this;
        var points = this.data.scatterPoints;
        if (points.length === 0) return;

        var query = wx.createSelectorQuery();
        query.select('#scatterCanvas')
            .fields({ node: true, size: true })
            .exec(function (res) {
                if (!res[0]) return;
                var canvas = res[0].node;
                var ctx = canvas.getContext('2d');
                var dpr = wx.getSystemInfoSync().pixelRatio;
                var w = res[0].width;
                var h = res[0].height;
                canvas.width = w * dpr;
                canvas.height = h * dpr;
                ctx.scale(dpr, dpr);
                self._renderScatter(ctx, w, h, points);
            });
    },

    /** 实际渲染散点图 */
    _renderScatter(ctx, w, h, points) {
        var MARGIN = { top: 36, right: 28, bottom: 48, left: 52 };
        var pw = w - MARGIN.left - MARGIN.right;
        var ph = h - MARGIN.top - MARGIN.bottom;

        // 清空
        ctx.clearRect(0, 0, w, h);

        // 背景
        ctx.fillStyle = '#fafbfc';
        ctx.fillRect(MARGIN.left, MARGIN.top, pw, ph);

        // 计算数据范围（对称扩展，保证原点居中）
        var maxVal = 0;
        for (var i = 0; i < points.length; i++) {
            var mx = Math.abs(points[i].myScore);
            var ox = Math.abs(points[i].opponentScore);
            if (mx > maxVal) maxVal = mx;
            if (ox > maxVal) maxVal = ox;
        }
        if (maxVal === 0) maxVal = 10;
        // 留 15% 边距
        maxVal = maxVal * 1.15;
        var range = maxVal;

        // 缩放函数
        var scaleX = function (v) { return MARGIN.left + pw / 2 + (v / range) * (pw / 2); };
        var scaleY = function (v) { return MARGIN.top + ph / 2 - (v / range) * (ph / 2); };

        // 网格线
        ctx.strokeStyle = '#e8ecf1';
        ctx.lineWidth = 0.5;
        var gridSteps = 5;
        for (var g = 0; g <= gridSteps; g++) {
            var gVal = -range + (2 * range * g / gridSteps);
            var gx = scaleX(gVal);
            var gy = scaleY(gVal);
            ctx.beginPath();
            ctx.moveTo(gx, MARGIN.top);
            ctx.lineTo(gx, MARGIN.top + ph);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(MARGIN.left, gy);
            ctx.lineTo(MARGIN.left + pw, gy);
            ctx.stroke();
        }

        // 零轴（加粗）
        ctx.strokeStyle = '#c0c7cf';
        ctx.lineWidth = 1;
        var zx = scaleX(0);
        var zy = scaleY(0);
        ctx.beginPath();
        ctx.moveTo(zx, MARGIN.top);
        ctx.lineTo(zx, MARGIN.top + ph);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(MARGIN.left, zy);
        ctx.lineTo(MARGIN.left + pw, zy);
        ctx.stroke();

        // 坐标轴
        ctx.strokeStyle = '#555';
        ctx.lineWidth = 1.5;
        // 横轴
        ctx.beginPath();
        ctx.moveTo(MARGIN.left, MARGIN.top + ph);
        ctx.lineTo(MARGIN.left + pw, MARGIN.top + ph);
        ctx.stroke();
        // 纵轴
        ctx.beginPath();
        ctx.moveTo(MARGIN.left, MARGIN.top);
        ctx.lineTo(MARGIN.left, MARGIN.top + ph);
        ctx.stroke();

        // 轴箭头
        ctx.fillStyle = '#555';
        ctx.beginPath();
        ctx.moveTo(MARGIN.left + pw, MARGIN.top + ph);
        ctx.lineTo(MARGIN.left + pw - 8, MARGIN.top + ph - 4);
        ctx.lineTo(MARGIN.left + pw - 8, MARGIN.top + ph + 4);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(MARGIN.left, MARGIN.top);
        ctx.lineTo(MARGIN.left - 4, MARGIN.top + 8);
        ctx.lineTo(MARGIN.left + 4, MARGIN.top + 8);
        ctx.fill();

        // 轴标签
        ctx.fillStyle = '#666';
        ctx.font = '11px -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('本人收支', MARGIN.left + pw / 2, h - 6);
        ctx.save();
        ctx.translate(12, MARGIN.top + ph / 2);
        ctx.rotate(-Math.PI / 2);
        ctx.fillText('他人收支', 0, 0);
        ctx.restore();

        // 刻度标签
        ctx.fillStyle = '#999';
        ctx.font = '9px -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        for (var k = 0; k <= 4; k++) {
            var kv = -range + (2 * range * k / 4);
            ctx.fillText(kv.toFixed(0), scaleX(kv), MARGIN.top + ph + 8);
            if (k !== 2) {
                ctx.textAlign = 'right';
                ctx.textBaseline = 'middle';
                ctx.fillText(kv.toFixed(0), MARGIN.left - 6, scaleY(kv));
                ctx.textAlign = 'center';
                ctx.textBaseline = 'top';
            }
        }

        // 原点标注
        ctx.textAlign = 'right';
        ctx.textBaseline = 'top';
        ctx.fillText('0', MARGIN.left - 6, MARGIN.top + ph + 8);

        // 绘制散点
        // 为每个点分配颜色
        var COLORS = ['#d4a843', '#4a6fa5', '#e8675a', '#5a9e6f', '#8b5cf6',
                       '#f59e0b', '#06b6d4', '#ec4899', '#84cc16', '#6366f1'];
        var self = this;
        for (var i = 0; i < points.length; i++) {
            var p = points[i];
            var px = scaleX(p.myScore);
            var py = scaleY(p.opponentScore);
            var color = COLORS[i % COLORS.length];
            var r = Math.min(14, 5 + Math.sqrt(p.games) * 2.5);

            // 阴影
            ctx.globalAlpha = 0.15;
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.arc(px, py + 2, r, 0, Math.PI * 2);
            ctx.fill();
            ctx.globalAlpha = 1;

            // 外圈
            ctx.fillStyle = '#fff';
            ctx.beginPath();
            ctx.arc(px, py, r + 2, 0, Math.PI * 2);
            ctx.fill();

            // 内圆
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.arc(px, py, r, 0, Math.PI * 2);
            ctx.fill();

            // 标签
            ctx.fillStyle = '#333';
            ctx.font = '10px -apple-system, sans-serif';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'bottom';
            var labelX = px + r + 3;
            var labelY = py - r - 2;
            if (labelX + 40 > w) labelX = px - r - 3;
            ctx.fillText(p.nickname, labelX, labelY);

            // 存坐标供点击检测
            p._px = px;
            p._py = py;
            p._r = r;
        }
    },

    /** 点击散点图 */
    onScatterTap(e) {
        var self = this;
        if (this.data.scatterFullscreen) return;

        var points = this.data.scatterPoints;
        if (points.length === 0) return;

        // 第二次点击 = 全屏
        if (this.data.scatterTooltip) {
            this.setData({ scatterTooltip: null });
            this.openScatterFullscreen();
            return;
        }

        var touch = e.detail;
        if (!touch) return;

        var query = wx.createSelectorQuery();
        query.select('#scatterCanvas').fields({ node: true, size: true }).exec(function (res) {
            if (!res[0]) return;
            var canvas = res[0].node;
            var dpr = wx.getSystemInfoSync().pixelRatio;
            var w = res[0].width;
            var h = res[0].height;

            // canvas 触摸坐标已经是逻辑像素，直接使用
            var tx = touch.x;
            var ty = touch.y;

            // 查找最近的散点
            var hit = null;
            var minDist = 30;
            for (var i = 0; i < points.length; i++) {
                var p = points[i];
                if (!p._px) continue;
                var dx = tx - p._px;
                var dy = ty - p._py;
                var dist = Math.sqrt(dx * dx + dy * dy);
                if (dist < minDist) {
                    minDist = dist;
                    hit = p;
                }
            }

            if (hit) {
                self.setData({
                    scatterTooltip: {
                        x: hit._px - 60,
                        y: hit._py - 100,
                        nickname: hit.nickname,
                        myScore: hit.myScore,
                        opponentScore: hit.opponentScore,
                        games: hit.games,
                    }
                });
            } else {
                self.setData({ scatterTooltip: null });
            }
        });
    },

    /** 打开全屏散点图 */
    openScatterFullscreen() {
        this.setData({ scatterFullscreen: true, scatterFullscreenTooltip: null }, () => {
            setTimeout(() => this.drawFullscreenScatter(), 200);
        });
    },

    /** 关闭全屏 */
    onCloseFullscreen() {
        this.setData({ scatterFullscreen: false, scatterFullscreenTooltip: null });
    },

    /** 绘制全屏散点图 */
    drawFullscreenScatter() {
        var self = this;
        var points = this.data.scatterPoints;
        if (points.length === 0) return;

        var sys = wx.getSystemInfoSync();
        var query = wx.createSelectorQuery();
        query.select('#scatterFullscreenCanvas')
            .fields({ node: true, size: true })
            .exec(function (res) {
                if (!res[0]) return;
                var canvas = res[0].node;
                var ctx = canvas.getContext('2d');
                var dpr = sys.pixelRatio;
                var w = res[0].width;
                var h = res[0].height;
                canvas.width = w * dpr;
                canvas.height = h * dpr;
                ctx.scale(dpr, dpr);
                self._renderScatter(ctx, w, h, points);
            });
    },

    // ==================== 小游戏 — 麻将牌 ====================

    async loadTileCollection() {
        this.setData({ tileLoading: true });
        try {
            const res = await wx.cloud.callFunction({
                name: 'getTileCollection',
                data: {},
            });
            if (res.result && res.result.success) {
                const r = res.result;
                // 按花色分组
                var suitOrder = ['man', 'sou', 'pin', 'honor'];
                var suitNames = { man: '万子', sou: '索子', pin: '饼子', honor: '字牌' };
                var tileGroups = suitOrder.map(function (s) {
                    var tiles = r.tileCounts.filter(function (t) { return t.suit === s; });
                    return {
                        suit: s,
                        suitName: suitNames[s],
                        collected: tiles.filter(function (t) { return t.count > 0; }).length,
                        total: tiles.length,
                        tiles: tiles,
                    };
                });
                this.setData({
                    tileRemaining: r.remaining,
                    tileTotalDraws: r.totalDraws,
                    tileCollectedCount: r.collectedCount,
                    tileTotalTypes: r.totalTypes,
                    tileGroups: tileGroups,
                    handSubmissionCount: r.handSubmissionCount || 0,
                    tileLoading: false,
                });
                // 次日奖励提醒（每日最多弹一次，确认后写已读游标）
                this.checkRewardNotice(r.pendingRewards);
            } else {
                console.error('[loadTileCollection] failed:', res.result);
                this.setData({ tileLoading: false });
            }
        } catch (err) {
            console.error('[loadTileCollection] error:', err);
            this.setData({ tileLoading: false });
        }
    },

    /**
     * 次日奖励提醒：有未读的自动派发奖励（单日综点满100分 / 单局超过5w分）时弹窗
     * 同一次会话只弹一次，确认后由服务端推进已读游标
     */
    checkRewardNotice(pending) {
        if (!pending || !pending.total) return;
        if (this._rewardNoticeShown) return;
        this._rewardNoticeShown = true;
        this.setData({ rewardNotice: pending, showRewardNotice: true });
    },

    /** 空方法：拦截弹窗内点击/滚动冒泡 */
    noop() { },

    /** 关闭奖励提醒弹窗并标记已读 */
    onCloseRewardNotice() {
        this.setData({ showRewardNotice: false });
        wx.cloud.callFunction({
            name: 'getTileCollection',
            data: { ack: true },
        }).catch(function (err) {
            console.error('[ackRewardNotice] error:', err);
        });
    },

    async onDrawTile() {
        if (this.data.tileDrawing || this.data.tileRemaining <= 0) return;
        this.setData({ tileDrawing: true, tileDrawResult: null });
        try {
            const res = await wx.cloud.callFunction({
                name: 'drawTile',
                data: {},
            });
            if (res.result && res.result.success) {
                this.setData({
                    tileDrawResult: res.result.tile,
                    tileRemaining: res.result.remaining,
                    tileDrawing: false,
                });
                // 刷新收集统计
                this.loadTileCollection();
            } else {
                var msg = (res.result && res.result.message) || '抽牌失败';
                this.setData({ tileDrawing: false });
                wx.showToast({ title: msg, icon: 'none' });
            }
        } catch (err) {
            console.error('[onDrawTile] error:', err);
            this.setData({ tileDrawing: false });
            wx.showToast({ title: '抽牌失败', icon: 'none' });
        }
    },

    onGoGrantTileDraws() {
        wx.navigateTo({ url: '/pages/adminGrantTileDraws/index' });
    },

    onGoReviewHands() {
        wx.navigateTo({ url: '/pages/adminReviewHands/index' });
    },

    // ==================== 提交和牌 ====================

    onToggleHandSubmit() {
        if (this.data.handSubmitMode) {
            this.setData({ handSubmitMode: false });
        } else {
            // 进入选牌模式，清空之前的选择
            this.setData({
                handSubmitMode: true,
                handSelectedMap: {},
                handSelectedList: [],
                handSelectedTotal: 0,
            });
        }
    },

    onAddTileToHand(e) {
        var tileId = e.currentTarget.dataset.tileid;
        var available = e.currentTarget.dataset.available;
        var selected = this.data.handSelectedMap[tileId] || 0;
        if (selected >= available) {
            wx.showToast({ title: '可用数量不足', icon: 'none' });
            return;
        }
        if (this.data.handSelectedTotal >= 14) {
            wx.showToast({ title: '已选满 14 张', icon: 'none' });
            return;
        }
        var newMap = Object.assign({}, this.data.handSelectedMap);
        newMap[tileId] = selected + 1;
        this._updateHandSelection(newMap);
    },

    onRemoveTileFromHand(e) {
        var tileId = e.currentTarget.dataset.tileid;
        var selected = this.data.handSelectedMap[tileId] || 0;
        if (selected <= 0) return;
        var newMap = Object.assign({}, this.data.handSelectedMap);
        newMap[tileId] = selected - 1;
        if (newMap[tileId] === 0) delete newMap[tileId];
        this._updateHandSelection(newMap);
    },

    onClearHandSelection() {
        this.setData({
            handSelectedMap: {},
            handSelectedList: [],
            handSelectedTotal: 0,
        });
    },

    _updateHandSelection(map) {
        var groups = this.data.tileGroups;
        var tileLookup = {};
        for (var i = 0; i < groups.length; i++) {
            for (var j = 0; j < groups[i].tiles.length; j++) {
                tileLookup[groups[i].tiles[j].id] = groups[i].tiles[j];
            }
        }
        var list = [];
        var total = 0;
        Object.keys(map).forEach(function(tid) {
            var tile = tileLookup[tid];
            if (tile && map[tid] > 0) {
                list.push({
                    tileId: tid,
                    name: tile.name,
                    emoji: tile.emoji,
                    suit: tile.suit,
                    count: map[tid],
                });
                total += map[tid];
            }
        });
        this.setData({
            handSelectedMap: map,
            handSelectedList: list,
            handSelectedTotal: total,
        });
    },

    async onSubmitHand() {
        if (this.data.handSelectedTotal !== 14) {
            wx.showToast({ title: '请选满 14 张牌', icon: 'none' });
            return;
        }
        if (this.data.handSubmitting) return;
        this.setData({ handleSubmitting: true });
        try {
            var tiles = this.data.handSelectedList.map(function(t) {
                return { tileId: t.tileId, count: t.count };
            });
            var res = await wx.cloud.callFunction({
                name: 'submitHand',
                data: { tiles: tiles },
            });
            if (res.result && res.result.success) {
                wx.showToast({ title: '提交成功，待审核', icon: 'success' });
                this.setData({
                    handSubmitMode: false,
                    handSelectedMap: {},
                    handSelectedList: [],
                    handSelectedTotal: 0,
                    handleSubmitting: false,
                });
                this.loadTileCollection();
            } else {
                var msg = (res.result && res.result.message) || '提交失败';
                this.setData({ handleSubmitting: false });
                wx.showToast({ title: msg, icon: 'none' });
            }
        } catch (err) {
            console.error('[onSubmitHand] error:', err);
            this.setData({ handleSubmitting: false });
            wx.showToast({ title: '提交失败', icon: 'none' });
        }
    },

    onGoHandRecords() {
        wx.navigateTo({ url: '/pages/handRecords/index' });
    },

    /** 加载成就列表 */
    async loadAchievements() {
        this.setData({ achievementLoading: true });
        try {
            const res = await wx.cloud.callFunction({
                name: 'getAchievements',
            });
            const result = res.result;
            if (result && result.success) {
                this.setData({
                    achievementList: result.data || [],
                    totalAchievementCount: result.totalAchievementCount || 0,
                    achievementLoading: false,
                }, () => {
                    this._updateFilteredAchievementCount();
                });
            } else {
                console.error('[achievement]', result && result.message);
                this.setData({ achievementLoading: false });
            }
        } catch (err) {
            console.error('[achievement] load failed:', err);
            this.setData({ achievementLoading: false });
        }
    },

    /** 切换成就状态筛选（已获得 / 进行中 / 佩戴成就） */
    /** 切换成就状态筛选（已获得 / 进行中 / 佩戴成就 / 成就排行） */
    onSwitchAchievementStatusTab(e) {
        const status = e.currentTarget.dataset.status;
        if (status === 'equip') {
            this.onOpenEquipAchievementModal();
            return;
        }
        this.setData({ activeAchievementStatusTab: status }, () => {
            this._updateFilteredAchievementCount();
        });
        // 成就排行：与「已获得 / 进行中」一致，直接在本页渲染列表，不弹窗
        if (status === 'rank') {
            this.loadAchievementRanking();
        }
    },

    /**
     * 计算当前筛选下的可见成就数量，以及已获得成就数
     * 规则：只要用户配置过佩戴（equippedAchievementCount > 0），「已获得」tab 就只展示佩戴中的成就；
     *      未配置过时回退展示全部已获得，避免老用户/新用户看到空白列表。
     */
    _updateFilteredAchievementCount() {
        const { achievementList, activeAchievementStatusTab } = this.data;
        var earnedCount = 0;
        var equippedCount = 0;
        for (var i = 0; i < achievementList.length; i++) {
            if (achievementList[i].isEarned) earnedCount += 1;
            if (achievementList[i].isEquipped) equippedCount += 1;
        }
        const useEquippedOnly = activeAchievementStatusTab === 'earned' && equippedCount > 0;
        const count = achievementList.filter(function (item) {
            if (activeAchievementStatusTab === 'earned') {
                return useEquippedOnly ? (item.isEarned && item.isEquipped) : item.isEarned;
            }
            return item.currentStreak > 0;
        }).length;
        this.setData({
            filteredAchievementCount: count,
            earnedAchievementCount: earnedCount,
            equippedAchievementCount: equippedCount,
            useEquippedOnly: useEquippedOnly,
        });
    },

    /** 跳转到全成就库页面 */
    onViewAllAchievements() {
        wx.navigateTo({
            url: '/pages/achievementLibrary/index',
        });
    },

    /** 跳转查看玩家近20庄顺位 */
    onGoPlayerRankHistory() {
        wx.navigateTo({
            url: '/pages/adminPlayerRankHistory/index',
        });
    },

    /**
     * 依据已选 ID 给佩戴列表打上 selected 标记
     * ⚠️ WXML 表达式不支持函数调用（indexOf/includes 均无效），选中态必须在此预计算
     */
    _buildEquipList(earnedList, selectedIds) {
        const selectedSet = new Set(selectedIds || []);
        return earnedList.map(function (item) {
            return Object.assign({}, item, {
                selected: selectedSet.has(item.achievementId),
            });
        });
    },

    /** 打开佩戴成就弹窗 */
    onOpenEquipAchievementModal() {
        const earnedList = this.data.achievementList.filter(function (item) {
            return item.isEarned;
        });
        const equipSelectedIds = earnedList
            .filter(function (item) { return item.isEquipped; })
            .map(function (item) { return item.achievementId; });
        this.setData({
            showEquipAchievementModal: true,
            equipAchievementList: this._buildEquipList(earnedList, equipSelectedIds),
            equipSelectedIds: equipSelectedIds,
        });
    },

    /** 关闭佩戴成就弹窗 */
    onCloseEquipAchievementModal() {
        this.setData({ showEquipAchievementModal: false });
    },

    /** 加载成就排行（切到「成就排行」tab 时调用，页面内直接渲染列表） */
    async loadAchievementRanking() {
        if (this.data.achievementRankLoading) return;
        this.setData({ achievementRankLoading: true });
        try {
            const res = await wx.cloud.callFunction({
                name: 'getAchievementRanking',
                data: { limit: 100 },
            });
            const result = res.result;
            if (result && result.success && result.data) {
                this.setData({
                    achievementRankList: result.data.list || [],
                    achievementRankMeta: {
                        totalPlayers: result.data.totalPlayers || 0,
                        totalAchievements: result.data.totalAchievements || 0,
                        myRank: result.data.myRank || null,
                    },
                    achievementRankLoading: false,
                });
            } else {
                this.setData({ achievementRankLoading: false });
                wx.showToast({ title: (result && result.message) || '加载失败', icon: 'none' });
            }
        } catch (err) {
            console.error('[loadAchievementRanking] failed:', err);
            this.setData({ achievementRankLoading: false });
            wx.showToast({ title: '加载失败，请重试', icon: 'none' });
        }
    },

    /** 阻止佩戴弹窗卡片点击冒泡（避免点击成就项时关闭弹窗） */
    onEquipModalCardTap() {
        // 不执行任何操作，仅阻止事件冒泡
    },

    /** 勾选/取消勾选要佩戴的成就 */
    onToggleEquipAchievement(e) {
        const achievementId = e.currentTarget.dataset.achievementId;
        if (!achievementId) {
            console.warn('[onToggleEquipAchievement] 未获取到 achievementId');
            return;
        }
        const selectedSet = new Set(this.data.equipSelectedIds);
        if (selectedSet.has(achievementId)) {
            selectedSet.delete(achievementId);
        } else {
            if (selectedSet.size >= 10) {
                wx.showToast({ title: '最多只能佩戴 10 个成就', icon: 'none' });
                return;
            }
            selectedSet.add(achievementId);
        }
        // 同步刷新列表内的 selected 标记，否则勾选框不会变化
        const equipAchievementList = this.data.equipAchievementList.map(function (item) {
            return Object.assign({}, item, {
                selected: selectedSet.has(item.achievementId),
            });
        });
        this.setData({
            equipSelectedIds: Array.from(selectedSet),
            equipAchievementList: equipAchievementList,
        });
    },

    /** 保存佩戴配置 */
    async onSaveEquippedAchievements() {
        if (this.data.equipSaving) return;
        this.setData({ equipSaving: true });
        const equippedIds = this.data.equipSelectedIds;
        console.log('[onSaveEquippedAchievements] 准备保存:', equippedIds);
        try {
            const res = await wx.cloud.callFunction({
                name: 'updateEquippedAchievements',
                data: { equippedIds: equippedIds },
            });
            console.log('[onSaveEquippedAchievements] 云函数返回:', res);
            const result = res.result;
            if (result && result.success) {
                // 同步更新本地列表中的 isEquipped 状态
                const achievementList = this.data.achievementList.map(function (item) {
                    const newItem = Object.assign({}, item);
                    newItem.isEquipped = equippedIds.indexOf(item.achievementId) >= 0;
                    return newItem;
                });
                this.setData({
                    achievementList: achievementList,
                    showEquipAchievementModal: false,
                    equipSaving: false,
                }, () => {
                    this._updateFilteredAchievementCount();
                });
                wx.showToast({ title: '保存成功', icon: 'success' });
            } else {
                const msg = (result && result.message) || '保存失败';
                console.error('[onSaveEquippedAchievements] 保存失败:', msg, result);
                wx.showModal({
                    title: '保存失败',
                    content: msg,
                    showCancel: false,
                });
                this.setData({ equipSaving: false });
            }
        } catch (err) {
            console.error('[onSaveEquippedAchievements] 调用异常:', err);
            var content = err.message || '网络异常，请重试';
            // -501000 / FunctionName parameter could not be found 表示云函数未部署
            if (err.errCode === -501000 || (content || '').indexOf('FunctionName') >= 0) {
                content = '云函数 updateEquippedAchievements 未部署或名称不匹配。\n请在微信开发者工具中右键 cloud/functions/updateEquippedAchievements →「上传并部署：云端安装依赖」后再试。';
            }
            wx.showModal({
                title: '保存失败',
                content: content,
                showCancel: false,
            });
            this.setData({ equipSaving: false });
        }
    },

    /** 点击成就项，展示详情 */
    onAchievementTap(e) {
        const index = e.currentTarget.dataset.index;
        const item = this.data.achievementList[index];
        if (!item) return;
        this.setData({
            showAchievementDetail: true,
            selectedAchievement: item,
        });
    },

    /** 关闭成就详情 Modal */
    onCloseAchievementDetail() {
        this.setData({
            showAchievementDetail: false,
            selectedAchievement: null,
        });
    },

    /** 阻止 Modal 卡片点击冒泡 */
    onModalCardTap() {
        // 不执行任何操作，仅阻止事件冒泡
    },

    /** 管理员：查看成就获得者 */
    async onViewAchievementEarners() {
        const ach = this.data.selectedAchievement;
        if (!ach || !ach.achievementId) return;
        this.setData({ earnersLoading: true, showEarnersModal: true });
        try {
            const res = await wx.cloud.callFunction({
                name: 'getAchievementEarners',
                data: { achievementId: ach.achievementId },
            });
            const result = res.result;
            if (result && result.success) {
                this.setData({
                    earnersList: result.data.earners || [],
                    earnersLoading: false,
                });
            } else {
                wx.showToast({ title: (result ? result.message : '查询失败'), icon: 'none' });
                this.setData({ earnersLoading: false });
            }
        } catch (err) {
            console.error('[getAchievementEarners] failed:', err);
            wx.showToast({ title: '查询失败', icon: 'none' });
            this.setData({ earnersLoading: false });
        }
    },

    /** 关闭获得者列表 Modal */
    onCloseEarnersModal() {
        this.setData({ showEarnersModal: false, earnersList: [], earnersLoading: false });
    },

    /** 阻止获得者 Modal 冒泡 */
    onEarnersModalCardTap() {
        // 不执行任何操作
    },

    /** 点击打点榜条目，跳转到该半庄详情 */
    onPointRecordTap(e) {
        const hanchanId = e.currentTarget.dataset.hanchanId;
        if (!hanchanId) return;
        wx.navigateTo({
            url: '/pages/hanchanResult/index?hanchanId=' + hanchanId,
        });
    },
});
