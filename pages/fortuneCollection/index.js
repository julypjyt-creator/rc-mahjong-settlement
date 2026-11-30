const { bindContentPageTheme } = require('../../utils/homeTheme');
Page({
    data: {
        homeTheme: 'classic',
        loading: true,
        totalCollected: 0,
        totalTypes: 150,
        totalDraws: 0,
        overallPercent: 0,
        levels: [],
        hidden: [],
        hiddenCollected: 0,    // 隐藏款已解锁种数
        expandedHidden: false, // 隐藏款展开状态（默认折叠）
        quotes: null,          // 名人名言分项
        quotesExpanded: false, // 名人名言板块展开状态（默认折叠）
        fortuneCollected: 0,   // 签收集数（细分展示）
        fortuneTypes: 138,
        monthReward: null, // 本月奖励签
        expandedLevels: {} // 控制各等级展开/收起（默认全部折叠，点开才展开）
    },

    onLoad() {
        this.loadData();
    },
    onShow() {
        bindContentPageTheme(this, wx);
    },

    async loadData() {
        try {
            const res = await wx.cloud.callFunction({
                name: 'getFortuneCollection',
                data: {}
            });
            const result = res.result;
            if (result && result.success) {
                // 计算总进度百分比
                var percent = result.totalTypes > 0
                    ? Math.round((result.totalCollected / result.totalTypes) * 100)
                    : 0;

                // 默认全部折叠：expandedLevels 保持空对象，所有等级初始收起
                var expanded = {};

                // 隐藏款已解锁种数
                var hiddenArr = result.hidden || [];
                var hiddenCollected = 0;
                for (var h = 0; h < hiddenArr.length; h++) {
                    if (hiddenArr[h].collected) hiddenCollected++;
                }

                this.setData({
                    loading: false,
                    totalCollected: result.totalCollected,
                    totalTypes: result.totalTypes,
                    totalDraws: result.totalDraws,
                    overallPercent: percent,
                    levels: result.levels,
                    hidden: hiddenArr,
                    hiddenCollected: hiddenCollected,
                    quotes: result.quotes || null,
                    fortuneCollected: result.fortuneCollected != null ? result.fortuneCollected : result.totalCollected,
                    fortuneTypes: result.fortuneTypes || result.totalTypes,
                    monthReward: result.monthReward || null,
                    expandedLevels: expanded
                });
            } else {
                this.setData({ loading: false });
                wx.showToast({ title: (result && result.message) || '加载失败', icon: 'none' });
            }
        } catch (err) {
            console.error('[fortuneCollection] loadData failed:', err);
            this.setData({ loading: false });
            wx.showToast({ title: '加载失败', icon: 'none' });
        }
    },

    /** 展开/收起某个等级的签列表 */
    onToggleLevel(e) {
        var level = e.currentTarget.dataset.level;
        var expanded = Object.assign({}, this.data.expandedLevels);
        expanded[level] = !expanded[level];
        this.setData({ expandedLevels: expanded });
    },

    /** 展开/收起隐藏款板块 */
    onToggleHidden() {
        this.setData({ expandedHidden: !this.data.expandedHidden });
    },

    /** 展开/收起名人名言板块 */
    onToggleQuotes() {
        this.setData({ quotesExpanded: !this.data.quotesExpanded });
    },
});
