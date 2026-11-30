# 云函数配置：超时与环境变量

部署完代码不代表能跑。这两件事不配，一个表现为**随机卡住**，一个表现为**管理功能点了没反应且不报错**——都属于最难自己查出来的那类。

<table>
<tr><th align="left">要做的</th><th align="left">不做的后果</th><th align="left">怎么修</th></tr>
<tr>
<td><b>把重负载函数的超时调大</b><br><sub>15–60 秒，看函数</sub></td>
<td>冷启动或数据量大时函数被强制中断，前端看到的是「一直转圈」</td>
<td><code>npm run deploy</code> 自动推<br><sub>或控制台逐个改</sub></td>
</tr>
<tr>
<td><b>配 <code>ADMIN_OPENIDS</code> 环境变量</b></td>
<td>所有管理功能返回「无权限」，<b>不报错</b>，只是点了没反应</td>
<td><code>.env</code> 写一行<br><sub>部署时自动注入</sub></td>
</tr>
</table>

配完用一条命令确认：

```bash
npm run audit:config
```

---

## 一、超时

### 为什么默认值一定不够

云开发新建云函数默认 **3 秒**（普通事件型函数，可选 1–900 秒）。而冷启动本身就要好几秒——`getRanking` 有 464 行，要实时聚合全部半庄记录算综点，**冷启动实测约 10 秒**。

3 秒的超时配上 10 秒的冷启动，结果就是：**当天第一个点开排行榜的人必然失败**，第二个人（实例已热）却能正常看到。这种「时好时坏」最难归因。

### ⚠️ 写 `config.json` 不等于生效

`cloud/functions/*/config.json` 里有一行 `"timeout": 20`，看起来配了。**但微信云开发的配置文件文档只明确承诺 `permissions` 和 `triggers` 两个字段，`timeout` 是否被读取，各版本表现不一致。**

实测过一个真实环境：89 个云函数里，config.json 写着 10/15/20/30/60 的有一大批，**云端实际值是 87 个 3 秒 + 1 个 10 秒 + 1 个 15 秒**——也就是说，除了当年手工在控制台点过的两个，其余全是默认值。

所以本仓库的规矩是：**`config.json` 里的 `timeout` 当作「期望值」，部署脚本负责把它真正推到云端，写完再回读校验。**

```bash
npm run deploy
```

每个函数会打印实际写入的值，末尾跟回读结果：

```
[ 4/27] ✔ getRanking  更新 · 4120 B · 20s
[ 9/27] ✔ getStats    更新 · 2860 B · 15s  ! · 超时未生效（云端 3s）
```

看到 `超时未生效` 就走控制台，别信脚本。

### 建议值

| 函数 | 建议 | 理由 |
|---|---|---|
| `getRanking` | **20s** | 实时聚合全部半庄，冷启动 ~10s |
| `calcTableFee` | 20s | 分页拉全部房间再算分摊 |
| `getStats` `getOpponentStats` `getHeadToHeadStats` `getPlayerRecentRanks` `getPlayerScoreTrend` `getAchievementRanking` | 15s | 多集合聚合 / 多页读取 |
| `checkAchievements` | 15s | 一局结算后批量判定，可能触发多次写 |
| `reviewHandSubmission` | 15s | 审核后要扣牌、发成就 |
| `auditDailyScoreDraws` `backfillNo4Achievements` `grantHistoryAchievements` `syncHiddenFortuneAchievements` | 60s | 批量遍历全库，本身就是长任务 |
| 其余普通函数 | 20s | 单文档读写，用不到这么多，但**超时是上限**，给宽不扣性能 |

这些是**起点**，不是圣旨。你的数据量翻十倍就该往上调。

表在 `scripts/lib/fn-timeout.js` 里，部署脚本和体检脚本共用同一份——所以「建议值」和「实际写进去的值」不会打架。本地 `config.json` 里显式写了 `timeout` 的，以 `config.json` 为准。

### 三种改法

**A · 控制台（零依赖，最稳）**

```
网页版云开发控制台 cloud.weixin.qq.com → 选小程序 → 云函数 → 点函数名 → 函数配置 → 超时时间 → 保存
```

> 微信开发者工具**内嵌**的那个控制台，超时时间常常是只读展示，改不动。要改去网页版。

**B · 脚本批量（推荐）**

```bash
npm run deploy          # 全部重部署 + 逐个推超时 + 回读校验
```

只部署代码、不想动配置时，用控制台。

**C · 只看不改**

```bash
npm run audit:config    # 只读：列出云端实际超时 vs 期望值 vs 未配环境变量
```

这个脚本只用 `ListFunctions` / `GetFunction`，**不写任何东西**，子账号给「云开发只读」就够。

---

## 二、环境变量

### 它是什么

`ADMIN_OPENIDS` = 管理员白名单，逗号分隔的 openid 列表。代码里读它来判断「这个人能不能发成就 / 解散房间 / 审核手牌」。

