<div align="center">

# RC立直计分

**线下立直麻将 · 半庄结算与战绩管理小程序**

微信小程序原生框架 + 微信云开发（CloudBase）· 免构建 · 一键部署

![平台](https://img.shields.io/badge/platform-微信小程序-07C160?style=flat-square)
![架构](https://img.shields.io/badge/backend-微信云开发-1AAD19?style=flat-square)
![构建](https://img.shields.io/badge/build-无构建步骤-blue?style=flat-square)
![协议](https://img.shields.io/badge/license-MIT-black?style=flat-square)

[![CI](https://github.com/julypjyt-creator/rc-mahjong-settlement/actions/workflows/ci.yml/badge.svg)](https://github.com/julypjyt-creator/rc-mahjong-settlement/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/julypjyt-creator/rc-mahjong-settlement?style=flat-square)](https://github.com/julypjyt-creator/rc-mahjong-settlement/releases)
[![模块选择器](https://img.shields.io/badge/在线-模块选择器-FA8C16?style=flat-square)](https://julypjyt-creator.github.io/rc-mahjong-settlement/)

**🧩 [在线模块选择器](https://julypjyt-creator.github.io/rc-mahjong-settlement/)** —— 不用装任何东西，勾几个功能就知道能装出什么、生成对应的装配命令。

</div>

---

> **这是什么**：一群线下打日麻的朋友，需要一个能记账、能算综点、能看战绩、能看排名、能约桌、能查数据的工具。
> 纸笔算不清楚，Excel 传不动，于是有了这个。
>
> **这不是什么**：不含线上撮合、不含任何资金往来、不含赌博功能。台费模块只是**线下费用分摊的计算器**，默认关闭。
>
> **它比看上去好玩**：内置抽牌小游戏、卡牌收集、签运图鉴、成就徽章；台费既能按半庄数分摊，也能按时长分摊；
> 战绩页除了对局数和平均顺位，还有最高打点、顺位分布、役满/三倍满/倍满统计。
> 另外留了一套**只读 Open API**，自己接个群机器人，就能在群里直接查综点。新玩法等你二创。

---

## 目录

- [界面](#界面)
- [功能](#功能)
- [按需装配](#按需装配不用的功能不会装进来)
- [快速开始](#快速开始)
- [部署成本](#部署成本)
- [技术架构](#技术架构)
- [三套主题](#三套主题)
- [数据与隐私](#数据与隐私)
- [路线图](#路线图)
- [常见问题](#常见问题)

---

## 界面

> 截图取自真实使用环境，**所有玩家头像与昵称均已打马赛克**。

<table>
<tr>
<td align="center" width="25%"><img src="docs/screenshots/01-home.jpg" width="200"><br><sub><b>首页</b> · 三主题切换 / 公告 / 快捷入口</sub></td>
<td align="center" width="25%"><img src="docs/screenshots/02-create-room.jpg" width="200"><br><sub><b>创建房间</b> · 顺位分与算分参数</sub></td>
<td align="center" width="25%"><img src="docs/screenshots/03-room.jpg" width="200"><br><sub><b>房间内</b> · 多人累计总分与 Bonus</sub></td>
<td align="center" width="25%"><img src="docs/screenshots/13-enter-hanchan.jpg" width="200"><br><sub><b>录入半庄</b> · 四人各自选座位报点数</sub></td>
</tr>
<tr>
<td align="center"><img src="docs/screenshots/04-room-detail.jpg" width="200"><br><sub><b>半庄记录</b> · 逐局点数与顺位</sub></td>
<td align="center"><img src="docs/screenshots/05-history.jpg" width="200"><br><sub><b>历史记录</b> · 房间流水与台费入口</sub></td>
<td align="center"><img src="docs/screenshots/12-lobby.jpg" width="200"><br><sub><b>实况</b> · 进行中的房间</sub></td>
<td align="center"><img src="docs/screenshots/06-stats.jpg" width="200"><br><sub><b>战绩统计</b> · 对局数与顺位分布</sub></td>
</tr>
<tr>
<td align="center"><img src="docs/screenshots/07-opponents.jpg" width="200"><br><sub><b>对手数据</b> · 按对手综点排序</sub></td>
<td align="center"><img src="docs/screenshots/08-achievement.jpg" width="200"><br><sub><b>成就排行</b> · 已获得成就数</sub></td>
<td align="center"><img src="docs/screenshots/09-card-album.jpg" width="200"><br><sub><b>卡牌收集</b> · 四位密码解锁</sub></td>
<td align="center"><img src="docs/screenshots/10-mini-game.jpg" width="200"><br><sub><b>抽牌小游戏</b> · 牌库收集 22/37</sub></td>
</tr>
<tr>
<td align="center"><img src="docs/screenshots/14-fortune.jpg" width="200"><br><sub><b>签运图鉴</b> · 分级收集进度</sub><br><sub><i>图为完整版，含社群特色签与名言</i></sub></td>
<td align="center"><img src="docs/screenshots/15-table-fee.jpg" width="200"><br><sub><b>台费计算</b> · 选时段选房间按半庄分摊</sub></td>
<td align="center"><img src="docs/screenshots/11-reservation.jpg" width="200"><br><sub><b>深色主题</b> · 我的预约模块</sub></td>
<td align="center"><sub>&nbsp;</sub></td>
</tr>
</table>

---

## 功能

### 核心 · 对局与结算

<table>
<thead>
<tr>
<th width="150" align="left">能力</th>
<th align="left">说明</th>
</tr>
</thead>
<tbody>
<tr><td nowrap>建房 / 加入</td><td>房间码加入，四人选座，房主可解散</td></tr>
<tr><td nowrap>半庄录分</td><td>逐局录入点数变化、和牌方式（自摸/荣和）、放铳者、役满标记</td></tr>
<tr><td nowrap>自动结算</td><td>按顺位与得点算分，校验总分守恒</td></tr>
<tr><td nowrap>历史记录</td><td>半庄流水、按玩家与时间段筛选、单局明细下钻</td></tr>
<tr><td nowrap>战绩统计</td><td>对局数、平均顺位、平均与最高打点、顺位分布、役满/三倍满/倍满统计；对手平顺与对手综点；近 20 局顺位；两两对位（head-to-head）</td></tr>
<tr><td nowrap>综点排行</td><td>累计得点实时聚合（无存量字段，改规则自动生效）</td></tr>
<tr><td nowrap>打点榜 / 役满榜</td><td>单局最高得点、役满次数独立成榜</td></tr>
<tr><td nowrap>实况大厅</td><td>进行中的房间列表，看谁在打</td></tr>
</tbody>
</table>

### 可选 · 按需装配

<table>
<thead>
<tr>
<th width="140" align="left">模块</th>
<th align="left">内容</th>
</tr>
</thead>
<tbody>
<tr><td nowrap>成就系统</td><td>52 个成就的判定与授予、佩戴展示（上限 10）、成就榜</td></tr>
<tr><td nowrap>签运图鉴</td><td>135 支签（吉凶加权，吉 38% / 平 24% / 凶 38%）、图鉴收集进度</td></tr>
<tr><td nowrap>抽牌小游戏</td><td>37 种牌抽选、手牌提交与审核、卡册、图库</td></tr>
<tr><td nowrap>台费计算</td><td>按人数/时长/费率算台费，按名次分摊（<strong>默认关闭</strong>，说明见文首）</td></tr>
<tr><td nowrap>约桌</td><td>发起约桌、多人加入、查看参与情况</td></tr>
<tr><td nowrap>版本公告</td><td>首页公告弹窗、未读红点、后台发布</td></tr>
<tr><td nowrap>头像框</td><td>头像框配置与佩戴</td></tr>
<tr><td nowrap>只读 Open API</td><td>对外 HTTP 只读接口，供群机器人 / 外部看板取综点数据</td></tr>
</tbody>
</table>

### 拓展玩法

小程序只管记账。记完账还能挖出什么，这里给一个示范。

<img src="docs/screenshots/16-hanchan-time.jpg" width="820" alt="每人平均半庄用时统计">

<sub><b>每人平均半庄用时</b> · 639 局有效半庄 / 41 位玩家 / 按平均用时升序节选前 12 位 · 玩家名已打码</sub>

**这不是小程序自带的功能**，是拿 `hanchan_records` 里的数据自己算的一份报告。仓库不提供这个页面，提供的是它需要的数据。

它回答一个记账软件不会回答的问题：**这一桌、这批人，一局到底要多久。**

直接平均会得出误导性结论，所以做了四道修正：

| 修正 | 原因 |
|---|---|
| 剔除飞人局 | 有人被击飞，半庄提前结束，用时天然偏短。324 局飞人局平均 **41:00**，比正常局短 10 分钟 |
| 剔除每桌首局 | 开台到首局登记之间包含等人时间 |
| 剔除异常间隔 | 间隔 < 5 分钟是重复登记（6 局），> 120 分钟是散场重开（2 局） |
| 剔除单局房间 | 只有 1 个半庄的房间没有可比性（5 间） |

修正后样本从 963 局降到 639 局，全局平均从 47:28 抬到 **50:45**。差的这 3 分钟，足够改变「这桌打得快不快」的判断。

**还能再准一点。** 半庄用时是**整桌共享**的（上一局登记完成 → 本局登记完成），所以个人的「快慢」里混着同桌三人的节奏。要拆干净有两条路：

- **只在同桌不变的对局之间比较**——同一个玩家、同桌另外三人也相同，用时差异才归因于他自己
- **同桌固定效应**——把「这一桌当天的整体节奏」当作基线减掉，剩下的残差才是个人的快慢

同一批数据、不同的修正，结论可以完全不同。这类「记账之外」的分析就是拓展玩法的空间所在。

同源数据还能做：深夜局是不是更慢、役满局要拖多久、把台费 / 时长 / 顺位放在一张图上看。字段都在 `hanchan_records` 的 `confirmedAt` 与 `inputs[]` 里，见[技术架构](#技术架构)的数据模型。

### 开源版与原版的两处差异

原版有些只属于那个牌圈的内容，没有随仓库公开：

| 内容 | 原版 | 开源版 |
|---|---|---|
| 特殊签 | 3 支隐藏款（社区内部梗） | 0，只保留 135 支常规签 |
| 名人名言 | 12 条（群友原话） | 0，抽签只走「签」分支 |
| 图鉴分母 | 150 | 135 |

代码里留了守卫，不影响运行：名言池为空时 `drawRandomQuote()` 返回 `null`，抽签自动回退到签；隐藏款为空时图鉴那一块整块不渲染。

> 上面「界面」里的截图取自**原版**，所以签运图鉴页显示 `26 / 150` 和「名言名场景 5/12」。开源版装好后这两个数字会变成 `135` 和 0，其余页面一致。

想加自己的内容：改 `fortuneData.js` 的 `FORTUNES` 数组加签，改 `quoteData.js` 的 `QUOTES` 数组加名言（记得两个云函数目录各有一份副本，要同步改）。

---

## 按需装配：不用的功能不会装进来

大多数小程序模板是「全都要」，这个不是。仓库带着 9 个模块的代码，**只有你选中的会被装配进项目**。

三种选法，产出完全等价：

**① 打开页面勾选**

```bash
open wizard.html
```

勾功能 → 填云环境 → 下载 `modules.answers.json` → 放回项目根目录。

**② 命令行**

```bash
node scripts/assemble.js --modules core,achievement
```

依赖自动补齐：写 `fortune` 会自动带上 `achievement` 和 `core`。

**③ 交给 AI**

把仓库丢给任意 AI 编码工具（Cursor / Claude Code / Claude / WorkBuddy），说一句「帮我部署这个项目」。它读根目录的 `AGENTS.md`，按契约先做功能问答再装配。

装配做了什么：

- `app.json` 重写，只含选中模块的页面（25 页 → 可能只有 14 页）
- 没选的模块移进 `.disabled/`，**不删除**，`--restore` 可一键回滚
- 生成 `DEPLOY.md`：该建哪些集合、该部署哪些云函数、该跑哪些初始化

9 个模块各自「开了有什么、不开会怎样」，见 [`docs/MODULES.md`](docs/MODULES.md)。

---

## 快速开始

```bash
# 1. 自检
git clone https://github.com/julypjyt-creator/rc-mahjong-settlement.git
cd rc-mahjong-settlement
node scripts/check-env.js --probe

# 2. 选功能（或跳过，默认 core + achievement）
node scripts/assemble.js --modules core,achievement

# 3. 填环境
#    编辑 config/env.js：envId / appid / adminOpenids
node scripts/check-env.js

# 4. 建集合 + 部署云函数（需要腾讯云 API 密钥，写在 .env）
npm i @cloudbase/node-sdk
node scripts/init-collections.js
node scripts/deploy-functions.js     # 顺带把超时写进云端，写完回读校验

# 5. 体检配置：超时够不够、管理员变量配没配
cp .env.example .env                 # 填密钥 + ADMIN_OPENIDS
npm run audit:config

# 6. 跑初始化（云开发控制台 → initAchievements → 测试，传 {}）
# 7. 微信开发者工具导入项目根目录，填自己的 AppID
```

完整步骤与每步的预期输出见 [`docs/QUICKSTART.md`](docs/QUICKSTART.md)。改代码、加功能看 [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md)。

> **两个必须配的**：云函数超时（默认 3 秒，`getRanking` 冷启动就要 10 秒）和 `ADMIN_OPENIDS` 环境变量（不配则管理功能静默失效）。
> 都在 [`docs/CONFIG.md`](docs/CONFIG.md)，配完用 `npm run audit:config` 一条命令核对。

需要：Node ≥ 16、微信开发者工具、已开通云开发的小程序账号。

装配完想反悔：`npm run restore` 一键还原全量。

仓库自带 CI（`.github/workflows/ci.yml`），每次提交都会离线跑一遍：结构探针 → 单元测试 → 零数据审计 → 装配冒烟（`core` → `+成就签运` → 还原）。绿勾意味着「别人 clone 下来也能装出这么多」，不是「作者的机器能跑」。

### 命令速查

| 命令 | 作用 |
|---|---|
| `npm run wizard` | 从 `modules.json` 重新生成答疑页 |
| `npm run assemble -- --modules core,achievement` | 按指定模块装配 |
| `npm run restore` | 还原全量，把 `.disabled/` 搬回来 |
| `npm run probe` | 查项目结构是否完整 |
| `npm run check` | 查环境配置（envId / appid / adminOpenids） |
| `npm run verify` | 验收装配结果是否自洽 |
| `npm run audit:data` | 扫真实 openid / 数据文件 / 密钥 / 备份目录 |
| `npm run collections` | 批量建空集合 |
| `npm run deploy` | 批量部署云函数，顺带写入超时与 `ADMIN_OPENIDS` 并回读校验 |
| `npm run audit:config` | 只读体检：云端超时值 vs 期望值、管理变量配没配 |
| `npm test` | 离线单元测试（成绩计算、台费、主题） |
| `npm run lint` | ESLint |

---

## 部署成本

全套功能跑在**一个**腾讯云开发（CloudBase）环境里，数据库、云函数、存储、流量共用一个资源点池。按一个牌圈的量级，**个人版就够**：

| 套餐 | 价格 | 资源点/月 | 说明 |
|---|---|---|---|
| 免费体验版 | ¥0 | 3,000 | 够把项目跑起来验证，撑不住日常 |
| **个人版** | **¥39.9 / 月**<br>连续包月活动价 **¥19.9 / 月** | 40,000 | ← 这个项目建议选这档 |
| 标准版 | ¥199 / 月 | 330,000 | 要接微信支付、多环境、数据回档才需要 |

40,000 点按官方口径约等于 **200 万次数据库调用**。这个项目每局半庄几十次读写，几十人的牌圈、上千局记录，配额用不满。

> 价格和活动会变。**这里只给量级判断：每月二十块这一档，一个牌圈够用。**实际以[云开发计费概述](https://cloud.tencent.com/document/product/876/127357)和购买页为准。

### 只想要一部分功能

两条路，效果等价：

**① 装配前就砍**

答疑页不勾，或者命令行指定：

```bash
node scripts/assemble.js --modules core,achievement
```

**② 装完再砍**

把仓库根目录的 `AGENTS.md` 丢给 AI 编码工具，直接说：

> 我不要成就系统和抽牌小游戏，帮我裁掉

它会改模块清单、重新装配、把不用的目录移到 `.disabled/`，并且跑验收。**随时可以回来**：

```bash
node scripts/assemble.js --restore
```

> 注意依赖方向：签运依赖成就、成就依赖核心。删上层的要连下层一起删，装配脚本会自动补齐依赖，但不会帮你判断「业务上还需不需要」。

---

## 技术架构

### 目录

```
.
├── AGENTS.md              # AI 编码工具开工契约
├── modules.json           # 模块清单（装配唯一真源）
├── wizard.html            # 功能答疑页
├── app.template.json      # app.json 模板，pages 由脚本填充
├── pages/                 # 25 个页面
├── components/            # avatar-frame / num-keyboard
├── cloud/functions/       # 70 个云函数（61 可装配 + 9 工具）
├── scripts/               # 装配 / 自检 / 部署 / 建集合
├── config/env.example.js  # 环境变量模板（真实值 gitignore）
└── docs/                  # QUICKSTART / MODULES / VERIFY
```

### 为什么是「无构建」

原生小程序 + 云开发，**没有 webpack、没有 tsc、没有 npm 打包**。
改完代码开发者工具直接编译，云函数右键上传即生效。代价是没有类型检查，收益是任何人 clone 下来 5 分钟能跑。

> 仓库里残留的 `*.ts` 是早期尝试，已停止维护，`.js` 才是真源。

### 数据模型（16 张集合）

| 集合 | 用途 |
|---|---|
| `users` | 用户资料、openid 主键 |
| `rooms` | 房间、座位、规则、状态 |
| `hanchan_records` | 半庄记录（含逐局 `inputs[]`） |
| `room_messages` | 房间内消息 |
| `user_daily_scores` | 每日得分（历史回填，已停更） |
| `achievement_defs` / `user_achievements` | 成就定义与获得记录 |
| `user_fortunes` | 签运收集 |
| `tile_draws` / `tile_draw_quota` / `tile_hand_submissions` / `tile_draw_audit_log` | 抽牌小游戏 |
| `avatar_frames` | 头像框定义 |
| `announcements` | 版本公告 |
| `api_keys` | 只读 API 密钥（只存 sha256） |
| `h2h_export` | 两两对位导出缓存 |

### 云函数分域

70 个函数按功能域拆开，每个函数单一职责，**互不调用**（唯一耦合点是数据库）：

- **对局**：`createRoom` `joinRoom` `selectSeat` `confirmHanchan` `submitHanchan` …
- **统计**：`getRanking` `getStats` `getPlayerScoreTrend` `getHeadToHeadStats` …
- **成就**：`checkAchievements` `grantAchievement` `initAchievements` …
- **签运/抽牌**：`drawFortune` `drawTile` `reviewHandSubmission` …
- **工具**：`calcTableFee` `openApi` …

### 综点口径

排行是**实时聚合**，不存冗余字段。改规则、清测试局之后榜单立刻正确，不需要跑迁移。
副作用是 `getRanking` 计算量大：**冷启动约 10 秒**，超过默认 3 秒超时会失败。部署后请把该函数超时调到 20 秒，做法见 [`docs/CONFIG.md`](docs/CONFIG.md)。

---

## 三套主题

同一套逻辑，三套视觉，首页右上角切换，偏好存本地：

| 主题 | 风格 |
|---|---|
| `classic` | 浅色、留白、克制 |
| `noir` | 深色、高对比 |
| `wabi` | 低饱和、米色、侘寂 |

全部用 CSS 变量实现（`--an-*` 等），没有多套样式表。加主题只需在 `utils/homeTheme.js` 里加一组变量。

---

## 数据与隐私

**这个仓库里没有任何人的数据。**

- 无数据库导出、无备份目录、无测试数据
- 所有集合都是空的，你的第一局就是第一批数据
- 唯一的初始写入是**功能定义**：52 条成就定义、内置头像框定义 —— 写在 `modules.json` 的 `seeds` 字段里，逐条列明
- 管理员 openid 不写死在代码里，从环境变量 `ADMIN_OPENIDS` 读

自查：

```bash
node scripts/check-env.js --data
```

扫描四类泄漏：真实 openid / 数据文件 / 云厂商密钥 / 备份目录。

**你部署后的数据只在你自己的云环境里。** 本项目没有遥测、没有上报、没有外部服务调用。

---

## 路线图

- [ ] 战绩页支持按规则模式（段位/无段位）分别统计
- [ ] 半庄录入支持撤销上一局
- [ ] 成就系统支持自定义成就（现在要改代码 + 重新跑 seed）
- [ ] 台费支持多种分摊策略（现在只有按名次）
- [ ] 补全单元测试（现有测试覆盖不到云函数）

---

## 常见问题

<details>
<summary><b>为什么不用 Taro / uni-app 跨端？</b></summary>

只打算上微信。跨端框架会引入构建链、增加调试层级，而这个项目的价值在数据逻辑不在多端分发。
</details>

<details>
<summary><b>为什么云函数这么多（70 个）？</b></summary>

一个函数一件事，好处是权限和超时可以分别配、日志好查、坏了不影响别人。
代价是首次部署要等一会儿（脚本批量传，约 3 分钟）。
</details>

<details>
<summary><b>能不能改成单体云函数？</b></summary>

能，但要重写调用约定。现在的设计是刻意的：`grantCard` 这种管理函数和 `getStats` 这种查询函数混在一起，权限就没法收窄了。
</details>

<details>
<summary><b>看不到管理页面 / 授予成就是灰的</b></summary>

管理员按 openid 白名单判定。第一次登录后去云开发控制台看 `login` 函数日志，把里面的 `OPENID` 填进 `config/env.js` 的 `adminOpenids`。
</details>

<details>
<summary><b>成就页是空的</b></summary>

没跑初始化。云开发控制台 → 云函数 → `initAchievements` → 测试，传 `{}`。
</details>

<details>
<summary><b>白屏 / 页面不存在</b></summary>

`app.json` 与目录不一致。跑 `node scripts/assemble.js` 重新装配，再 `node scripts/check-env.js --verify`。
</details>

---

## 贡献

欢迎 issue。PR 之前请先跑：

```bash
npm test                             # 单元测试
npm run lint                         # 代码风格（不新增 error 即可，存量告警不管）
npm run verify                       # 装配自洽
npm run audit:data                   # 不含真实数据/凭据
npm run preflight                    # 上面几项的总闸门
```

**不要提交** `config/env.js`、`.env`、`_backup/`、`_trash/`，也不要为了调试往仓库里塞真实 openid。
写新功能前建议先读 [`AGENTS.md`](AGENTS.md) —— 那是这个项目对人（和 AI）的约定。

---

## 许可

MIT。随便用、随便改、随便商用。

如果这个项目帮到了你，点个 star 就够了。

---

<div align="center"><sub>用纸笔记账的那些半庄，值得一个更好的去处。</sub></div>
