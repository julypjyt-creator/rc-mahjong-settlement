# QUICKSTART · 从克隆到跑起来

> 全程约 15 分钟（不含微信开发者工具首次编译）。
> 每一步都给了**预期输出**，对不上就停下看 `docs/VERIFY.md`。

---

## 0. 先说清楚：这里没有任何人的数据

这个仓库里**不含任何真实用户、房间、对局记录**。

- 没有数据库导出文件，没有备份目录，没有测试数据
- 所有集合都是**空**的，你自己建的局就是第一批数据
- 唯一会被写入的初始内容是**功能定义**（52 个成就定义、内置头像框定义），
  它们写在 `modules.json` 的 `seeds` 字段里，逐条列明，不藏东西

如果你在这个仓库里看到任何真实昵称、头像、openid —— 那是事故，请开 issue。

---

## 1. 环境准备

需要：

| 工具 | 版本 | 检查命令 |
|---|---|---|
| Node.js | ≥ 16（推荐 20+） | `node -v` |
| 微信开发者工具 | 最新稳定版 | — |
| 微信小程序账号 | 已开通云开发 | — |

```bash
node -v
```

预期：`v20.x.x` 或更高。低于 16 会在后面报语法错。

---

## 2. 克隆并自检

```bash
git clone https://github.com/julypjyt-creator/rc-mahjong-settlement.git
cd rc-mahjong-settlement
node scripts/check-env.js --probe
```

预期：

```
项目结构探针
✅ Node 20.x.x
✅ 模块清单 · modules.json
✅ app.json 模板 · app.template.json
✅ 功能答疑页 · wizard.html
✅ 前端页面目录 · pages
✅ 云函数目录 · cloud/functions
✅ 装配脚本 · scripts/assemble.js
✅ 模块清单可解析 · 9 个模块

✅ 项目结构完整，可以进入第 1 步（功能答疑）
```

---

## 3. 选功能（这就是「按需安装」）

### 方式 A · 用页面选（推荐）

```bash
open wizard.html        # macOS
start wizard.html       # Windows
xdg-open wizard.html    # Linux
```

直接在浏览器里勾选、填云环境、点「生成配置」，把下载的 `modules.answers.json` 放进项目根目录。

### 方式 B · 用命令行选

```bash
node scripts/assemble.js --modules core,achievement
```

9 个模块的说明见 `docs/MODULES.md`；`core` 必选，`fortune` 会自动带上 `achievement` 和 `core`。

> 用这种方式（而不是 `--answers`）时不会生成 `config/env.js`，先 `cp config/env.example.js config/env.js` 再填 envId 与 appid，否则第 5 步会报 `config/env.js 不存在`。

### 方式 C · 交给 AI

把项目根目录交给任意 AI 编码工具（Cursor / Claude Code / WorkBuddy 等），说一句：

> 帮我部署这个项目

它会读根目录的 `AGENTS.md`，按里面的契约先做功能问答，再装配。

---

## 4. 装配

```bash
node scripts/assemble.js --answers modules.answers.json
```

预期：

```
✅ 装配完成

  模块：core, achievement
  页面：14 / 25 已启用   隔离 11
  云函数：40 / 70 已启用   隔离 30

  ✅ 已写入 config/env.js（envId=cloud1-xxxxxxxx）

  回滚：node scripts/assemble.js --restore
  下一步：node scripts/check-env.js
```

发生了什么：

- `app.json` 被重写，只含你选的页面
- 没选的模块代码被移到 `.disabled/`（**没删**，随时能搬回来）
- 生成了 `config/env.js`（已被 `.gitignore` 排除）
- 生成了 `DEPLOY.md`（该部署什么，一条条列好）

---

## 5. 环境自检

```bash
node scripts/check-env.js
```

预期全绿：

```
✅ envId = cloud1-xxxxxxxx
✅ appid = wx0000000000000000
✅ adminOpenids = 1 个
✅ app.js 无硬编码云环境 ID
✅ .gitignore 覆盖关键排除项

✅ 环境就绪
```

有 ❌ 就按提示改。`config/env.js` 长这样：

```js
module.exports = {
  envId: 'cloud1-xxxxxxxx',
  appid: 'wx0000000000000000',
  adminOpenids: ['oXXXXXXXXXXXX'],
};
```

