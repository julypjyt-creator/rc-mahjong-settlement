"use strict";
/**
 * 工具函数集合
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.RANK_LABELS = exports.SEAT_COLORS = exports.SEAT_LABELS = void 0;
exports.formatDate = formatDate;
exports.formatScore = formatScore;
exports.generateId = generateId;
exports.deepClone = deepClone;
/**
 * 格式化时间戳为可读字符串
 */
function formatDate(ts) {
    let num;
    if (typeof ts === 'number') {
        num = ts;
    } else if (typeof ts === 'string') {
        const parsed = Number(ts);
        num = isNaN(parsed) ? new Date(ts).getTime() : parsed;
    } else if (ts instanceof Date) {
        num = ts.getTime();
    } else if (ts && typeof ts === 'object' && ts.$date) {
        num = new Date(ts.$date).getTime();
    } else {
        return '';
    }
    if (isNaN(num) || num <= 0) return '';
    const d = new Date(num);
    const pad = (n) => n.toString().padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
/**
 * 格式化结算分数：保留一位小数 + 正负号
 */
function formatScore(val) {
    return (val >= 0 ? '+' : '') + val.toFixed(1);
}
/**
 * 生成唯一 ID（简化版，生产环境可用更可靠的方案）
 */
function generateId() {
    return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}
/**
 * 深拷贝
 */
function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
}
/**
 * 座位中文映射
 */
exports.SEAT_LABELS = {
    east: '东',
    south: '南',
    west: '西',
    north: '北',
};
/**
 * 座位颜色（用于 UI 区分）
 */
exports.SEAT_COLORS = {
    east: '#d4a843',
    south: '#888888',
    west: '#cd7f32',
    north: '#555555',
};
/**
 * 名次标签
 */
exports.RANK_LABELS = {
    1: '1位',
    2: '2位',
    3: '3位',
    4: '4位',
};
