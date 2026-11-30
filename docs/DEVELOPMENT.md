# DEVELOPMENT · 云函数怎么写

> 给要改代码、加功能的人。只想跑起来的话看 [`QUICKSTART.md`](QUICKSTART.md)，不用读这篇。
>
> **这篇里的数字和写法都是从当前代码里统计出来的**，不是设计意图。改代码前先看最后那节「不要做的事」。

---

## 1. 先理解一件事：函数之间不互相调用

整个项目 70 个云函数，**没有一个 `cloud.callFunction` 去调另一个云函数**。唯一耦合点是数据库。

这意味着：

| 看起来该这样 | 实际是这样 |
|---|---|
| `confirmHanchan` 调 `checkAchievements` | 两个函数各自被前端调用，靠 `hanchan_records` 的状态字段衔接 |
| `login` 返回用户全集 | `login` 只返回基础信息 + `isAdmin`，其余按需另调 |
| 一个「大函数」处理房间所有事 | `createRoom` / `joinRoom` / `dissolveRoom` / `updateRoomRules` 各管一件事 |

好处是单个函数挂了不会连带崩。代价是**同一个校验逻辑会在多个函数里重复**（比如「只有房间成员能操作」在 5 个函数里各写一遍）。这是已知的技术债，不是疏忽。

---

## 2. 五个固定套路

70 个函数里 51 个用 `cloud.getWXContext()` 取 openid。剩下的 19 个是初始化、定时任务、工具函数，没有调用者身份。

### 2.1 骨架

```js
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext()

  // 1) 入参校验 —— 先做，不要等到查完库才发现少参数
  const { roomId } = event
  if (!roomId) return { success: false, message: '缺少 roomId' }

  try {
    // 2) openid → users._id（项目里对外用的都是 users._id，不是 _openid）
    const userRes = await db.collection('users').where({ _openid: OPENID }).limit(1).get()
    if (userRes.data.length === 0) return { success: false, message: '用户不存在' }
    const user = userRes.data[0]

    // 3) 权限校验
    // ...

    // 4) 干活
    // ...

    return { success: true, data: { /* ... */ } }
  } catch (err) {
    console.error('[函数名]', err)
    return { success: false, message: err.message }
  }
}
```

### 2.2 返回值只有两种形状

```js
{ success: true,  data: { ... } }        // 成功，数据放 data
{ success: false, message: '为什么失败' }  // 失败，reason 给人看
```

全项目统一，前端 `res.result.success` 判断。**不要**返回裸数组，也**不要**用 `code: 0` 那套。

### 2.3 openid 有两套，别混

| 字段 | 是什么 | 用在哪 |
|---|---|---|
| `_openid` | 微信 openid，云开发自动写入 | 只用来「查自己」：`where({ _openid: OPENID })` |
| `users._id` | 数据库主键 | **所有业务关联**（房间成员、对局分数、成就）都用这个 |

写进任何业务表之前，先把 openid 换成 `users._id`。

### 2.4 权限判定的四种来源

按严格程度排序，选一种，别叠加：

| 来源 | 判定方式 | 典型函数 |
|---|---|---|
| 管理员 | `ADMIN_OPENIDS.includes(OPENID)`，读环境变量 | `grantCard`、`announcement` |
| 房主 | `room.ownerUserId === user._id` | `updateRoomRules` |
| 房间成员 | `(room.memberUserIds \|\| []).includes(user._id)` | `dissolveRoom` |
| 历史参与者 | 查 `hanchan_records` 里有没有自己的 userId | `dissolveByCode` |

管理员白名单**读环境变量**，代码里一个 openid 都没有：

```js
const ADMIN_OPENIDS = (process.env.ADMIN_OPENIDS || '')
  .split(',').map((s) => s.trim()).filter(Boolean)
```

环境变量没配 → 数组为空 → 管理员功能全部返回「无权限」。**默认是关的**，不会因为漏配而误开。

配法：项目根 `.env` 里写 `ADMIN_OPENIDS=o你的openid`，部署脚本按「源码里是否出现 `ADMIN_OPENIDS`」自动注入，不用逐个点控制台。

### 2.5 每个函数目录三个文件

```
cloud/functions/<名字>/
├── index.js       # 入口，exports.main
├── package.json   # 依赖，几乎只需 wx-server-sdk
└── config.json    # 权限声明，一般是空 openapi 数组
```

`package.json` 最小形态：

```json
{
  "name": "mahjong-<名字>",
  "version": "1.0.0",
  "main": "index.js",
  "dependencies": { "wx-server-sdk": "latest" }
}
```

`config.json` 只在要调微信开放接口（发订阅消息等）时才有内容，否则：

```json
{ "permissions": { "openapi": [] } }
```

---

## 3. 加一个新函数：五步

以「查询某人本月的对局数」为例，函数名 `getMonthlyGames`。

### 步骤 1 · 建目录

```bash
mkdir -p cloud/functions/getMonthlyGames
```

三个文件照上一节的形态写。

