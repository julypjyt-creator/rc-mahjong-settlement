#!/usr/bin/env node
/**
 * build-wizard.js — 从 modules.json 生成自包含的 wizard.html
 *
 *   node scripts/build-wizard.js
 *
 * 为什么自包含：wizard.html 要能被双击直接打开（file:// 协议下 fetch 被 CORS 拦），
 * 所以模块清单必须内联进 HTML。单一真源仍是 modules.json。
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(__dirname, 'wizard.template.html');
const OUT = path.join(ROOT, 'wizard.html');
const MOD = path.join(ROOT, 'modules.json');

const mods = fs.readFileSync(MOD, 'utf8');
const tpl = fs.readFileSync(SRC, 'utf8');

if (!tpl.includes('__MODULES_JSON__')) {
  console.error('✗ 模板里找不到 __MODULES_JSON__ 占位符');
  process.exit(1);
}

// 校验 JSON 合法，顺便给出模块数
const parsed = JSON.parse(mods);
const n = Object.keys(parsed.modules).length;

const html = tpl.replace('__MODULES_JSON__', mods.trim());
fs.writeFileSync(OUT, html);

console.log(`✅ 已生成 wizard.html（${n} 个模块，${(html.length / 1024).toFixed(1)} KB）`);
console.log('   打开：open wizard.html');
