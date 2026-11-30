#!/usr/bin/env node
/**
 * preflight.js — 上传 GitHub 前的最后一道闸
 *
 *   node scripts/preflight.js          逐项检查，任一不过就退出码 1
 *   node scripts/preflight.js --strict 额外要求工作区干净（无未提交改动）
 *
 * 它不修任何东西，只回答一个问题：现在能推吗？
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { execSync, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const P = (...p) => path.join(ROOT, ...p);
const STRICT = process.argv.includes('--strict');

const C = {
  ok: (s) => `\x1b[32m✔\x1b[0m ${s}`,
  bad: (s) => `\x1b[31m✘\x1b[0m ${s}`,
  warn: (s) => `\x1b[33m!\x1b[0m ${s}`,
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
  b: (s) => `\x1b[1m${s}\x1b[0m`,
  h: (s) => `\x1b[1m\n${s}\x1b[0m`,
};

let failed = 0;
const todo = [];

function group(title) {
  console.log(C.h(title));
}
function pass(msg, extra) {
  console.log(`  ${C.ok(msg)}${extra ? C.dim('  ' + extra) : ''}`);
}
function fail(msg, hint) {
  failed++;
  console.log(`  ${C.bad(msg)}`);
  if (hint) {
    console.log(C.dim(`     → ${hint}`));
    todo.push(hint);
  }
}
function warn(msg) {
  console.log(`  ${C.warn(msg)}`);
}

const readJSON = (rel) => JSON.parse(fs.readFileSync(P(rel), 'utf8'));

// 已经装配过的仓库（存在 .modules-state.json）不再做「全量一致性」检查：
// 那是发布仓库的约束，用户按需装配后 app.json 本来就不该是全量。
const ASSEMBLED = fs.existsSync(P('.modules-state.json'));
if (ASSEMBLED) {
  console.log(C.warn('检测到 .modules-state.json —— 这是已装配的项目，跳过全量一致性检查'));
  console.log(C.dim('  （片段 2/3 只对「发布仓库」有意义；这里只查零数据、截图、git 卫生）'));
}

// ───────────────────────── 1. 必备文件 ─────────────────────────
group('1 · 必备文件');
const REQUIRED = [
  ['README.md', 'GitHub 首页'],
  ['LICENSE', '开源协议'],
  ['AGENTS.md', 'AI 开工契约'],
  ['modules.json', '模块清单'],
  ['app.template.json', 'app.json 模板'],
  ['wizard.html', '功能答疑页'],
  ['package.json', 'npm 脚本'],
  ['.gitignore', '排除规则'],
  ['docs/QUICKSTART.md', '上手文档'],
  ['docs/MODULES.md', '模块说明'],
  ['docs/VERIFY.md', '检验清单'],
  ['docs/CAPTURE-GUIDE.md', '截图规范'],
  ['docs/DEVELOPMENT.md', '开发指南'],
  ['docs/CONFIG.md', '云函数配置指南'],
  ['config/env.example.js', '环境模板'],
  ['.env.example', '部署配置模板'],
  ['scripts/assemble.js', '装配'],
  ['scripts/check-env.js', '自检'],
  ['scripts/preflight.js', '本脚本'],
  ['scripts/build-wizard.js', '答疑页生成'],
  ['scripts/init-collections.js', '建集合'],
  ['scripts/deploy-functions.js', '部署云函数'],
  ['scripts/check-cloud-config.js', '云端配置体检'],
  ['scripts/lib/tcb.js', 'TCB 客户端'],
  ['scripts/lib/fn-timeout.js', '超时建议表'],
];
const missingFiles = REQUIRED.filter(([rel]) => !fs.existsSync(P(rel)));
if (!missingFiles.length) pass(`${REQUIRED.length} 个必备文件齐全`);
else missingFiles.forEach(([rel, why]) => fail(`缺少 ${rel}（${why}）`, `补上 ${rel}`));

// ───────────────────────── 2. 模块清单与磁盘一致 ─────────────────────────
group('2 · 模块清单 vs 磁盘');
let MOD = null;
try {
  MOD = readJSON('modules.json');
  pass(`modules.json 可解析 · ${Object.keys(MOD.modules).length} 个模块`);
} catch (e) {
  fail('modules.json 解析失败', e.message);
}

if (MOD && !ASSEMBLED) {
  const badPages = [];
  const badFns = [];
  let pageCount = 0;
  let fnCount = 0;

  for (const [id, m] of Object.entries(MOD.modules)) {
    for (const p of m.pages || []) {
      pageCount++;
      if (!fs.existsSync(P('pages', p))) badPages.push(`${id}: pages/${p}`);
    }
    for (const f of m.functions || []) {
      fnCount++;
      if (!fs.existsSync(P('cloud', 'functions', f))) badFns.push(`${id}: cloud/functions/${f}`);
    }
  }

  if (!badPages.length) pass(`${pageCount} 个页面目录全部存在`);
  else fail(`清单里有 ${badPages.length} 个页面在磁盘上找不到`, badPages.slice(0, 5).join('、'));

  if (!badFns.length) pass(`${fnCount} 个云函数目录全部存在`);
  else fail(`清单里有 ${badFns.length} 个云函数在磁盘上找不到`, badFns.slice(0, 5).join('、'));

  // 反向：磁盘上有、清单里没有 → 新增模块没登记，用户的装配会漏
  const listedPages = new Set();
  const listedFns = new Set();
  Object.values(MOD.modules).forEach((m) => {
    (m.pages || []).forEach((p) => listedPages.add(p));
    (m.functions || []).forEach((f) => listedFns.add(f));
  });
  (MOD.excluded?.functions || []).forEach((f) => listedFns.add(f));

  const diskPages = fs.existsSync(P('pages')) ? fs.readdirSync(P('pages')).filter((d) => fs.statSync(P('pages', d)).isDirectory()) : [];
  const diskFns = fs.existsSync(P('cloud', 'functions')) ? fs.readdirSync(P('cloud', 'functions')).filter((d) => fs.statSync(P('cloud', 'functions', d)).isDirectory()) : [];

  const orphanPages = diskPages.filter((p) => !listedPages.has(p));
  const orphanFns = diskFns.filter((f) => !listedFns.has(f));

  if (!orphanPages.length) pass('没有未登记的页面');
  else fail(`${orphanPages.length} 个页面未登记进 modules.json`, orphanPages.join('、'));
  if (!orphanFns.length) pass('没有未登记的云函数');
  else fail(`${orphanFns.length} 个云函数未登记进 modules.json`, orphanFns.join('、'));
}

// ───────────────────────── 3. app.json 与清单一致 ─────────────────────────
group('3 · app.json');
if (ASSEMBLED) console.log(C.dim('  跳过（已装配）'));
if (!ASSEMBLED) try {
  const app = readJSON('app.json');
  const tpl = readJSON('app.template.json');
  const expected = new Set();
  if (MOD) Object.values(MOD.modules).forEach((m) => (m.pages || []).forEach((p) => expected.add(`pages/${p}/index`)));

  const got = new Set(app.pages);
  const lack = [...expected].filter((p) => !got.has(p));
  const extra = [...got].filter((p) => !expected.has(p));

  if (!lack.length && !extra.length) pass(`app.json 的 ${app.pages.length} 个页面与清单一致`);
  else {
    if (lack.length) fail(`app.json 少了 ${lack.length} 个页面`, lack.slice(0, 5).join('、'));
    if (extra.length) fail(`app.json 多了 ${extra.length} 个未登记的页面`, extra.slice(0, 5).join('、'));
  }

  // 模板必须是全量（否则用户装配时缺页面）
  const tplSet = new Set(tpl.pages);
  const tplLack = [...expected].filter((p) => !tplSet.has(p));
  if (!tplLack.length) pass('app.template.json 是全量模板');
  else fail(`app.template.json 缺 ${tplLack.length} 个页面`, '模板必须是全量，装配时才能按需裁剪');

  // 每个页面得真的有 wxml
  const noWxml = app.pages.filter((p) => !fs.existsSync(P(`${p}.wxml`)) && !fs.existsSync(P(p, 'index.wxml')));
  if (!noWxml.length) pass('每个页面都有 wxml');
  else fail(`${noWxml.length} 个页面缺 wxml`, noWxml.slice(0, 5).join('、'));

  if (app.pages.length && app.pages[0].includes('.disabled')) fail('app.json 里混进了 .disabled 路径');
} catch (e) {
  fail('app.json / app.template.json 读取失败', e.message);
}

// ───────────────────────── 4. 截图 ─────────────────────────
group('4 · README 截图');
try {
  const readme = fs.readFileSync(P('README.md'), 'utf8');
  const imgs = [...readme.matchAll(/src="(docs\/screenshots\/[^"]+)"/g)].map((m) => m[1]);
  const uniq = [...new Set(imgs)];
  const missing = uniq.filter((p) => !fs.existsSync(P(p)));
  const tiny = uniq.filter((p) => fs.existsSync(P(p)) && fs.statSync(P(p)).size < 20 * 1024);

  if (!uniq.length) fail('README 里没有任何截图引用');
  else if (!missing.length) pass(`${uniq.length} 张截图齐全`);
  else {
    fail(`缺 ${missing.length} / ${uniq.length} 张截图`, missing.map((m) => path.basename(m)).join(' '));
  }
  if (tiny.length) warn(`${tiny.length} 张截图小于 20KB，可能糊了：${tiny.map((t) => path.basename(t)).join(' ')}`);

  // 内链
  const links = [...readme.matchAll(/\]\((?!http)([^)#]+)\)/g)].map((m) => m[1]).filter((l) => !l.startsWith('#'));
  const deadLinks = [...new Set(links)].filter((l) => !fs.existsSync(P(l)));
  if (!deadLinks.length) pass(`README 内链 ${new Set(links).size} 条全部可达`);
  else fail(`${deadLinks.length} 条内链失效`, deadLinks.join('、'));
} catch (e) {
  fail('README.md 读取失败', e.message);
}

// ───────────────────────── 5. 零数据 / 零凭据 ─────────────────────────
group('5 · 零数据与零凭据');
const dataRun = spawnSync(process.execPath, [P('scripts', 'check-env.js'), '--data'], { cwd: ROOT, encoding: 'utf8' });
const dataOut = (dataRun.stdout || '') + (dataRun.stderr || '');
['真实 openid', '数据文件', '云厂商密钥', '备份目录'].forEach((k) => {
  const line = dataOut.split('\n').find((l) => l.includes(k));
  if (!line) return;
  if (line.includes('✅')) pass(k);
  else fail(k + ' 未通过', line.replace(/.*?[❌✔]\s*/, '').trim());
});

