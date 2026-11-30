#!/usr/bin/env node
/**
 * gen-shot-placeholders.js — 生成截图占位图
 *
 *   node scripts/gen-shot-placeholders.js
 *
 * 为什么要有占位：README 引用了 12 张截图，图没到位时是破图标，很难看。
 * 这里生成同名 SVG 占位（页面名 + 该拍什么），把真图覆盖同名文件即可。
 * 真图放 .png，README 引用 .png；本脚本只生成 .svg 并在清单里标注。
 */
'use strict';

const fs = require('fs');
const path = require('path');

const OUT = path.resolve(__dirname, '..', 'docs', 'screenshots');

// 与 README 的截图区一一对应
const SHOTS = [
  ['01-home', '首页', '三主题切换入口 + 版本公告 + 建房/加入'],
  ['02-create-room', '创建房间', '规则选择：段位/赤宝牌/烧鸡/起始点'],
  ['03-room', '房间内', '四座位 + 实时分数 + 半庄进度'],
  ['04-hanchan-input', '录入半庄', '逐局点数、和牌方式、放铳者'],
  ['05-hanchan-result', '结算结果', '顺位、得点变化、役满标记'],
  ['06-history', '历史记录', '半庄列表 + 筛选 + 台费入口'],
  ['07-stats', '战绩统计', '和了率/放铳率/平均顺位'],
  ['08-ranking', '综点排行', '实时聚合排名'],
  ['09-achievement', '成就库', '52 个成就 + 佩戴上限 10'],
  ['10-fortune', '签运图鉴', '137 种签 + 收集进度'],
  ['11-card-album', '卡牌收集', '37 种牌 + 卡册'],
  ['12-table-fee', '台费计算', '按名次分摊结果']
];

const W = 750;
const H = 1334;

function svg(name, title, desc) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#f7f8fa"/>
      <stop offset="100%" stop-color="#eceff4"/>
    </linearGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#g)"/>
  <rect x="40" y="40" width="${W - 80}" height="${H - 80}" rx="24" fill="none"
        stroke="#c9d1de" stroke-width="3" stroke-dasharray="14 10"/>
  <text x="${W / 2}" y="${H / 2 - 40}" text-anchor="middle"
        font-family="PingFang SC,Helvetica Neue,sans-serif" font-size="52" font-weight="700" fill="#2b3340">${title}</text>
  <text x="${W / 2}" y="${H / 2 + 30}" text-anchor="middle"
        font-family="PingFang SC,Helvetica Neue,sans-serif" font-size="26" fill="#8a94a6">${name}.png</text>
  <text x="${W / 2}" y="${H / 2 + 90}" text-anchor="middle"
        font-family="PingFang SC,Helvetica Neue,sans-serif" font-size="24" fill="#a3abb9">${desc}</text>
  <text x="${W / 2}" y="${H - 110}" text-anchor="middle"
        font-family="PingFang SC,Helvetica Neue,sans-serif" font-size="22" fill="#b6bdc9">截图占位 · 替换同名 png 即可</text>
</svg>
`;
}

fs.mkdirSync(OUT, { recursive: true });
let n = 0;
for (const [name, title, desc] of SHOTS) {
  fs.writeFileSync(path.join(OUT, `${name}.svg`), svg(name, title, desc));
  n++;
}
console.log(`✅ 生成 ${n} 个占位图 → ${path.relative(process.cwd(), OUT)}`);
console.log('   真截图请存成同名 .png（README 引用 png），占位 svg 只在拍摄阶段参考');
