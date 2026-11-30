'use strict';
/**
 * 云函数超时的「期望值」解析 —— deploy-functions.js 和 check-cloud-config.js 共用
 *
 * 优先级：本地 config.json 的 timeout（作者显式声明） > 下表（按负载给的起点） > 兜底值
 *
 * 为什么要这张表：微信端的 config.json 不保证被读取，很多函数压根没写 timeout。
 * 表里的值由「冷启动 + 单次数据量」推出来，不是拍脑袋：
 *  - 冷启动本身 5–10 秒（Node 进程 + require + 首次建连）
 *  - 每次分页读 100 条，上千局的聚合要翻好几页
 * 超时只是**上限**，给宽了不影响性能，给窄了就是随机失败。
 */

const fs = require('fs');
const path = require('path');

/** 冷启动重 / 计算量大的函数，给的最低值（秒） */
const RECOMMENDED = {
  getRanking: 20, // 实时聚合全部半庄算综点，作者实测冷启动 ~10s
  calcTableFee: 20, // 分页拉全部房间再分摊
  getScatterData: 20,
  openApi: 20, // HTTP 访问，链路更长
  getStats: 15,
  getOpponentStats: 15,
  getHeadToHeadStats: 15,
  getPlayerRecentRanks: 15,
  getPlayerScoreTrend: 15,
  getAchievementRanking: 15,
  getAchievements: 15,
  getAllAchievements: 15,
  getCardCollection: 15,
  checkAchievements: 15, // 一局结算后批量判定，可能连环写库
  reviewHandSubmission: 15,
  initAchievements: 30, // 一次写 52 条定义
  auditDailyScoreDraws: 60,
  backfillNo4Achievements: 60,
  backfillDailyScores: 60,
  grantHistoryAchievements: 60,
  syncHiddenFortuneAchievements: 60,
};

const DEFAULT_TIMEOUT = 20;

/** 本地 config.json 里声明的 timeout，没有就是 null */
function localTimeout(fnRoot, name) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(fnRoot, name, 'config.json'), 'utf8'));
    return typeof j.timeout === 'number' && j.timeout > 0 ? j.timeout : null;
  } catch {
    return null;
  }
}

/**
 * 该函数应该用的超时
 * @param {string} fnRoot  cloud/functions 目录
 * @param {string} name    函数名
 * @param {number} [fallback] 都没有时的兜底值
 */
function resolveTimeout(fnRoot, name, fallback = DEFAULT_TIMEOUT) {
  return localTimeout(fnRoot, name) || RECOMMENDED[name] || fallback;
}

module.exports = { RECOMMENDED, DEFAULT_TIMEOUT, localTimeout, resolveTimeout };