// ───────────────────────── 6. git 卫生 ─────────────────────────
group('6 · git');
const isRepo = fs.existsSync(P('.git'));
if (!isRepo) {
  warn('还没 git init —— 推送前先 git init');
} else {
  try {
    const tracked = execSync('git ls-files', { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
    const FORBIDDEN = [
      [/^config\/env\.js$/, '真实云环境配置'],
      [/^\.env$/, '云厂商密钥'],
      [/^project\.private\.config\.json$/, '本机私有配置'],
      [/^DEPLOY\.md$/, '装配产物（每次重新生成）'],
      [/^\.modules-state\.json$/, '装配产物'],
      [/^modules\.answers\.json$/, '用户答案（本地）'],
      [/^_backup\//, '历史快照'],
      [/^_trash\//, '回收站'],
      [/^node_modules\//, '依赖'],
      [/\.disabled\//, '装配隔离区'],
    ];
    const leaked = [];
    tracked.forEach((f) => FORBIDDEN.forEach(([re, why]) => { if (re.test(f)) leaked.push(`${f}（${why}）`); }));

    if (!leaked.length) pass(`${tracked.length} 个跟踪文件，无敏感项`);
    else fail(`git 跟踪了 ${leaked.length} 个不该提交的文件`, leaked.slice(0, 5).join('、'));

    const status = execSync('git status --porcelain', { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
    const staged = status.filter((l) => !/^\?\?/.test(l));
    const untracked = status.filter((l) => /^\?\?/.test(l));
    if (STRICT && status.length) {
      fail(`工作区不干净（${status.length} 项改动）`, '--strict 模式下需先提交');
    } else if (untracked.length) {
      warn(`有 ${untracked.length} 个未跟踪文件（会显示在 GitHub 的未提交里吗？不会，但确认下是否该提交）`);
    } else if (!staged.length) {
      pass('工作区干净');
    }

    const commits = Number(execSync('git rev-list --count HEAD', { cwd: ROOT, encoding: 'utf8' }).trim() || 0);
    pass(`提交历史 ${commits} 个 commit`);
  } catch (e) {
    warn('git 检查跳过：' + (e.message || '').split('\n')[0]);
  }
}

// ───────────────────────── 7. npm 脚本自检 ─────────────────────────
group('7 · npm 脚本');
try {
  const pkg = readJSON('package.json');
  const broken = [];
  Object.entries(pkg.scripts || {}).forEach(([name, cmd]) => {
    const m = cmd.match(/node\s+(scripts\/[\w.-]+\.js)/);
    if (m && !fs.existsSync(P(m[1]))) broken.push(`npm run ${name} → ${m[1]}`);
  });
  if (!broken.length) pass(`${Object.keys(pkg.scripts || {}).length} 个 npm 脚本指向的文件都在`);
  else fail(`${broken.length} 个 npm 脚本指向不存在的文件`, broken.join('、'));

  const hasNode = Object.values(pkg.scripts || {}).filter((c) => c.includes('test/'));
  if (hasNode.length) {
    const t = spawnSync('npm', ['run', 'test', '--silent'], { cwd: ROOT, encoding: 'utf8', shell: true });
    if (t.status === 0) pass('npm test 通过');
    else fail('npm test 未通过', (t.stdout || '').split('\n').filter((l) => l.includes('✗') || l.includes('失败')).slice(0, 3).join(' / '));
  }
} catch (e) {
  fail('package.json 读取失败', e.message);
}

// ───────────────────────── 结论 ─────────────────────────
console.log('');
if (failed) {
  console.log(C.bad(`✘ 不能推：${failed} 项未通过`));
  const uniq = [...new Set(todo)];
  if (uniq.length) {
    console.log(C.b('  待办：'));
    uniq.forEach((t, i) => console.log(`   ${i + 1}. ${t}`));
  }
  console.log('');
  process.exit(1);
}
console.log(C.ok('✔ 全部通过，可以推 GitHub'));
console.log(C.dim('  git push -u origin main'));
console.log('');
