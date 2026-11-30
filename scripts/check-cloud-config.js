#!/usr/bin/env node
'use strict';
/**
 * check-cloud-config.js — 只读体检：云端云函数的「超时」和「环境变量」是否符合预期
 *
 *   node scripts/check-cloud-config.js            体检
 *   node scripts/check-cloud-config.js --verbose  连通过项也逐条列出
 *
 * 只调 GetFunction / ListFunctions，**不写任何配置**。修法见 docs/CONFIG.md。
 *
 * 凭据从 .env 或环境变量读：TENCENT_SECRET_ID / TENCENT_SECRET_KEY / TCB_ENV_ID
 * 只读权限就够（可给一个只带「云开发只读」策略的子账号）。
 *
 * 退出码：0 = 没问题，1 = 有需要处理的项
 */

const fs = require('fs');
const path = require('path');
const { createClient, loadEnv, listAllFunctions } = require('./lib/tcb');
const { RECOMMENDED, localTimeout, resolveTimeout } = require('./lib/fn-timeout');

const ROOT = process.env.PROJECT_ROOT ? path.resolve(process.env.PROJECT_ROOT) : path.resolve(__dirname, '..');
const FN_ROOT = path.join(ROOT, 'cloud', 'functions');
const VERBOSE = process.argv.includes('--verbose'); // 逐条列出云端值，默认只看问题

loadEnv(ROOT);

const SECRET_ID = process.env.TENCENT_SECRET_ID;
const SECRET_KEY = process.env.TENCENT_SECRET_KEY;
const ENV_ID = process.env.TCB_ENV_ID || (() => {
  try {
    return require(path.join(ROOT, 'config', 'env.js')).envId;
  } catch {
    return null;
  }
})();
const REGION = process.env.TCB_REGION || 'ap-shanghai';

const C = {
  ok: (s) => `\x1b[32m✔\x1b[0m ${s}`,
  bad: (s) => `\x1b[31m✗\x1b[0m ${s}`,
  warn: (s) => `\x1b[33m!\x1b[0m ${s}`,
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
  b: (s) => `\x1b[1m${s}\x1b[0m`,
  h: (s) => `\n\x1b[1m${s}\x1b[0m`,
};

if (!SECRET_ID || !SECRET_KEY) {
  console.error(`${C.bad('缺少腾讯云密钥')}\n  在项目根建 .env：\n\n    TENCENT_SECRET_ID=...\n    TENCENT_SECRET_KEY=...\n    TCB_ENV_ID=cloud1-xxxxxxxx\n\n  ${C.dim('只做体检的话，子账号给「云开发只读」就够')}\n`);
  process.exit(1);
}
if (!ENV_ID) {
  console.error(C.bad('缺少 TCB_ENV_ID'));
  process.exit(1);
}

/** 源码里是否读管理员白名单 —— 决定它依赖哪个环境变量 */
function adminEnvOf(name) {
  try {
    const src = fs.readFileSync(path.join(FN_ROOT, name, 'index.js'), 'utf8');
    const need = [];
    if (/ADMIN_OPENIDS/.test(src)) need.push('ADMIN_OPENIDS');
    if (/ADMIN_DISSOLVE_KEY/.test(src)) need.push('ADMIN_DISSOLVE_KEY');
    return need;
  } catch {
    return [];
  }
}

/** GetFunction 带重试：TCB 限频 20 次/秒，并发高了会 RequestLimitExceeded */
async function getFunction(call, name, tries = 3) {
  for (let i = 0; ; i++) {
    try {
      return { ok: true, data: await call('GetFunction', { EnvId: ENV_ID, FunctionName: name }) };
    } catch (e) {
      const limit = /RequestLimitExceeded/.test(e.message || '');
      if (i >= tries - 1 || !limit) return { ok: false, err: e.message || String(e), limit };
      await new Promise((r) => setTimeout(r, 400 * (i + 1)));
    }
  }
}

async function pool(items, size, fn) {
  const out = [];
  for (let i = 0; i < items.length; i += size) {
    await Promise.all(items.slice(i, i + size).map(async (x) => out.push(await fn(x))));
  }
  return out;
}

