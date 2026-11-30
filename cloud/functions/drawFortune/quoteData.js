/**
 * 名人名言名场景数据 — 与「签」互斥共池的分项
 *
 * 抽签时先按 QUOTE_RATE 决定走「名言名场景」分支还是「签」分支，
 * 两条分支互斥，各自内部独立随机：
 *   - 签：沿用 fortuneData.drawRandom()（按吉凶权重，135 支）
 *   - 名言名场景：QUOTES 等概率抽取（无吉凶等级）
 *
 * ✅ 调整名言出现概率只改 QUOTE_RATE 一处（0 ~ 1）
 *
 * 每条字段：
 *   text:       名言正文（图鉴统计的唯一 key，改写会导致历史收集记录失配）
 *   author:     出处 / 说话人
 *   revelation: 一句解读
 *
 * 开源版状态：QUOTES 已清空（原文为社区内部梗），抽到名言分支会回退到签。
 *
 * 内容来源：腾讯文档「RC立直计分辅助」→ 工作表「名言录」
 *   （file_id DRFR5cEpFWE1rQnJL / sheet t00i2h）
 *   2026-10-22 同步，共 12 条（新增第 11-12 行：fish！ / 立直后摸东卡顿几秒）
 *   表格更新后需重新同步本文件的 QUOTES 数组
 */

var QUOTE_RATE = 0.2;

var QUOTES = []; // 开源版已移除：原文为社区内部梗，涉及他人原话

/** 等概率抽一条名言；池子为空时返回 null（调用方回退到签） */
function drawRandomQuote() {
  if (!QUOTES.length) return null;
  return QUOTES[Math.floor(Math.random() * QUOTES.length)];
}

module.exports = {
  QUOTE_RATE: QUOTE_RATE,
  QUOTES: QUOTES,
  drawRandomQuote: drawRandomQuote
};
