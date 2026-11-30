/**
 * 环境配置模板 — 复制成 env.js 后填真实值
 *
 *   cp config/env.example.js config/env.js
 *
 * env.js 已被 .gitignore 排除，不要提交。
 */
module.exports = {
  // 云开发环境 ID：微信开发者工具 → 云开发 → 设置 → 环境 ID
  envId: 'YOUR_ENV_ID',

  // 小程序 AppID：微信公众平台 → 开发 → 开发设置
  appid: 'YOUR_APPID',

  // 管理员 openid 列表（可留空）
  // 登录一次后看 login 云函数日志里的 OPENID
  adminOpenids: [],
};