> **不知道 adminOpenids 填什么？** 先留空，把小程序的 `login` 云函数跑一次，
> 去云开发控制台 → 云函数 → login → 日志，里面有 `OPENID`。填进去就是管理员。

---

## 6. 建集合

```bash
npm i --no-save @cloudbase/node-sdk   # --no-save：不往 package.json 里写依赖，也不生成 lock 文件
```

在项目根目录建 `.env`：

```
TENCENT_SECRET_ID=你的SecretId
TENCENT_SECRET_KEY=你的SecretKey
TCB_ENV_ID=cloud1-xxxxxxxx
```

密钥：腾讯云控制台 → 访问管理 → API 密钥管理。
**`.env` 已在 `.gitignore` 里，不要提交。**

```bash
node scripts/init-collections.js
```

预期：

```
环境 cloud1-xxxxxxxx · 模块 core, achievement
需要 8 个集合（只建空集合，不写任何数据）

✔ users  已创建
✔ rooms  已创建
...
✔ 集合就绪
```

---

## 7. 部署云函数

```bash
node scripts/deploy-functions.js
```

预期逐个打勾：

```
共 27 个云函数 · 环境 cloud1-xxxxxxxx · ap-shanghai

云端现有 0 个函数

[ 1/27] ✔ login  新建 · 1832 B
[ 2/27] ✔ createRoom  新建 · 4210 B
...
✔ 全部 27 个部署完成
```

> 这里的 **27** 是「只装 core」的数量。你装了几个模块，就部署几个函数
> （全量 = 61，见 `node scripts/assemble.js --list`）。数字对不上不是错误。

**如果这一步失败**（密钥权限、Runtime 下线等），退路是用微信开发者工具：
`cloud/functions/` 里每个函数目录右键 → 上传并部署。手动点一遍也能过（只装 core 是 27 个）。

### 7.3 超时（部署脚本已代劳，但你要知道它在干什么）

云开发新建函数默认 **3 秒**超时。`getRanking` 冷启动实测就要 **10 秒**，3 秒必然失败——表现是「排行榜第一次打开转圈，第二次就好了」。

部署脚本会把每个函数 `config.json` 里写的 `timeout`（`getRanking` 是 20）**真正推到云端**，写完再用 `GetFunction` 回读一遍。正常输出：

```
[ 4/27] ✔ getRanking  更新 · 4120 B · 20s
```

如果末尾出现 `! · 超时未生效（云端 3s）`，说明接口没写进去，去网页版控制台手动改：

```
cloud.weixin.qq.com → 云函数 → 选函数 → 函数配置 → 超时时间 → 保存
```

> ⚠️ **`config.json` 里的 `timeout` 不能单独当依据。** 微信端的配置文件文档只明确承诺 `permissions` 和 `triggers`，`timeout` 是否被读取要看版本。以云端实际值为准，用 `npm run audit:config` 看。
>
> 建议值逐个列在 [`docs/CONFIG.md`](CONFIG.md)。

### 7.5 配置管理员（两处，别漏）

管理员权限在**前端和后端各读一次**，两边都要配：

| 位置 | 变量 | 用途 |
|---|---|---|
| `config/env.js` → `adminOpenids` | 数组 | 前端判断要不要显示管理入口 |
| 云函数环境变量 `ADMIN_OPENIDS` | 逗号分隔字符串 | 后端真正校验权限 |

云函数这边，**两种做法，推荐第一种**：

**做法 1 · 部署时自动注入（省事）**

在项目根建 `.env`（已被 `.gitignore` 排除）：

```bash
ADMIN_OPENIDS=o你的openid1,o你的openid2
```

然后正常部署：

```bash
node scripts/deploy-functions.js
```

脚本会读这个值，自动注入到「源码里真的读 `ADMIN_OPENIDS`」的那批函数，逐个打印 `· 已注入 ADMIN_OPENIDS`。
**不用去控制台一个个点。**

> 这一步依赖腾讯云 `UpdateFunctionConfiguration` 接口。如果你的密钥没有配置权限，脚本会打印「配置未写入」但**不会中断部署**——这时退回做法 2。

**做法 2 · 控制台手动配**

