#!/usr/bin/env node
/**
 * check-env.js — 环境与装配自检
 *
 *   node scripts/check-env.js --probe    只查项目结构（AI 进场第一步）
 *   node scripts/check-env.js            查环境配置 + 常见坑
 *   node scripts/check-env.js --verify   验收：装配结果是否自洽
 *   node scripts/check-env.js --data     零数据审计：仓库里有没有不该带的真实数据
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const ROOT = process.env.PROJECT_ROOT ? path.resolve(process.env.PROJECT_ROOT) : path.resolve(__dirname, '..');
const P = (...p) => path.join(ROOT, ...p);

const argv = process.argv.slice(2);
const MODE = argv.includes('--probe') ? 'probe'
  : argv.includes('--verify') ? 'verify'
  : argv.includes('--data') ? 'data'
  : 'env';

const C = {
  ok: (s) => `\x1b[32m✅ ${s}\x1b[0m`,
  bad: (s) => `\x1b[31m❌ ${s}\x1b[0m`,
  warn: (s) => `\x1b[33m⚠️  ${s}\x1b[0m`,
  info: (s) => `\x1b[2m   ${s}\x1b[0m`,
  h: (s) => `\x1b[1m\n${s}\x1b[0m`,
};

let fails = 0;
let warns = 0;
const ok = (m, d) => { console.log(C.ok(m)); if (d) console.log(C.info(d)); };
const bad = (m, d) => { fails++; console.log(C.bad(m)); if (d) console.log(C.info(d)); };
const warn = (m, d) => { warns++; console.log(C.warn(m)); if (d) console.log(C.info(d)); };

const exists = (rel) => fs.existsSync(P(rel));
const readJSON = (rel) => JSON.parse(fs.readFileSync(P(rel), 'utf8'));

// ============ probe ============
if (MODE === 'probe') {
  console.log(C.h('项目结构探针'));

  const nodeMajor = Number(process.versions.node.split('.')[0]);
  if (nodeMajor >= 16) ok(`Node ${process.versions.node}`);
  else bad(`Node ${process.versions.node} 太旧`, '需要 Node 16+（云函数运行时也是 16.13）');

  const need = [
    ['modules.json', '模块清单'],
    ['app.template.json', 'app.json 模板'],
    ['wizard.html', '功能答疑页'],
    ['pages', '前端页面目录'],
    ['cloud/functions', '云函数目录'],
    ['scripts/assemble.js', '装配脚本'],
  ];
  for (const [rel, label] of need) {
    if (exists(rel)) ok(`${label} · ${rel}`);
    else bad(`缺少 ${rel}`, `${label}不存在，clone 可能不完整`);
  }

  try {
    const m = readJSON('modules.json');
    const n = Object.keys(m.modules).length;
    if (n >= 9) ok(`模块清单可解析 · ${n} 个模块`);
    else warn(`模块清单只有 ${n} 个模块`, '预期 9 个');
  } catch (e) {
    bad('modules.json 不是合法 JSON', e.message);
  }

  console.log(fails ? C.h(`\n❌ 项目结构有问题（${fails} 项），先修再继续`) : C.h('\n✅ 项目结构完整，可以进入第 1 步（功能答疑）'));
  console.log('');
  process.exit(fails ? 1 : 0);
}

// ============ 公共：读状态 ============
let state = null;
if (exists('.modules-state.json')) state = readJSON('.modules-state.json');

// ============ env ============
if (MODE === 'env') {
  console.log(C.h('环境配置自检'));

  // config/env.js
  if (!exists('config/env.js')) {
    bad('config/env.js 不存在', '两种做法：① cp config/env.example.js config/env.js 再填 envId/appid；② 用 wizard.html 生成 modules.answers.json 后跑 assemble --answers，脚本会自动写');
  } else {
    let env = {};
    try {
      env = require(P('config/env.js'));
    } catch (e) {
      bad('config/env.js 无法 require', e.message);
    }
    const placeholder = (v) => !v || /^YOUR|xxxx|TOUCH_ME|0000000000/i.test(String(v));

    if (placeholder(env.envId)) bad(`envId 未填 · 当前值：${env.envId || '(空)'}`, '微信开发者工具 → 云开发 → 设置 → 环境 ID');
    else ok(`envId = ${env.envId}`);

    if (placeholder(env.appid)) bad(`appid 未填 · 当前值：${env.appid || '(空)'}`, '微信公众平台 → 开发 → 开发设置 → AppID');
    else ok(`appid = ${env.appid}`);

    const admins = env.adminOpenids || [];
    if (!admins.length) {
      const needAdmin = (state?.enabled || []).some((id) => id === 'achievement' || id === 'tile-draw' || id === 'announcement');
      if (needAdmin) warn('adminOpenids 为空', '管理页面（授予成就/审核手牌/发布公告）将全部不可用。填法：登录一次小程序，看云函数日志里的 OPENID');
      else ok('adminOpenids 为空（本次未装管理类模块，可接受）');
    } else {
      ok(`adminOpenids = ${admins.length} 个`);
      const suspicious = admins.filter((o) => !/^o[A-Za-z0-9_-]{20,}$/.test(o));
      if (suspicious.length) warn(`openid 格式可疑：${suspicious.join(', ')}`, 'openid 通常以 o 开头，长度 28 左右');
    }
  }

  // app.js 里是否还硬编码 env
  const appJs = exists('app.js') ? fs.readFileSync(P('app.js'), 'utf8') : '';
  if (/cloud1-[a-z0-9]{10,}/.test(appJs)) {
    bad('app.js 里仍有硬编码的云环境 ID', '应改为读 config/env.js —— 这是脱敏 P0 项，公开前必须改');
  } else ok('app.js 无硬编码云环境 ID');

  // .gitignore
  const gi = exists('.gitignore') ? fs.readFileSync(P('.gitignore'), 'utf8') : '';
  const mustIgnore = ['node_modules', 'config/env.js', '.env', '.disabled', '_backup', '_trash', 'project.private.config.json'];
  const miss = mustIgnore.filter((k) => !gi.includes(k));
  if (miss.length) bad(`.gitignore 缺少：${miss.join(', ')}`, '这些不排除就可能把凭据或本机配置推上 GitHub');
  else ok('.gitignore 覆盖关键排除项');

  console.log(fails ? C.h(`\n❌ ${fails} 项未通过，${warns} 警告`) : C.h(`\n✅ 环境就绪${warns ? `（${warns} 条警告）` : ''}`));
  console.log('');
  process.exit(fails ? 1 : 0);
}

// ============ verify ============
if (MODE === 'verify') {
  console.log(C.h('装配验收'));

  const app = readJSON('app.json');
  if (!Array.isArray(app.pages) || !app.pages.length) bad('app.json 的 pages 为空');

  // 1) 页面存在且非空
  //    微信的页面标识形如 pages/room/index，对应目录是 pages/room，
  //    源文件是 pages/room/index.js|wxml|json 或 pages/room/index/index.js 两种布局都要认。
  const missing = [];
  const empty = [];
  for (const p of app.pages) {
    const dir = path.dirname(p);
    const base = path.basename(p);
    if (!fs.existsSync(P(dir))) { missing.push(p); continue; }
    const flat = ['js', 'wxml', 'json'].filter((ext) => fs.existsSync(P(`${p}.${ext}`)));
    const nested = fs.existsSync(P(p)) ? fs.readdirSync(P(p)).filter((f) => /\.(js|wxml|json)$/.test(f)) : [];
    if (!flat.length && !nested.length) { empty.push(p); continue; }
    if (!flat.includes('wxml') && !nested.some((f) => f.endsWith('.wxml'))) empty.push(p);
  }
  if (missing.length) bad(`app.json 引用了不存在的页面：${missing.join(', ')}`, '装配把目录挪走了但没更新 app.json？重跑 assemble.js');
  else ok(`app.json 的 ${app.pages.length} 个页面全部存在`);
  if (empty.length) bad(`页面目录是空的：${empty.join(', ')}`);

  // 2) app.json 里不应混入已隔离页面
  const disabledDir = P('.disabled', 'pages');
  if (fs.existsSync(disabledDir)) {
    const off = fs.readdirSync(disabledDir);
    const leaked = app.pages.filter((p) => off.includes(p.split('/')[1]));
    if (leaked.length) bad(`已隔离的页面仍在 app.json 里：${leaked.join(', ')}`);
    else ok(`已隔离 ${off.length} 个页面，未泄漏进 app.json`);
  }

  // 3) tabBar 页面必须都在 pages 里
  if (app.tabBar?.list) {
    const set = new Set(app.pages);
    const badTab = app.tabBar.list.filter((t) => !set.has(t.pagePath));
    if (badTab.length) bad(`tabBar 引用了未启用的页面：${badTab.map((t) => t.pagePath).join(', ')}`, 'tabBar 项必须以页面存在为前提，否则小程序白屏');
    else ok(`tabBar ${app.tabBar.list.length} 项全部有效`);
  }

  // 4) 云函数目录与状态一致
  if (state) {
    const onDisk = fs.existsSync(P('cloud/functions')) ? fs.readdirSync(P('cloud/functions')).filter((d) => fs.statSync(P('cloud/functions', d)).isDirectory()) : [];
    const want = new Set(state.functions);
    const extra = onDisk.filter((f) => !want.has(f));
    const gone = [...want].filter((f) => !onDisk.includes(f));
    if (extra.length) warn(`cloud/functions 里多出 ${extra.length} 个未在装配内的目录`, extra.slice(0, 10).join(', ') + (extra.length > 10 ? ' …' : ''));
    else ok(`cloud/functions 恰好是装配内的 ${onDisk.length} 个`);
    if (gone.length) bad(`装配内但磁盘上找不到的云函数：${gone.join(', ')}`, '重跑 assemble.js 会尝试搬回');
  } else {
    warn('没有 .modules-state.json', '说明还没装配过，或跑的是全量。跳过云函数一致性检查');
  }

  // 5) 不允许出现在发布包里的东西
  if (exists('dev')) warn('dev/ 目录存在', '调试与修数工具必须在 .gitignore 里，且不部署');
  if (exists('_backup')) bad('_backup/ 存在且未清理', '含历史快照，可能带真实数据。加进 .gitignore 并从 git 索引移除');
  if (exists('_trash')) bad('_trash/ 存在且未清理', '同上');

  console.log(fails ? C.h(`\n❌ 验收未通过（${fails} 项）`) : C.h(`\n✅ 验收通过${warns ? `（${warns} 条警告）` : ''}`));
  console.log('');
  process.exit(fails ? 1 : 0);
}

// ============ data：零数据审计 ============
if (MODE === 'data') {
  console.log(C.h('零数据审计 —— 仓库里不许有真实业务数据'));

  // openid 一定在引号里，且是 base64url 风格的随机串（含数字）。
  // 纯字母的驼峰标识符（onNavigateFortuneCollection）是函数名，不是 openid。
  const OPENID = /['"](o[A-Za-z0-9_-]{24,30})['"]/g;
  const looksLikeOpenid = (s) => /\d/.test(s) && /[A-Z_-]/.test(s);
  const SKIP = new Set(['node_modules', '.git', '.disabled', 'miniprogram_npm']);
  const DATA_EXT = /\.(json|csv|xlsx?|sql|db|sqlite|dump|bson)$/i;

  // 这些是配置而非数据；本地独有文件（已被 .gitignore 排除）命中不算泄漏
  const CONFIG_JSON = new Set([
    'modules.json', 'app.json', 'app.template.json', 'package.json', 'package-lock.json',
    'tsconfig.json', 'sitemap.json', 'project.config.json', 'project.private.config.json',
  ]);
  const LOCAL_ONLY = [/^config\/env\.js$/, /^\.?env/, /^modules\.answers\.json$/, /^\.modules-state\.json$/];

  const hits = { openid: [], datafile: [], secret: [], backup: [], localOnly: [] };

  function walk(dir, rel = '') {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (SKIP.has(e.name)) continue;
      const abs = path.join(dir, e.name);
      const r = rel ? `${rel}/${e.name}` : e.name;

      if (e.isDirectory()) {
        if (['_backup', '_trash', 'backup', 'backups', 'dumps'].includes(e.name)) {
          hits.backup.push(r);
          continue; // 不进去：整目录都要删，里面的东西不必逐个数
        }
        walk(abs, r);
        continue;
      }
      if (!e.isFile()) continue;
      if (/\.md$|\.html$/.test(e.name)) continue; // 文档里的示例不致命

      const localOnly = LOCAL_ONLY.some((re) => re.test(r));
      // 小程序里 pages/**/index.json、components/**/*.json 是页面/组件配置，不是数据
      const pageConfig = /^(pages|components)\//.test(r) && e.name.endsWith('.json');

      if (DATA_EXT.test(e.name) && e.name !== 'config.json' && !pageConfig && !CONFIG_JSON.has(e.name) && !localOnly) {
        hits.datafile.push(r);
      }
      if (e.size > 512 * 1024) continue;

      let txt = '';
      try { txt = fs.readFileSync(abs, 'utf8'); } catch { continue; }

      const found = [...txt.matchAll(OPENID)].map((m) => m[1]).filter(looksLikeOpenid);
      if (found.length) (localOnly ? hits.localOnly : hits.openid).push(`${r}  ${C.info(found[0])}`);
      // 不要把自己的检测规则当成密钥
      if (r !== 'scripts/check-env.js' && /TENCENT_SECRET[A-Z_]*\s*[:=]\s*['"]?[A-Za-z0-9]{16,}/i.test(txt)) {
        hits.secret.push(r);
      }
    }
  }

  walk(ROOT);

  const report = (label, arr, hint) => {
    if (!arr.length) return ok(`${label}：干净`);
    fails++;
    console.log(C.bad(`${label}：${arr.length} 处`));
    arr.slice(0, 15).forEach((x) => console.log(C.info('· ' + x)));
    if (arr.length > 15) console.log(C.info(`… 还有 ${arr.length - 15} 处`));
    if (hint) console.log(C.info('  → ' + hint));
  };

  report('真实 openid', hits.openid, 'ADMIN_OPENIDS 应改为读环境变量；示例数据用 oXXXXXXXXXXXX 占位');
  report('数据文件', hits.datafile, '确认是否为真实导出。是则删除并加 .gitignore');
  report('云厂商密钥', hits.secret, '立即移出仓库并轮换密钥（已 push 过就必须轮换）');
  report('备份目录', hits.backup, '整个目录删除，不要只加 gitignore');

  if (hits.localOnly.length) {
    console.log(C.warn(`本地配置里有 openid（${hits.localOnly.length} 处）—— 已 gitignore，不提交，仅提示`));
    hits.localOnly.slice(0, 5).forEach((x) => console.log(C.info('· ' + x)));
  }

  console.log(fails ? C.h(`\n❌ 零数据审计未通过（${fails} 类问题）`) : C.h('\n✅ 零数据审计通过：仓库里没有真实数据与凭据'));
  console.log('');
  process.exit(fails ? 1 : 0);
}
