'use strict';
/**
 * 腾讯云 TCB API 最小客户端（TC3-HMAC-SHA256 签名）
 *
 * 只依赖 Node 内置模块，不装 SDK、不需要 CLI 登录态。
 * 被 deploy-functions.js 和 check-cloud-config.js 共用。
 *
 *   const { createClient } = require('./lib/tcb');
 *   const { call } = createClient({ secretId, secretKey, region });
 *   const res = await call('GetFunction', { EnvId, FunctionName });
 */

const crypto = require('crypto');
const https = require('https');
const fs = require('fs');
const path = require('path');

const HOST = 'tcb.tencentcloudapi.com';
const SERVICE = 'tcb';
const VERSION = '2018-06-08';

function createClient({ secretId, secretKey, region = 'ap-shanghai' }) {
  if (!secretId || !secretKey) {
    throw new Error('缺少 TENCENT_SECRET_ID / TENCENT_SECRET_KEY');
  }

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
      const kDate = hmac('TC3' + secretKey, date);
      const kSign = hmac(hmac(kDate, SERVICE), 'tc3_request');
      const sig = crypto.createHmac('sha256', kSign).update(toSign, 'utf8').digest('hex');
      const auth = `TC3-HMAC-SHA256 Credential=${secretId}/${scope}, SignedHeaders=content-type;host, Signature=${sig}`;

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
            'X-TC-Region': region,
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

  return { call };
}

/** 读项目根的 .env（不覆盖已存在的环境变量） */
function loadEnv(projectRoot) {
  const f = path.join(projectRoot, '.env');
  if (!fs.existsSync(f)) return;
  for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

/** 分页拉全量函数列表 */
async function listAllFunctions(call, envId) {
  const all = [];
  let offset = 0;
  for (;;) {
    const r = await call('ListFunctions', { EnvId: envId, Limit: 100, Offset: offset });
    const list = r.Functions || [];
    all.push(...list);
    offset += list.length;
    if (!list.length || offset >= (r.TotalCount || 0)) break;
  }
  return all;
}

module.exports = { createClient, loadEnv, listAllFunctions, HOST, VERSION };
