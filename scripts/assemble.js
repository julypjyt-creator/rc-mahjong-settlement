#!/usr/bin/env node
/**
 * assemble.js — 按模块清单装配小程序项目
 *
 *   node scripts/assemble.js --answers modules.answers.json   按答案装配
 *   node scripts/assemble.js --modules core,achievement       命令行直接指定
 *   node scripts/assemble.js --restore                        恢复全量
 *   node scripts/assemble.js --dry                           只看不改
 *
 * 依赖：Node 内置模块，无第三方包。
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const P = (...p) => path.join(ROOT, ...p);

const DISABLED = P('.disabled');
const STATE_FILE = P('.modules-state.json');
const APP_JSON = P('app.json');
const APP_TPL = P('app.template.json');
const MODULES = JSON.parse(fs.readFileSync(P('modules.json'), 'utf8'));

// ---------- --list：只列模块，不改任何文件 ----------
if (process.argv.includes('--list')) {
  const order = MODULES.order || Object.keys(MODULES.modules);
  const W = (s, n) => String(s) + ' '.repeat(Math.max(0, n - String(s).length));
  const pad2 = (s) => String(s).padStart(3, ' ');
  console.log('');
  console.log('  ' + W('模块', 16) + W('名称', 22) + W('默认', 6) + W('页面', 6) + W('云函数', 6) + '依赖');
  console.log('  ' + '-'.repeat(72));
  let tp = 0;
  let tf = 0;
  for (const id of order) {
    const m = MODULES.modules[id];
    const np = (m.pages || []).length;
    const nf = (m.functions || []).length;
    tp += np;
    tf += nf;
    console.log(
      '  ' +
        W(id, 16) +
        W(m.name || '', 22) +
        W(m.required ? '必选' : m.default ? '开' : '关', 6) +
        W(pad2(np), 6) +
        W(pad2(nf), 6) +
        ((m.dependsOn || []).join(',') || '-')
    );
  }
  console.log('  ' + '-'.repeat(72));
  console.log('  ' + W('合计', 16) + W('', 22) + W('', 6) + W(pad2(tp), 6) + W(pad2(tf), 6));
  console.log('');
  console.log('  装法：node scripts/assemble.js --modules core,achievement,fortune');
  console.log('');
  process.exit(0);
}

// ---------- 参数 ----------
const argv = process.argv.slice(2);
const arg = (k) => {
  const i = argv.indexOf(k);
  return i >= 0 ? argv[i + 1] : null;
};
const has = (k) => argv.includes(k);

const DRY = has('--dry');
const RESTORE = has('--restore');
const answersPath = arg('--answers');
const modulesArg = arg('--modules');

// ---------- 输出 ----------
const C = {
  ok: (s) => `\x1b[32m${s}\x1b[0m`,
  bad: (s) => `\x1b[31m${s}\x1b[0m`,
  warn: (s) => `\x1b[33m${s}\x1b[0m`,
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
  b: (s) => `\x1b[1m${s}\x1b[0m`,
};

function die(msg, hint) {
  console.error(`\n${C.bad('✗ 装配失败')}\n  ${msg}`);
  if (hint) console.error(`\n  ${C.dim(hint)}`);
  console.error('');
  process.exit(1);
}

// ---------- 读答案 ----------
function readSelection() {
  if (RESTORE) return null;

  if (modulesArg) {
    return {
      enabled: modulesArg.split(',').map((s) => s.trim()).filter(Boolean),
      source: 'cli',
    };
  }

  if (answersPath) {
    const f = path.resolve(ROOT, answersPath);
    if (!fs.existsSync(f)) die(`找不到答案文件：${answersPath}`, '先跑 node scripts/wizard.js 生成，或让 AI 按 AGENTS.md 第 1 步写一份。');
    const a = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (!Array.isArray(a.enabled)) die('答案文件缺少 "enabled" 数组', '格式：{ "enabled": ["core","achievement"] }');
    return { enabled: a.enabled, env: a.env || null, source: f };
  }

  // 无参数：读上一次状态
  if (fs.existsSync(STATE_FILE)) {
    const s = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    if (Array.isArray(s.enabled) && s.enabled.length) {
      console.log(C.dim(`未指定模块，沿用上次装配：${s.enabled.join(', ')}`));
      return { enabled: s.enabled, env: s.env || null, source: 'state' };
    }
  }

  die(
    '没有指定要装配哪些模块',
    '用法：node scripts/assemble.js --answers modules.answers.json\n     node scripts/assemble.js --modules core,achievement'
  );
}

// ---------- 依赖展开 ----------
function expand(ids) {
  const known = Object.keys(MODULES.modules);
  const unknown = ids.filter((id) => !known.includes(id));
  if (unknown.length) {
    die(
      `未知模块：${unknown.join(', ')}`,
      `可用模块：${known.join(', ')}`
    );
  }

  const out = new Set();
  const stack = new Set();

  const walk = (id) => {
    if (out.has(id)) return;
    if (stack.has(id)) die(`检测到循环依赖：${[...stack, id].join(' → ')}`);
    stack.add(id);
    for (const d of MODULES.modules[id].dependsOn || []) walk(d);
    stack.delete(id);
    out.add(id);
  };

  ids.forEach(walk);
  for (const id of known) if (MODULES.modules[id].required) out.add(id);

  // 按 order 排序，core 在最前
  return MODULES.order.filter((id) => out.has(id)).concat([...out].filter((id) => !MODULES.order.includes(id)));
}

// ---------- 目录搬运 ----------
function move(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (DRY) return;
  try {
    fs.renameSync(src, dest);
  } catch (e) {
    // 跨分区兜底
    fs.cpSync(src, dest, { recursive: true });
    fs.rmSync(src, { recursive: true, force: true });
  }
}

function isolate(kind, name) {
  const src = kind === 'page' ? P('pages', name) : P('cloud', 'functions', name);
  const dest = kind === 'page' ? path.join(DISABLED, 'pages', name) : path.join(DISABLED, 'cloud', 'functions', name);
  if (!fs.existsSync(src)) return false;
  move(src, dest);
  return true;
}

function reinstate(kind, name) {
  const src = kind === 'page' ? path.join(DISABLED, 'pages', name) : path.join(DISABLED, 'cloud', 'functions', name);
  const dest = kind === 'page' ? P('pages', name) : P('cloud', 'functions', name);
  if (!fs.existsSync(src)) return false;
  if (fs.existsSync(dest)) return false; // 已经在了，跳过
  move(src, dest);
  return true;
}

function listAll(kind) {
  const dir = kind === 'page' ? P('pages') : P('cloud', 'functions');
  const out = [];
  for (const base of [dir, kind === 'page' ? path.join(DISABLED, 'pages') : path.join(DISABLED, 'cloud', 'functions')]) {
    if (!fs.existsSync(base)) continue;
    for (const d of fs.readdirSync(base)) {
      if (fs.statSync(path.join(base, d)).isDirectory() && !out.includes(d)) out.push(d);
    }
  }
  return out.sort();
}

// ---------- 主流程 ----------
const sel = readSelection();

if (RESTORE) {
  console.log(C.b('→ 恢复全量装配'));
  let n = 0;
  if (fs.existsSync(DISABLED)) {
    for (const kind of ['page', 'fn']) for (const name of listAll(kind)) if (reinstate(kind, name)) n++;
  }
  const tpl = JSON.parse(fs.readFileSync(APP_TPL, 'utf8'));
  fs.writeFileSync(APP_JSON, JSON.stringify(tpl, null, 2) + '\n');
  if (fs.existsSync(STATE_FILE)) fs.rmSync(STATE_FILE);
  console.log(C.ok(`\n✅ 已恢复：${n} 个目录搬回，app.json 还原为全量\n`));
  process.exit(0);
}

const enabled = expand(sel.enabled);

// 1) 计算每个模块要的页面 / 云函数
const wantPages = new Set();
const wantFns = new Set();
for (const id of enabled) {
  for (const p of MODULES.modules[id].pages || []) wantPages.add(p);
  for (const f of MODULES.modules[id].functions || []) wantFns.add(f);
}

// 2) 全量清单（含已隔离的）
const allPages = listAll('page');
const allFns = listAll('fn');

// 3) 先搬回来（幂等）
let backPages = 0;
let backFns = 0;
for (const p of wantPages) if (reinstate('page', p)) backPages++;
for (const f of wantFns) if (reinstate('fn', f)) backFns++;

// 4) 再隔离不该要的
let offPages = 0;
let offFns = 0;
const offPageNames = [];
const offFnNames = [];
for (const p of allPages) {
  if (wantPages.has(p)) continue;
  if (isolate('page', p)) {
    offPages++;
    offPageNames.push(p);
  }
}
for (const f of allFns) {
  if (wantFns.has(f)) continue;
  if (isolate('fn', f)) {
    offFns++;
    offFnNames.push(f);
  }
}

// 5) 生成 app.json
const tpl = JSON.parse(fs.readFileSync(APP_TPL, 'utf8'));
const orderIdx = (name) => {
  for (let i = 0; i < MODULES.order.length; i++) {
    const m = MODULES.modules[MODULES.order[i]];
    const j = (m.pages || []).indexOf(name);
    if (j >= 0) return i * 1000 + j;
  }
  return 99999;
};
const pages = [...wantPages]
  .filter((p) => allPages.includes(p))
  .sort((a, b) => orderIdx(a) - orderIdx(b))
  .map((p) => `pages/${p}/index`);

const missing = [...wantPages].filter((p) => !allPages.includes(p));
tpl.pages = pages;
if (tpl.tabBar && Array.isArray(tpl.tabBar.list)) {
  const keep = new Set(pages);
  tpl.tabBar.list = tpl.tabBar.list.filter((it) => keep.has(it.pagePath));
}

if (!DRY) fs.writeFileSync(APP_JSON, JSON.stringify(tpl, null, 2) + '\n');

// 6) 未归类云函数检查
const classified = new Set();
for (const m of Object.values(MODULES.modules)) (m.functions || []).forEach((f) => classified.add(f));
(MODULES.excluded.functions || []).forEach((f) => classified.add(f));
const unclassified = allFns.filter((f) => !classified.has(f));

// 7) 写状态 + DEPLOY.md
if (!DRY) {
  fs.writeFileSync(
    STATE_FILE,
    JSON.stringify(
      {
        enabled,
        env: sel.env || null,
        pages,
        functions: [...wantFns].sort(),
        isolatedAt: new Date().toISOString(),
        source: sel.source,
      },
      null,
      2
    ) + '\n'
  );
  fs.writeFileSync(P('DEPLOY.md'), buildDeploy(enabled, wantFns));
}

function buildDeploy(ids, fns) {
  const L = [];
  L.push('# 部署清单（自动生成，勿手改）');
  L.push('');
  L.push(`> 由 \`scripts/assemble.js\` 于 ${new Date().toISOString()} 生成`);
  L.push(`> 本次装配模块：${ids.join(', ')}`);
  L.push('');
  L.push('## 1. 建集合');
  L.push('');
  L.push('```bash');
  L.push('node scripts/init-collections.js');
  L.push('```');
  L.push('');
  const cols = new Set();
  ids.forEach((id) => (MODULES.modules[id].collections || []).forEach((c) => cols.add(c)));
  if (cols.size) {
    L.push('需要的集合：');
    [...cols].sort().forEach((c) => L.push(`- \`${c}\``));
  } else {
    L.push('本次装配不需要额外集合。');
  }
  L.push('');
  L.push('## 2. 部署云函数');
  L.push('');
  L.push('```bash');
  L.push('node scripts/deploy-functions.js');
  L.push('```');
  L.push('');
  L.push(`共 ${fns.size} 个：`);
  L.push('');
  L.push('```');
  [...fns].sort().forEach((f) => L.push(f));
  L.push('```');
  L.push('');
  L.push('## 3. 初始化数据（必跑）');
  L.push('');
  const seeds = [];
  ids.forEach((id) => (MODULES.modules[id].seeds || []).forEach((s) => seeds.push({ id, ...s })));
  if (seeds.length) {
    seeds.forEach((s) => L.push(`- \`${s.fn}\` — ${s.desc} ${C.dim('(' + s.id + ')')}`));
  } else {
    L.push('本次装配没有需要初始化的数据。');
  }
  L.push('');
  L.push('## 4. 打开项目');
  L.push('');
  L.push('用微信开发者工具导入本项目根目录，填入自己的 AppID（`project.config.json`）。');
  L.push('');
  return L.join('\n').replace(/\x1b\[[0-9;]*m/g, '');
}

// ---------- 报告 ----------
const pad = (n, w = 2) => String(n).padStart(w, ' ');
const countIn = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((d) => fs.statSync(path.join(dir, d)).isDirectory()).length : 0);
const offPageTotal = countIn(path.join(DISABLED, 'pages'));
const offFnTotal = countIn(path.join(DISABLED, 'cloud', 'functions'));

console.log('');
console.log(C.ok('✅ 装配完成') + (DRY ? C.warn('  (dry-run，未写入)') : ''));
console.log('');
console.log(`  ${C.b('模块')}：${enabled.join(', ')}`);
if (backPages || backFns) console.log(C.dim(`          （本次搬回 ${backPages} 页面 / ${backFns} 云函数）`));
console.log(
  `  ${C.b('页面')}：${pad(pages.length)} / ${allPages.length} 已启用` +
    `   隔离 ${pad(offPageTotal)}${offPages ? C.dim(`（本次新增 ${offPages}）`) : ''}`
);
console.log(
  `  ${C.b('云函数')}：${pad(wantFns.size)} / ${allFns.length} 已启用` +
    `   隔离 ${pad(offFnTotal)}${offFns ? C.dim(`（本次新增 ${offFns}）`) : ''}`
);
console.log('');

if (missing.length) {
  console.log(C.warn(`  ⚠️ 清单里有 ${missing.length} 个页面在磁盘上找不到：`));
  console.log(C.warn(`     ${missing.join(', ')}`));
  console.log('');
}
if (unclassified.length) {
  console.log(C.warn(`  ⚠️ 有 ${unclassified.length} 个云函数未在 modules.json 中归类（已随「未选中」被隔离）：`));
  console.log(C.warn(`     ${unclassified.join(', ')}`));
  console.log(C.dim('     → 报给用户，不要自己往 modules.json 里加'));
  console.log('');
}

if (sel.env) {
  const { envId, appid, adminOpenids } = sel.env;
  if (envId && appid) {
    const e = P('config', 'env.js');
    if (!DRY) {
      fs.mkdirSync(path.dirname(e), { recursive: true });
      fs.writeFileSync(
        e,
        `// 自动生成，已被 .gitignore 排除 —— 不要提交\n` +
          `module.exports = {\n` +
          `  envId: '${envId}',\n` +
          `  appid: '${appid}',\n` +
          `  adminOpenids: ${JSON.stringify(adminOpenids || [])},\n` +
          `};\n`
      );
    }
    console.log(C.ok(`  ✅ 已写入 config/env.js（envId=${envId}）`));
    console.log('');
  }
}

console.log(`  ${C.dim('回滚：node scripts/assemble.js --restore')}`);
console.log(`  ${C.dim('下一步：node scripts/check-env.js')}`);
console.log('');
