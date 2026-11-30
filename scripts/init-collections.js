#!/usr/bin/env node
/**
 * init-collections.js — 创建空集合
 *
 *   node scripts/init-collections.js            按本次装配建集合
 *   node scripts/init-collections.js --dry      只看要建哪些
 *   node scripts/init-collections.js --list     看云端已有集合
 *
 * ！！！本脚本只建「空集合」，不写入任何业务数据。！！！
 * 开源版从零开始，不带作者环境里的任何用户、房间、对局记录。
 * 唯一会写数据的动作是 DEPLOY.md 里列出的 seed（成就定义、头像框定义），
 * 那些写的是「功能定义」而非「用户数据」，且每个都在 modules.json 的 seeds 里显式声明。
 *
 * 依赖：@cloudbase/node-sdk（npm i @cloudbase/node-sdk）
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = process.env.PROJECT_ROOT ? path.resolve(process.env.PROJECT_ROOT) : path.resolve(__dirname, '..');

function loadEnv() {
  const f = path.join(ROOT, '.env');
  if (!fs.existsSync(f)) return;
  for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
loadEnv();

const C = {
  ok: (s) => `\x1b[32m✔\x1b[0m ${s}`,
  bad: (s) => `\x1b[31m✗\x1b[0m ${s}`,
  warn: (s) => `\x1b[33m!\x1b[0m ${s}`,
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
  b: (s) => `\x1b[1m${s}\x1b[0m`,
};

const argv = process.argv.slice(2);
const DRY = argv.includes('--dry');
const LIST = argv.includes('--list');

let sdk;
try {
  sdk = require('@cloudbase/node-sdk');
} catch {
  console.error(
    C.bad('缺少 @cloudbase/node-sdk') +
      '\n  在项目根目录执行：npm i @cloudbase/node-sdk\n' +
      C.dim('  （只部署云函数不建集合的话，这个依赖可以不装）\n')
  );
  process.exit(1);
}

const SECRET_ID = process.env.TENCENT_SECRET_ID;
const SECRET_KEY = process.env.TENCENT_SECRET_KEY;
const ENV_ID = process.env.TCB_ENV_ID || (() => {
  try { return require(path.join(ROOT, 'config', 'env.js')).envId; } catch { return null; }
})();

if (!SECRET_ID || !SECRET_KEY || !ENV_ID) {
  console.error(C.bad('缺少凭据') + '\n  .env 里写全：TENCENT_SECRET_ID / TENCENT_SECRET_KEY / TCB_ENV_ID\n');
  process.exit(1);
}

const app = sdk.init({ env: ENV_ID, secretId: SECRET_ID, secretKey: SECRET_KEY });
const db = app.database();

// ---------- 该建哪些 ----------
function wanted() {
  const stateFile = path.join(ROOT, '.modules-state.json');
  const modFile = path.join(ROOT, 'modules.json');
  if (!fs.existsSync(modFile)) {
    console.error(C.bad('找不到 modules.json') + '\n  你可能不在项目根目录\n');
    process.exit(1);
  }
  const MODULES = JSON.parse(fs.readFileSync(modFile, 'utf8'));
  const enabled = fs.existsSync(stateFile)
    ? JSON.parse(fs.readFileSync(stateFile, 'utf8')).enabled
    : MODULES.order.filter((id) => MODULES.modules[id].required || MODULES.modules[id].default);

  const cols = new Set();
  enabled.forEach((id) => (MODULES.modules[id]?.collections || []).forEach((c) => cols.add(c)));
  return { cols: [...cols].sort(), enabled };
}

(async () => {
  const { cols, enabled } = wanted();

  if (LIST) {
    const r = await db.listCollections();
    const names = (r.collectionInfos || r.data || []).map((x) => x.name || x.collection_name).filter(Boolean);
    console.log(C.b(`\n云端集合 ${names.length} 个\n`));
    names.forEach((n) => console.log('  ' + n));
    console.log('');
    return;
  }

  console.log(C.b(`\n环境 ${ENV_ID} · 模块 ${enabled.join(', ')}`));
  console.log(C.dim(`需要 ${cols.length} 个集合（只建空集合，不写任何数据）\n`));

  if (DRY) {
    cols.forEach((c) => console.log('  ' + c));
    console.log(C.dim('\n--dry 模式，未实际创建\n'));
    return;
  }

  const failed = [];
  for (const c of cols) {
    try {
      await db.createCollection(c);
      console.log(C.ok(c) + C.dim('  已创建'));
    } catch (e) {
      const msg = e.message || String(e);
      if (/exist|already|已存在|ResourceInUse/i.test(msg)) {
        console.log(C.warn(c) + C.dim('  已存在，跳过'));
      } else {
        failed.push({ c, msg });
        console.log(C.bad(c) + C.dim('  ' + msg));
      }
    }
  }

  console.log('');
  if (failed.length) {
    console.log(C.bad(`${failed.length} 个失败`));
    failed.forEach((f) => console.log(`  · ${f.c}: ${f.msg}`));
    console.log(C.dim('\n也可以去云开发控制台 → 数据库 → 新建集合，逐个手动建\n'));
    process.exit(1);
  }
  console.log(C.ok('集合就绪'));
  console.log(C.dim('\n下一步：按 DEPLOY.md 第 3 节跑 seed（成就定义等），再上传前端\n'));
})().catch((e) => {
  console.error('\n' + C.bad('中断') + '\n  ' + (e.message || e) + '\n');
  process.exit(1);
});
