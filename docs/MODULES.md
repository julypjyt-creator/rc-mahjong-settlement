# MODULES · 模块说明

> 机器可读的真源是 `modules.json`；这份文档是给人看的。两者不一致时以 `modules.json` 为准。

一共 9 个可装配模块 + 1 组**永不发布**的调试工具。

---

## 选择方式

| 方式 | 命令 |
|---|---|
| 打开页面勾选 | `open wizard.html` |
| 命令行 | `node scripts/assemble.js --modules core,achievement` |
| 交给 AI | 把项目交给 AI 编码工具，说「帮我部署这个项目」 |
| 恢复全量 | `node scripts/assemble.js --restore` |

依赖会自动补齐：写 `fortune` 会自动带上 `achievement` 和 `core`。

---

## 模块表

| ID | 名称 | 默认 | 依赖 | 页面 | 云函数 |
|---|---|---|---|---|---|
| `core` | 对局核心 | **必选** | — | 10 | 27 |
| `achievement` | 成就系统 | 开 | core | 4 | 13 |
| `fortune` | 签运 + 图鉴 | 关 | core, achievement | 1 | 3 |
| `tile-draw` | 抽牌小游戏 | 关 | core, achievement | 4 | 12 |
| `table-fee` | 台费计算 | 关 | core | 1 | 1 |
| `reservation` | 约桌 | 关 | core | 3 | 1 |
| `announcement` | 版本公告 | 关 | core | 1 | 1 |
| `avatar-frame` | 头像框 | 关 | core | 1 | 2 |
| `openapi` | 只读 Open API | 关 | core | 0 | 1 |

---

## 逐个说「不开会怎样」

### `core` · 对局核心 — 必选
建房、加入、选座、半庄录分、结算、历史、战绩、排名、大厅、个人中心。

**不开**：没有这个程序。它是地基。

---

### `achievement` · 成就系统
52 个成就的判定与授予、佩戴展示（上限 10 个）、成就榜、役满标记聚合。

**不开**：结算不再判定成就，成就页不下发，个人页不显示佩戴入口。对局与结算完全不受影响。
**要跑 seed**：`initAchievements`（不跑成就页是空白）。

---

### `fortune` · 签运 + 图鉴
每局抽签（吉凶加权，开源版 135 支常规签）、图鉴收集进度。

> 原版还有 3 支隐藏款（社区内部梗）和 12 条名言，**未随仓库公开**。
> 剥离后 `drawRandomQuote()` 返回 null，抽签自动回退到签；图鉴的隐藏款与名言两块不渲染。
> 想加自己的内容：改 `fortuneData.js` 的 `FORTUNES` 与 `quoteData.js` 的 `QUOTES`，注意两个云函数目录各有一份副本。

**不开**：首页不出现签运入口，结算不抽签。
**依赖成就**：隐藏款签绑定成就，所以必须连带 `achievement`。

**改之前注意**：
- `quoteData.js` 有**两份副本**（`drawFortune` 和 `getFortuneCollection`），改一份必须同步另一份
- 图鉴的 key 是签文**正文 text**，改写签文会让用户历史收集失配

---

### `tile-draw` · 抽牌小游戏
37 种牌抽选、手牌提交与审核、卡册、图库、牌局额度发放。

**不开**：没有抽牌入口，不影响对局。

**注意**：
- 牌局额度靠 `auditDailyScoreDraws` 定时派发，但该函数**从未实际派发过**，官方建议改手动 `grantTileDraws`
- 和牌审核只有 `approved` 才扣牌

---

### `table-fee` · 台费计算
按人数/时长/费率算台费，按名次分摊，导出分摊表。

**不开**：历史页和房间页不出现「台费计算」按钮。

**默认关闭的原因**：涉及线下费用分摊，微信审核对「麻将 + 资金」类功能敏感。自行评估后再开。

**注意**：`MAX_ROOMS=30`，必须分页取全；`time` 模式用 `max(confirmedAt) − rooms.createdAt` 算时长，而 `rooms.createdAt` **不是真实开台时间**。

---

### `reservation` · 约桌
发起约桌、多人加入、查看参与情况。

**不开**：首页不出现约桌入口。

> 约桌**不生成海报**。约桌详情页里的「生成海报分享」按钮已在源码中注释停用（2026-11），`pages/reservationPoster` 页面与 `qrcode` 云函数逻辑作为遗留代码保留但不可达——海报链路依赖 `wxacode.getUnlimited`（要求小程序已认证、页面已发布），实测未跑通。想要就自己接。

---

### `announcement` · 版本公告
首页公告入口、未读红点、后台发布与历史。

**不开**：首页没有公告格子和红点。
**注意**：实时性靠 `onShow` 探测 + 60 秒轮询，不是 websocket；集合默认权限是「仅创建者可读」，客户端 `watch()` 用不了。

---

### `avatar-frame` · 头像框
头像框配置、佩戴、个人页展示。

**不开**：个人页不显示头像框入口。
**要跑 seed**：`seedAvatarFrames`。

---

### `openapi` · 只读 Open API
对外 HTTP 只读接口，供群机器人或外部看板取综点数据。

**不开**：没有对外接口。
**开了必须先改 `PID_SALT`**，且上线后不可再改——会打断已在用的外部数据。
**上线前提**：函数超时改 20 秒 + HTTP 访问服务勾「集成响应」，否则 3 秒冷启动必超时。
**只输出** `pid = sha1(盐+userId)[:10]`，绝不输出 openid。

---

## 不发布的：调试与修数工具（25 个）

`debug*` ×9、`fix*` ×5、`markTestRooms`、`clearTestFlag`、`seedRoom`、`backfill*` ×3、`calcHiddenElo`、`updateChangelog`、`getScatterData`、`mediaSecurityCheck`、`searchUsersByNickname`。

**为什么单独拿出来**：这些函数无权限守卫、可以直接写库。公开等于把数据库钥匙送人。
它们在 `modules.json` 的 `excluded` 字段里，装配时永远被排除，也不该出现在发布包里。

需要的话自己从私有分支取。
