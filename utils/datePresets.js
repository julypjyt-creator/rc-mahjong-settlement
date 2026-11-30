"use strict";

const RANK_DATE_PRESETS = [
    { key: 'month', label: '本月' },
    { key: 'lastMonth', label: '上月' },
    { key: 'week', label: '本周' },
    { key: 'year', label: '今年' },
];

const CN_OFFSET = 8 * 3600 * 1000;

function pad2(value) {
    return String(value).padStart(2, '0');
}

function formatDate(date) {
    return date.getUTCFullYear() + '-' + pad2(date.getUTCMonth() + 1) + '-' + pad2(date.getUTCDate());
}

/**
 * 按北京时间生成排名快捷日期区间。
 * 本月 / 本周 / 今年截止今天；上月截止月末。
 */
function buildRankingDatePreset(preset, nowMs) {
    const now = new Date((nowMs === undefined ? Date.now() : nowMs) + CN_OFFSET);
    const year = now.getUTCFullYear();
    const month = now.getUTCMonth();
    const day = now.getUTCDate();

    let start;
    let end;

    if (preset === 'lastMonth') {
        start = new Date(Date.UTC(year, month - 1, 1));
        end = new Date(Date.UTC(year, month, 0));
    } else if (preset === 'week') {
        const mondayOffset = (now.getUTCDay() + 6) % 7;
        start = new Date(Date.UTC(year, month, day - mondayOffset));
        end = new Date(Date.UTC(year, month, day));
    } else if (preset === 'year') {
        start = new Date(Date.UTC(year, 0, 1));
        end = new Date(Date.UTC(year, month, day));
    } else {
        start = new Date(Date.UTC(year, month, 1));
        end = new Date(Date.UTC(year, month, day));
    }

    return {
        startDate: formatDate(start),
        startTime: '00:00',
        endDate: formatDate(end),
        endTime: '23:59',
    };
}

module.exports = {
    RANK_DATE_PRESETS,
    buildRankingDatePreset,
};