### 步骤 2 · 在 `modules.json` 里登记

这一步**不能漏**。装配脚本按 `modules.json` 决定哪些函数保留，没登记的会被移进 `.disabled/`，等于没装。

```json
{
  "modules": {
    "core": {
      "functions": [
        "...",
        "getMonthlyGames"
      ]
    }
  }
}
```

登记到哪个模块，取决于它服务于哪个功能。跨模块的基础能力放 `core`。

### 步骤 3 · 装配校验

```bash
node scripts/check-env.js --verify
```

它会检查「清单里的在不在磁盘」和「磁盘上的有没有登记」两个方向。**少登记一个，用户装配后就少一个函数，而且运行时不报错——只会「点了没反应」。**

### 步骤 4 · 部署

三种方式，任选：

```bash
# A. 批量（推荐）
node scripts/deploy-functions.js

# B. 只部署一个（调试时快）
node scripts/deploy-functions.js --only getMonthlyGames

# C. 微信开发者工具
#    cloud/functions/getMonthlyGames 右键 → 上传并部署：云端安装依赖
```

### 步骤 5 · 验证

云开发控制台 → 云函数 → `getMonthlyGames` → 测试，传一段真实 event：

```json
{ "month": "2026-11" }
```

看返回是不是 `{ "success": true, "data": {...} }`。**不要只看前端点得动**——前端可能吞了错误。

---

## 4. 集合清单

写新函数前先确认你要的集合存在。`scripts/init-collections.js` 建的就是这 16 个：

| 集合 | 存什么 |
|---|---|
| `users` | 用户档案，主键 `_id` |
| `rooms` | 房间，含 `code` / `memberUserIds` / `status` |
| `hanchan_records` | 半庄对局，含 `calculatedScores` / `inputs` |
| `achievement_defs` | 成就定义，52 条，**功能数据不是用户数据** |
| `user_achievements` | 用户已获得的成就 |
| `avatar_frames` | 头像框定义 |
| `room_messages` | 房间留言 |
| `user_fortunes` | 抽签记录 |
| `user_daily_scores` | 每日综点快照（已停更） |
| `tile_draws` | 抽牌记录 |
| `tile_draw_quota` | 抽牌配额 |
| `tile_hand_submissions` | 提交的手牌 |
| `tile_draw_audit_log` | 抽牌派发审计，幂等靠它 |
| `h2h_export` | 对战导出 |
| `announcements` | 版本公告 |
| `api_keys` | Open API 密钥（只存 sha256） |

新增集合要在 `modules.json` 对应模块的 `collections` 数组里登记 —— `init-collections.js` 不是硬编码清单，它按你装的模块取并集。不登记就建不出来，函数一调就报「collection not exists」。

---

## 5. 部署时最容易踩的四个坑

| 坑 | 表现 | 处理 |
|---|---|---|
| **超时 3 秒** | 冷启动时函数直接超时，前端看是「没反应」 | `npm run deploy` 会把 `config.json` 的 `timeout` 推到云端并回读校验。`getRanking` 冷启动就要 10s |
| **`config.json` 的 timeout 不生效** | 改了文件、云端仍是 3s，看不出任何异常 | 微信端不保证读取该字段。**以云端为准**，`npm run audit:config` 核对 |
| **环境变量没配** | 管理功能全部「无权限」，不报错 | `.env` 写 `ADMIN_OPENIDS`，`deploy-functions.js` 按源码匹配自动注入；否则控制台逐个配 |
| **忘了云端装依赖** | `Cannot find module 'wx-server-sdk'` | 部署时选「云端安装依赖」，不要选「上传所有文件」 |
| **Runtime 版本** | Nodejs16 已 EOL | 新建环境选 Nodejs18 及以上 |

> 前三条的完整做法、建议超时值、验证方法：**[`CONFIG.md`](CONFIG.md)**。

---

## 6. 不要做的事

1. **不要在代码里写死 openid。** 用 `process.env.ADMIN_OPENIDS`。写死过一次，开源时全量返工 17 个函数。
2. **不要在代码里写死密钥。** 密钥进环境变量。`dissolveByCode` 曾有一个硬编码的 `adminKey`，代码一公开就等于把解散权限给了所有人。
3. **不要让函数调函数。** 现在零跨函数调用，破坏这条会引入超时链和循环依赖。
4. **不要返回裸数据。** 统一 `{ success, data|message }`。
5. **不要用 `rm` 精简目录。** 用 `node scripts/assemble.js` 隔离，它可回滚（`--restore`）。
6. **不要提交 `config/env.js`、`.env`、真实 openid、真实对局数据。** 提交前跑 `node scripts/preflight.js`。

---

## 7. 改完自检

```bash
node scripts/check-env.js --verify    # 页面/函数与清单是否自洽
node scripts/check-env.js --data      # 有没有泄漏 openid / 数据 / 密钥
npm test                              # 5 个文件 / 81 项纯逻辑断言
node scripts/preflight.js             # 发布前全套 7 组
```

四条都绿再提交。