开源版**不写死任何 openid**——写死的意思就是，谁 clone 下来都成了你牌圈的管理员。

```js
const ADMIN_OPENIDS = (process.env.ADMIN_OPENIDS || '')
  .split(',').map((s) => s.trim()).filter(Boolean);
```

### 没配会怎样

**不会报错。** 数组为空 → 所有判断走 else 分支 → 返回「无权限」。

表现是：管理员打开小程序，管理入口**能看见**（前端读的是 `config/env.js`，那套是另一份配置），点进去每个操作都提示没权限。查日志也查不出错，因为没有异常。

### 涉及哪些函数（17 个）

```
announcement              auditDailyScoreDraws      backfillNo4Achievements
dissolveByCode            dissolveRoom              getAchievementEarners
getRoomDetail             grantAchievementToUser    grantCard
grantHistoryAchievements  grantTileDraws            login
reservation               reviewHandSubmission      revokeAchievementFromUser
searchUsersByNickname     updateRoomRules
```

`dissolveByCode` 还额外读 `ADMIN_DISSOLVE_KEY`（控制台测试用的备用密钥，不配则该通道关闭）。

> 想知道自己环境里缺哪些：`npm run audit:config` 会逐个列出来。

### 怎么拿自己的 openid

三条路，第一条最稳：

| 方法 | 步骤 |
|---|---|
| **查 users 集合** | 小程序里登录一次 → 云开发控制台 → 数据库 → `users` → 按 `createdAt` 倒序 → 找到自己昵称那条 → 复制 `_openid` |
| 看云函数日志 | 控制台 → 云函数 → `login` → 日志 → 找 `openid` 字段 |
| 打印 | 临时在 `login` 里 `console.log('MY OPENID', OPENID)`，重进小程序 |

拿到后是 `o` 开头、28 位左右的字符串。它等于这个环境里的身份凭据，别给别人。

### 怎么配

**A · `.env` + 部署（推荐）**

```bash
# 项目根 .env（已被 .gitignore 排除）
ADMIN_OPENIDS=oAAAA...,oBBBB...
```

```bash
npm run deploy
```

脚本按**源码里是否真的出现 `ADMIN_OPENIDS`** 决定注入给谁，不会给无关函数塞环境变量。每个函数会打印 `· 20s + ADMIN_OPENIDS`。

**B · 控制台逐个加**

```
云开发控制台 → 云函数 → 选函数 → 函数配置 → 环境变量 → 新增 ADMIN_OPENIDS → 保存
```

17 个函数，点一遍大概十分钟。配完务必跑 `npm run audit:config` 核对，别靠记忆。

---

## 三、验证：怎么确认真的生效了

配完别急着说「好了」。四条，从便宜到贵：

```bash
# 1. 配置层：云端值与期望值是否一致、环境变量是否到位
npm run audit:config
```

**2. 控制台抽查**：随便点开 `getRanking`，看「超时时间」是不是 20 秒。

**3. 实测一次**：小程序里打开排行榜（最好是隔天首次打开，触发冷启动），然后去控制台看这次调用的耗时。耗时接近超时值的，就是下一个要调的。

**4. 权限实测**：用**非管理员**的微信号打开小程序，管理入口应该看不见；如果看见了（说明 `config/env.js` 配漏了），点进去操作应该提示「无权限」——提示没权限是**对的**，说明后端校验生效了。

---

## 四、常见坑

| 现象 | 原因 | 处理 |
|---|---|---|
| config.json 改了，云端没变 | 微信端不保证读取该字段 | 以控制台/脚本写入为准，用 `audit:config` 核对 |
| 脚本报「配置未写入」 | 密钥没有该环境的配置权限 | 换主账号密钥，或走控制台 |
| 控制台改了，重新上传代码后又变回去 | 上传代码不会覆盖配置；但如果走了「新建」就会 | 用 `UpdateFunctionCode` 而不是删了重建 |
| 配置对旧版本不生效 | 配置作用于 `$LATEST` 版本 | 确认调用的是最新版本，或发布新版本 |
| 管理功能全部「无权限」 | 忘了配 `ADMIN_OPENIDS` | `.env` 写一行再部署 |
| 部署报 `Description` 相关错误 | 描述里带了 `—` 等特殊字符 | 脚本用的是 `RC mahjong`，改描述时注意 |
| 体检脚本报限频 | TCB 接口 20 次/秒 | 脚本已内置重试；仍失败就隔几秒重跑 |

---

## 五、什么时候不用管这些

- 只是本地读代码，不部署 → 全都不用管
- 部署了但只用核心对局功能，不用管理后台 → 超时仍要配（`getRanking` 就在核心链路里），环境变量可以不管
- 用微信开发者工具「右键 → 上传并部署」逐个传 → 超时要去网页版控制台改，环境变量同理

---

相关：[快速开始](QUICKSTART.md) · [开发指南](DEVELOPMENT.md) · [部署成本](../README.md#部署成本)