(async () => {
  const { call } = createClient({ secretId: SECRET_ID, secretKey: SECRET_KEY, region: REGION });

  const list = await listAllFunctions(call, ENV_ID);
  const names = list.map((f) => f.FunctionName).sort();

  console.log(C.h('云函数配置体检'));
  console.log(`  环境  ${ENV_ID} · ${REGION}`);
  console.log(`  云端  ${names.length} 个函数\n`);

  const detail = await pool(names, 4, async (name) => {
    const r = await getFunction(call, name);
    if (!r.ok) {
      // 只有「找不到」才算未部署；限流等属于查询失败，不能混为一谈
      const notFound = /ResourceNotFound/.test(r.err);
      return { name, ok: false, notFound, err: r.err };
    }
    const d = r.data;
    const vars = (d.Environment && d.Environment.Variables) || [];
    return { name, ok: true, timeout: d.Timeout, memory: d.MemorySize, vars: vars.map((v) => v.Key) };
  });

  const live = detail.filter((d) => d.ok);
  const byTimeout = {};
  live.forEach((d) => (byTimeout[d.timeout] = (byTimeout[d.timeout] || 0) + 1));

  // ---------- 1. 超时 ----------
  console.log(C.b('1 · 超时'));
  const dist = Object.entries(byTimeout)
    .sort((a, b) => a[0] - b[0])
    .map(([t, n]) => `${t}s × ${n}`)
    .join(' ｜ ');
  console.log(`  云端分布：${dist || '—'}`);
  if (byTimeout[3]) {
    console.log(C.dim('  3 秒是云开发默认值。冷启动一次就要好几秒，重负载函数会直接被杀。'));
  }
  if (VERBOSE) {
    for (const d of live) console.log(`     ${d.name.padEnd(30)} ${String(d.timeout).padStart(3)}s  ${C.dim(d.memory + 'MB')}`);
  }

  // 分两档：有明确依据的（config.json 或建议表）算「必须处理」；其余只是还停在默认 3 秒
  const urgent = [];
  const baseline = [];
  for (const d of live) {
    const want = resolveTimeout(FN_ROOT, d.name);
    if (d.timeout >= want) continue;
    const explicit = localTimeout(FN_ROOT, d.name) || RECOMMENDED[d.name];
    if (explicit) urgent.push({ ...d, want, src: localTimeout(FN_ROOT, d.name) ? 'config.json' : '建议值' });
    else baseline.push({ ...d, want });
  }
  urgent.sort((a, b) => b.want - a.want);

  if (urgent.length) {
    console.log(C.warn(`  ${urgent.length} 个重负载函数低于期望值（必须处理）：`));
    for (const t of urgent) {
      console.log(`     ${t.name.padEnd(30)} 云端 ${String(t.timeout).padStart(3)}s  <  期望 ${String(t.want).padStart(3)}s  ${C.dim('(' + t.src + ')')}`);
    }
  } else {
    console.log(C.ok('  重负载函数全部达标'));
  }
  if (baseline.length) {
    const names = baseline.map((b) => b.name);
    const head = names.slice(0, 6).join(', ');
    console.log(C.dim(`  另有 ${baseline.length} 个普通函数仍是默认 3 秒（${head}${names.length > 6 ? ' …' : ''}）`));
    console.log(C.dim('  不致命，但一起提到 10 秒更保险 —— 它们是首页/列表这类高频调用，冷启动一样会踩。'));
  }

  // ---------- 2. 环境变量 ----------
  console.log(C.h('2 · 管理员环境变量'));
  const adminFns = names.filter((n) => adminEnvOf(n).length);
  const missing = [];
  const present = [];
  for (const n of adminFns) {
    const d = live.find((x) => x.name === n);
    if (!d) continue;
    const need = adminEnvOf(n);
    const lack = need.filter((k) => !d.vars.includes(k));
    if (lack.length) missing.push({ name: n, lack });
    else present.push({ name: n, need });
  }
  console.log(`  源码里读 ADMIN_* 的函数：${adminFns.length} 个`);
  console.log(`  云端已配置：${present.length} 个 ｜ 缺失：${missing.length} 个`);
  if (missing.length) {
    console.log(C.warn('  缺失清单（部署这批代码后，这些函数会一律返回「无权限」）：'));
    for (const m of missing) console.log(`     ${m.name.padEnd(30)} 缺 ${m.lack.join(', ')}`);
    console.log(C.dim('\n   ↑ 这是「静默失效」：不报错，只是管理功能点了没反应。修法见 docs/CONFIG.md'));
  } else if (adminFns.length) {
    console.log(C.ok('  全部已配置'));
  }

  // ---------- 3. 未部署 / 查询失败 ----------
  const notDeployed = detail.filter((d) => !d.ok && d.notFound);
  const queryFailed = detail.filter((d) => !d.ok && !d.notFound);
  if (notDeployed.length) {
    console.log(C.h('3 · 云端查不到的函数'));
    console.log(C.dim('  本地有代码但云端没有这个函数（没部署，或密钥看不到）：'));
    for (const d of notDeployed) console.log(`     ${d.name}`);
  }
  if (queryFailed.length) {
    console.log(C.h('4 · 查询失败'));
    console.log(C.dim('  这些函数没读到配置，结论里未计入。重跑一次通常就好（多半是限频）：'));
    for (const d of queryFailed) console.log(`     ${d.name.padEnd(30)} ${C.dim(String(d.err).slice(0, 90))}`);
  }

  // ---------- 结论 ----------
  const problems = urgent.length + missing.length;
  console.log(C.h('结论'));
  if (!problems) {
    console.log(C.ok('配置体检通过'));
    process.exit(0);
  }
  console.log(C.bad(`${problems} 项需要处理`));
  console.log(`
  超时：把云端值调到不低于期望值
    · 控制台：云开发控制台 → 云函数 → 选函数 → 配置 → 超时时间
    · 脚本：node scripts/deploy-functions.js   ${C.dim('（会按 config.json 逐个写入并回读校验）')}

  环境变量：在 .env 写 ADMIN_OPENIDS=o你的openid，再跑一次 deploy-functions.js
    或控制台逐个加（${adminFns.length} 个函数，见 docs/CONFIG.md 的清单）

  详细说明与验证方法：docs/CONFIG.md
`);
  process.exit(1);
})().catch((e) => {
  console.error('\n' + C.bad('体检中断') + '\n  ' + (e.message || e) + '\n');
  process.exit(1);
});