云开发控制台 → 云函数 → 逐个给**含管理功能的函数**加环境变量 `ADMIN_OPENIDS`，值为你的 openid。
涉及函数：`grantAchievementToUser`、`grantCard`、`grantTileDraws`、`revokeAchievementFromUser`、`grantHistoryAchievements`、`reviewHandSubmission`、`dissolveByCode`、`dissolveRoom`、`updateRoomRules`、`getRoomDetail`、`getAchievementEarners`、`announcement`、`reservation`、`login`、`auditDailyScoreDraws`、`searchUsersByNickname`、`backfillNo4Achievements`。

> 代码里不写死任何 openid —— 环境变量为空时，管理员功能**全部关闭并返回「无权限」**，不会误开。

`dissolveByCode` 另有一个控制台测试用的备用密钥，读环境变量 **`ADMIN_DISSOLVE_KEY`**（不配则该通道关闭）。它原先硬编码在代码里，开源时已改掉 —— 硬编码的密钥一旦公开，等于把「解散任意房间」的权限给了所有人。

#### 怎么拿到自己的 openid

openid 不是微信号，也不在你个人资料里。三条路，第一条最稳：

| 方法 | 步骤 | 适用 |
|---|---|---|
| **查 users 集合**（推荐） | 小程序里正常登录一次 → 云开发控制台 → 数据库 → `users` → 按 `createdAt` 倒序 → 找到自己昵称那条 → 复制 `_openid` | 已能登录 |
| 看云函数日志 | 控制台 → 云函数 → `login` → 日志 → 找 `openid` 字段 | 已在跑 |
| 打印 | 临时在 `login` 里 `console.log('MY OPENID', OPENID)`，重进小程序，看控制台 | 前两条都不行 |

拿到后是 `o` 开头的 28 位字符串，形如 `oABCD1234...`。**不要交给自己以外的人**，它等于这个环境里的身份凭据。

#### 配完必须核对

```bash
npm run audit:config
```

它只读、不写，会逐个检查：云端超时值够不够、17 个管理函数有没有拿到 `ADMIN_OPENIDS`。

```
1 · 超时
  云端分布：3s × 87 ｜ 10s × 1 ｜ 15s × 1
!   34 个重负载函数低于期望值（必须处理）：
     getRanking                     云端   3s  <  期望  20s  (config.json)
  另有 53 个普通函数仍是默认 3 秒（不致命，一起提到 20 秒更保险）

2 · 管理员环境变量
  源码里读 ADMIN_* 的函数：17 个
  云端已配置：0 个 ｜ 缺失：17 个
!   缺失清单（部署这批代码后，这些函数会一律返回「无权限」）：
     login                          缺 ADMIN_OPENIDS
     ...
```

输出分两档是有意的：**上一档必须处理**（重负载函数，3 秒真会挂），**下一档只是还没调**。

全绿才算配好。**「无权限」不会报错**，只表现为点了没反应，所以这一步不能省。

细节（建议超时值、三种改法、七类常见坑）见 [`docs/CONFIG.md`](CONFIG.md)。

---

## 8. 跑初始化

按 `DEPLOY.md` 第 3 节，例如成就系统需要：

在云开发控制台 → 云函数 → `initAchievements` → 测试，传空对象 `{}`。

跑完去数据库看 `achievement_defs`，应该有 52 条。

> 这一步写的是**成就定义**，不是用户数据。

---

## 9. 打开项目

微信开发者工具 → 导入项目 → 选择**项目根目录** → 填入你自己的 AppID。

注意两点：

1. **AppID 必须换成你自己的**，别人的用不了
2. 编译后如果白屏，八成是 `app.json` 里还有未装配的页面 —— 跑 `node scripts/check-env.js --verify`

---

## 常见问题

| 现象 | 原因 | 处理 |
|---|---|---|
| 白屏 / 页面不存在 | app.json 与目录不一致 | `node scripts/assemble.js` 重跑一次 |
| 云函数全部 `-501000` | 云函数没部署或环境 ID 填错 | 检查 `config/env.js` 与云开发控制台是否同一个环境 |
| 管理页打不开 | `adminOpenids` 为空 | 按第 5 步填自己的 openid |
| 成就页空白 | 没跑 `initAchievements` | 按第 8 步跑一次 |
| `Cannot find module '@cloudbase/node-sdk'` | 没装依赖 | `npm i @cloudbase/node-sdk` |
| 想改回全量 | 装配把不用的挪走了 | `node scripts/assemble.js --restore` |
