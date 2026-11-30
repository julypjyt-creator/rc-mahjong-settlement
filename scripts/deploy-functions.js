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

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const { createClient, loadEnv } = require('./lib/tcb');
const { resolveTimeout } = require('./lib/fn-timeout');

const ROOT = process.env.PROJECT_ROOT ? path.resolve(process.env.PROJECT_ROOT) : path.resolve(__dirname, '..');
const FN_ROOT = path.join(ROOT, 'cloud', 'functions');

// ---------- .env ----------
loadEnv(ROOT);

const SECRET_ID = process.env.TENCENT_SECRET_ID;
const SECRET_KEY = process.env.TENCENT_SECRET_KEY;
const ENV_ID = process.env.TCB_ENV_ID || (() => {
  try { return require(path.join(ROOT, 'config', 'env.js')).envId; } catch { return null; }
})();
const REGION = process.env.TCB_REGION || 'ap-shanghai';
const RUNTIME = process.env.TCB_RUNTIME || 'Nodejs16.13';
// 兜底超时：config.json 和建议表都没有时用它。云开发默认 3s 必挂，这里给 20
const TIMEOUT = Number(process.env.TCB_TIMEOUT || 20);
// 管理员白名单：从 .env 或环境变量读，部署时自动注入到「用到它」的函数
const ADMIN_OPENIDS = process.env.ADMIN_OPENIDS || '';

const C = {
  ok: (s) => `\x1b[32m✔\x1b[0m ${s}`,
  bad: (s) => `\x1b[31m✗\x1b[0m ${s}`,
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
  warn: (s) => `\x1b[33m!\x1b[0m ${s}`,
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
const { call } = createClient({ secretId: SECRET_ID, secretKey: SECRET_KEY, region: REGION });

/** 该函数应使用的超时：config.json > 内置建议表 > TCB_TIMEOUT > 20 */
function timeoutFor(fnName) {
  return resolveTimeout(FN_ROOT, fnName, TIMEOUT);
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
    targets.forEach((t) => console.log(`  ${t.padEnd(30)} ${C.dim(timeoutFor(t) + 's')}`));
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
          Timeout: timeoutFor(name),
          InstallDependency: 'TRUE',
          Description: 'RC mahjong',
        });
      }
      await waitActive(name);

      // 配置：超时 + 管理员白名单
      // 超时取自该函数的 config.json（微信端不保证读取这个字段，所以在这里真正推到云端）
      const wantTimeout = timeoutFor(name);
      const cfg = { EnvId: ENV_ID, FunctionName: name, Timeout: wantTimeout };
      const notes = [`${wantTimeout}s`];
      if (ADMIN_OPENIDS && needsAdminEnv(name)) {
        cfg.Environment = { Variables: [{ Key: 'ADMIN_OPENIDS', Value: ADMIN_OPENIDS }] };
        notes.push('ADMIN_OPENIDS');
      }

      let warn = '';
      try {
        await call('UpdateFunctionConfiguration', cfg);
        // 回读校验：接口返回成功不代表配置真的写进去了
        const chk = await call('GetFunction', { EnvId: ENV_ID, FunctionName: name });
        if (chk.Timeout !== wantTimeout) warn += ` · 超时未生效（云端 ${chk.Timeout}s）`;
        if (cfg.Environment) {
          const keys = ((chk.Environment && chk.Environment.Variables) || []).map((v) => v.Key);
          if (!keys.includes('ADMIN_OPENIDS')) warn += ' · 环境变量未写入';
        }
      } catch (e) {
        warn += ` · 配置未写入（${e.message}）`;
      }

      const line = `${tag} ${C.ok(name)} ${C.dim((isUpdate ? '更新' : '新建') + ' · ' + size + ' B · ' + notes.join(' + '))}`;
      console.log(warn ? `${line}${C.warn(warn)}` : line);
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
