#!/usr/bin/env node
/**
 * deploy-functions.js — 批量部署云函数（走腾讯云 TCB API，不需要 CLI 登录态）
 *
 *   node scripts/deploy-functions.js                 部署 .modules-state.json 里的全部函数
 *   node scripts/deploy-functions.js --dry           只看要部署哪些
 *   node scripts/deploy-functions.js --only login,createRoom
 *
 * 凭据从 .env 或环境变量读：
 *   TENCENT_SECRET_ID / TENCENT_SECRET_KEY / TCB_ENV_ID / TCB_REGION
 *
 * 只打包 index.js + package.json + config.json，依赖交给云端安装（InstallDependency=TRUE）。
 * 依赖系统 zip 命令（macOS/Linux 自带）。
 */
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const https = require('https');
const { execSync } = require('child_process');

const ROOT = process.env.PROJECT_ROOT ? path.resolve(process.env.PROJECT_ROOT) : path.resolve(__dirname, '..');
const FN_ROOT = path.join(ROOT, 'cloud', 'functions');

// ---------- .env ----------
function loadEnv() {
  const f = path.join(ROOT, '.env');
  if (!fs.existsSync(f)) return;
  for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
loadEnv();

const SECRET_ID = process.env.TENCENT_SECRET_ID;
const SECRET_KEY = process.env.TENCENT_SECRET_KEY;
const ENV_ID = process.env.TCB_ENV_ID || (() => {
  try { return require(path.join(ROOT, 'config', 'env.js')).envId; } catch { return null; }
})();
const REGION = process.env.TCB_REGION || 'ap-shanghai';
const RUNTIME = process.env.TCB_RUNTIME || 'Nodejs16.13';
// 超时：默认 20s。云开发默认 3s，而 getRanking 冷启动就要 10s+，不调必超时
const TIMEOUT = Number(process.env.TCB_TIMEOUT || 20);
// 管理员白名单：从 .env 或环境变量读，部署时自动注入到「用到它」的函数
const ADMIN_OPENIDS = process.env.ADMIN_OPENIDS || '';

const C = {
  ok: (s) => `\x1b[32m✔\x1b[0m ${s}`,
  bad: (s) => `\x1b[31m✗\x1b[0m ${s}`,
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
  b: (s) => `\x1b[1m${s}\x1b[0m`,
};

if (!SECRET_ID || !SECRET_KEY) {
  console.error(`${C.bad('缺少腾讯云密钥')}\n  在项目根目录建 .env：\n\n    TENCENT_SECRET_ID=...\n    TENCENT_SECRET_KEY=...\n    TCB_ENV_ID=${ENV_ID || 'cloud1-xxxxxxxx'}\n    ADMIN_OPENIDS=o你的openid   # 可选，自动注入到管理类函数\n\n  密钥获取：腾讯云控制台 → 访问管理 → API 密钥管理\n  ${C.dim('.env 已在 .gitignore 里，不会提交')}\n`);
  process.exit(1);
}
if (!ENV_ID) {
  console.error(C.bad('缺少 TCB_ENV_ID') + '\n  写在 .env 里，或先跑 node scripts/assemble.js 生成 config/env.js\n');
  process.exit(1);
}

// ---------- TC3 签名 ----------
const HOST = 'tcb.tencentcloudapi.com';
const SERVICE = 'tcb';
const VERSION = '2018-06-08';
const sha256hex = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');
const hmac = (k, s) => crypto.createHmac('sha256', k).update(s, 'utf8').digest();

function call(action, payload) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const ts = Math.floor(Date.now() / 1000);
    const date = new Date(ts * 1000).toISOString().slice(0, 10);
    const ct = 'application/json; charset=utf-8';
    const canonical = ['POST', '/', '', `content-type:${ct}\nhost:${HOST}\n`, 'content-type;host', sha256hex(body)].join('\n');
    const scope = `${date}/${SERVICE}/tc3_request`;
    const toSign = ['TC3-HMAC-SHA256', ts, scope, sha256hex(canonical)].join('\n');
    const kDate = hmac('TC3' + SECRET_KEY, date);
    const kService = hmac(kDate, SERVICE);
    const kSign = hmac(kService, 'tc3_request');
    const sig = crypto.createHmac('sha256', kSign).update(toSign, 'utf8').digest('hex');
    const auth = `TC3-HMAC-SHA256 Credential=${SECRET_ID}/${scope}, SignedHeaders=content-type;host, Signature=${sig}`;

    const req = https.request(
      {
        hostname: HOST,
        method: 'POST',
        path: '/',
        headers: {
          'Content-Type': ct,
          Host: HOST,
          'X-TC-Action': action,
          'X-TC-Version': VERSION,
          'X-TC-Timestamp': String(ts),
          'X-TC-Region': REGION,
          Authorization: auth,
        },
      },
      (res) => {
        let d = '';
        res.on('data', (c) => (d += c));
        res.on('end', () => {
          try {
            const json = JSON.parse(d);
            if (json.Response && json.Response.Error) {
              const e = new Error(json.Response.Error.Code + ': ' + json.Response.Error.Message);
              e.code = json.Response.Error.Code;
              return reject(e);
            }
            resolve(json.Response);
          } catch {
            reject(new Error(d.slice(0, 400)));
          }
        });
      }
    );
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

async function listAll() {
  const all = [];
  let offset = 0;
  for (;;) {
    const r = await call('ListFunctions', { EnvId: ENV_ID, Limit: 100, Offset: offset });
    const list = r.Functions || [];
    all.push(...list);
    offset += list.length;
    if (!list.length || offset >= (r.TotalCount || 0)) break;
  }
  return all;
}

/** 这个函数的源码里是否读 ADMIN_OPENIDS —— 决定要不要注入环境变量 */
function needsAdminEnv(fnName) {
  try {
    const src = fs.readFileSync(path.join(ROOT, 'cloud', 'functions', fnName, 'index.js'), 'utf8');
    return /ADMIN_OPENIDS|ADMIN_DISSOLVE_KEY/.test(src);
  } catch {
    return false;
  }
}

function makeZip(fnName) {
  const dir = path.join(FN_ROOT, fnName);
  if (!fs.existsSync(path.join(dir, 'index.js'))) throw new Error('找不到入口 ' + path.join(dir, 'index.js'));
  const files = ['index.js', 'package.json', 'config.json'].filter((f) => fs.existsSync(path.join(dir, f)));
  const out = path.join(require('os').tmpdir(), `${fnName}-deploy.zip`);
  if (fs.existsSync(out)) fs.unlinkSync(out);
  execSync(`zip -q ${JSON.stringify(out)} ${files.join(' ')}`, { cwd: dir });
  return { zipPath: out, size: fs.statSync(out).size };
}

async function waitActive(name, tries = 20) {
  for (let i = 0; i < tries; i++) {
    const r = await call('GetFunction', { EnvId: ENV_ID, FunctionName: name });
    if (r.Status === 'Active') return r;
    if (/Failed$/.test(r.Status || '')) throw new Error('函数状态异常 ' + r.Status + ' ' + (r.StatusDesc || ''));
    await new Promise((res) => setTimeout(res, 2000));
  }
  throw new Error('等待就绪超时');
}

// ---------- 主流程 ----------
(async () => {
  const argv = process.argv.slice(2);
  const DRY = argv.includes('--dry');
  const onlyIdx = argv.indexOf('--only');

  let targets;
  if (onlyIdx >= 0) {
    targets = argv[onlyIdx + 1].split(',').map((s) => s.trim()).filter(Boolean);
  } else {
    const stateFile = path.join(ROOT, '.modules-state.json');
    if (!fs.existsSync(stateFile)) {
      console.error(C.bad('没有 .modules-state.json') + '\n  先跑 node scripts/assemble.js --answers modules.answers.json\n');
      process.exit(1);
    }
    targets = JSON.parse(fs.readFileSync(stateFile, 'utf8')).functions || [];
  }

  if (!targets.length) {
    console.error(C.bad('没有要部署的函数'));
    process.exit(1);
  }

  console.log(C.b(`\n共 ${targets.length} 个云函数 · 环境 ${ENV_ID} · ${REGION}\n`));
  if (DRY) {
    targets.forEach((t) => console.log('  ' + t));
    console.log(C.dim('\n--dry 模式，未实际部署\n'));
    return;
  }

  const existing = await listAll();
  const existSet = new Set(existing.map((f) => f.FunctionName));
  console.log(C.dim(`云端现有 ${existing.length} 个函数\n`));

  const failed = [];
  let done = 0;

  for (const name of targets) {
    const tag = `[${String(++done).padStart(String(targets.length).length)}/${targets.length}]`;
    try {
      const { zipPath, size } = makeZip(name);
      const code = { ZipFile: fs.readFileSync(zipPath).toString('base64') };
      const isUpdate = existSet.has(name);

      if (isUpdate) {
        await call('UpdateFunctionCode', {
          EnvId: ENV_ID,
          FunctionName: name,
          Code: code,
          Handler: 'index.main',
          InstallDependency: 'TRUE',
        });
      } else {
        await call('CreateFunction', {
          EnvId: ENV_ID,
          FunctionName: name,
          Runtime: RUNTIME,
          Code: code,
          Handler: 'index.main',
          MemorySize: 256,
          Timeout: 10,
          InstallDependency: 'TRUE',
          Description: 'RC mahjong',
        });
      }
      await waitActive(name);

      // 配置：超时 + 管理员白名单（只给真正读 ADMIN_OPENIDS 的函数注入，避免无谓扩散）
      const cfg = { EnvId: ENV_ID, FunctionName: name, Timeout: TIMEOUT };
      let envNote = '';
      if (ADMIN_OPENIDS && needsAdminEnv(name)) {
        cfg.Environment = { Variables: [{ Key: 'ADMIN_OPENIDS', Value: ADMIN_OPENIDS }] };
        envNote = ' · 已注入 ADMIN_OPENIDS';
      }
      try {
        await call('UpdateFunctionConfiguration', cfg);
      } catch (e) {
        envNote += C.warn(` · 配置未写入（${e.message}）`);
      }

      console.log(`${tag} ${C.ok(name)} ${C.dim((isUpdate ? '更新' : '新建') + ' · ' + size + ' B' + envNote)}`);
    } catch (e) {
      failed.push({ name, msg: e.message });
      console.log(`${tag} ${C.bad(name)} ${C.dim(e.message)}`);
    }
  }

  console.log('');
  if (failed.length) {
    console.log(C.bad(`${failed.length} 个失败`));
    failed.forEach((f) => console.log(`  · ${f.name} — ${f.msg}`));
    console.log(C.dim('\n常见原因：Description 不能带「—」等特殊字符；Runtime 已下线；密钥无该环境的写权限\n'));
    process.exit(1);
  }
  console.log(C.ok(`全部 ${targets.length} 个部署完成`));
  console.log(C.dim('\n下一步：node scripts/init-collections.js，然后跑 DEPLOY.md 里列出的 seed\n'));
})().catch((e) => {
  console.error('\n' + C.bad('部署中断') + '\n  ' + (e.message || e) + '\n');
  process.exit(1);
});
