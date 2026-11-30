# AGENTS.md · 给 AI 编码工具的开工契约

> 你（AI 编码工具）正在看的是 **RC立直计分** —— 一个微信小程序 + 微信云开发（CloudBase）的线下麻将半庄计分工具。
> 本项目采用**模块化装配**：仓库里带着全部功能的代码，但只有被选中的模块会被装配进最终项目。
>
> **这份文件是本次任务的执行契约。请严格按顺序执行，不要跳步。**

---

## 铁律（违反任何一条都会导致装配失败或数据泄露）

1. **不要先读业务源码。** 不要一上来就 `cat pages/index/index.js` 或逐个读云函数。你需要的全部信息在 `modules.json` 和本文件里。业务代码 24k 行，读了也帮不上装配。
2. **不要手改 `app.json`。** 它由 `scripts/assemble.js` 从 `app.template.json` + 你选中的模块生成。手改会被下次装配覆盖。
3. **不要删除任何文件来「精简」项目。** 未选中的模块会被 `assemble.js` 移到 `.disabled/`，这是可回滚的。用 `rm` 是不可回滚的。
4. **不要提交 `config/env.js`。** 它含真实云环境 ID 与管理员 openid，已被 `.gitignore` 排除。
5. **不要部署 `modules.json` 的 `excluded.functions`。** 那 9 个是调试与修数工具（`markTestRooms` / `seedRoom` / `backfill*` 等），无权限守卫、可直接写库。`assemble.js` 会自动把它们隔离到 `.disabled/`，**不要手动把它们塞进云环境**。
6. **`*.ts` 不是真源。** `pages/**/*.ts` 已严重落后于同名 `.js`（例：`pages/index/index.ts` 265 行 vs `index.js` 440 行）。以 `.js` 为准，不要相信 `.ts`。
7. **绝不把任何人的数据带进项目。** 不导入数据库导出、不复制备份目录、不「顺手把线上数据迁过来做测试」。所有集合必须是空的，第一局数据由用户自己产生。唯一的初始写入是 `modules.json` 里 `seeds` 声明的**功能定义**（成就定义、头像框定义），不是用户数据。

---

## 第 0 步 · 判断你是不是在正确的项目里

执行：

```bash
node scripts/check-env.js --probe
```

- 输出 `✅ 项目结构完整` → 继续第 1 步
- 输出 `❌` → 大概率 clone 不完整或缺 `node_modules`，按提示处理后重来。**不要绕过这一步。**

---

## 第 1 步 · 生成功能答疑页（本任务的核心动作）

用户的原话是「下载下来先问我要哪些功能」。你必须**先做出这个问答页**，再动装配。

### 路径 A（推荐）：这个工具能打开浏览器 / 预览 HTML

```bash
open wizard.html        # macOS
# 或 start wizard.html  (Windows) / xdg-open wizard.html (Linux)
```

然后把这句话告诉用户：

> 我在项目里找到了功能问答页，已经打开。请在页面上勾选你要的功能，填好云环境 ID，然后点「生成配置」，把下载到的 `modules.answers.json` 放回项目根目录，回来告诉我一声。

等用户确认放好文件后，跳到第 2 步。

### 路径 B：这个工具只能对话，不能开浏览器

**不要自己凭空编问题**。逐条读 `modules.json` 里每个模块的 `question` 字段，按下述规则问用户：

- 一共 9 个问题（`core` 的 `question.locked === true`，只告知、不询问）
- **一次问完，不要一问一答**。用户不喜欢被拆成 9 轮。
- 每题给出：模块名、`summary`（一句话是什么）、`question.why`（关掉会怎样）、`question.recommend`（你的建议）
- 标了 `question.risk` 的必须显式提示风险（例如 `table-fee` 涉及费用分摊，微信审核敏感）

问完后，按用户回答写出 `modules.answers.json`：

```json
{
  "enabled": ["core", "achievement", "fortune"],
  "env": { "envId": "cloud1-xxxxxxxx", "appid": "wx0000000000000000", "adminOpenids": [] },
  "generatedAt": "2026-11-25T10:00:00.000Z",
  "source": "chat"
}
```

写文件用写入工具，不要用 `echo >`。

---

## 第 2 步 · 装配

```bash
node scripts/assemble.js --answers modules.answers.json
```

脚本会做这些事，你只需要读它的输出：

1. 递归补齐 `dependsOn`（例如选了 `fortune` 会自动带上 `achievement` 和 `core`）
2. 遇到不存在的模块 id / 循环依赖 → **报错退出**，你要把错误原文给用户，不要自己猜着修
3. 生成 `app.json`（只含选中模块的页面）
4. 未选中的模块目录 → 移到 `.disabled/pages/` 和 `.disabled/cloud/functions/`
5. 生成 `DEPLOY.md`（该部署哪些云函数、建哪些集合、跑哪些 seed）
6. 写 `.modules-state.json`（记录本次装配状态，用于回滚）

**预期输出示例**：

```
✅ 装配完成
   模块：core, achievement, fortune
   页面：15 / 25  已启用，10 已隔离到 .disabled/
   云函数：43 / 70 已启用，27 已隔离
   ⚠️ 有 3 个云函数未在 modules.json 中归类：xxx, yyy, zzz
   下一步：node scripts/check-env.js
```

如果出现 `⚠️ 未归类` 警告，把函数名报给用户，**不要自己往 modules.json 里加**。

### 已经装过了，要加 / 减功能

不用从头来。指定新的组合再跑一次装配即可：

```bash
node scripts/assemble.js --modules core,achievement,fortune
```

装配是**幂等**的：这次选中的会从 `.disabled/` 搬回来，没选中的移进去。跑完再走一遍第 3 步自检。

用户说「我还想要签运」或「成就也不要了」都属于这一步。**不要手改 `app.json`，不要用 `rm` 删目录** —— 那样没法回滚。

回到全量：

```bash
node scripts/assemble.js --restore
```

减功能前先看 `modules.json` 里的 `dependsOn`：签运依赖成就、成就依赖核心。脚本会自动补齐下层，但**不会替你判断业务上还需不需要**，遇到这种模糊情况问用户。

---

## 第 3 步 · 环境自检

```bash
node scripts/check-env.js
```

它会检查 `config/env.js` 是否已生成、`envId` 是否还是占位符、`adminOpenids` 是否为空。
按它输出的提示逐项处理。全部 `✅` 才能进第 4 步。

---

## 第 4 步 · 部署（需要用户配合，不要自己臆造凭据）

读 `DEPLOY.md`，按里面列的顺序：

1. **建集合**：`node scripts/init-collections.js`（需要 `.env` 里的腾讯云凭据，见下）
2. **部署云函数**：`node scripts/deploy-functions.js`（同上）
3. **跑 seed**：例如 `initAchievements`（不跑成就页是空的）
4. **核对配置**（最容易漏，而且漏了不报错）：`node scripts/check-cloud-config.js`

第 4 条不是可选项。它只读云端配置，检查两件事：超时够不够、`ADMIN_OPENIDS` 有没有真的写进去。

```
1 · 超时
!   2 个函数低于期望值：
     getRanking                     云端   3s  <  期望  20s
2 · 管理员环境变量
  云端已配置：0 个 ｜ 缺失：17 个
```

有 `!` 就把清单原样贴给用户，**不要自己改云端配置**（改生产环境要么用户明确要求，要么让他在控制台点）。修法与建议值见 `docs/CONFIG.md`。

部署脚本需要腾讯云 API 密钥，写在 `.env`（已被 `.gitignore` 排除）：

```
TENCENT_SECRET_ID=...
TENCENT_SECRET_KEY=...
TCB_ENV_ID=...
ADMIN_OPENIDS=oXXXX,oYYYY
```

部署脚本会做三件事：传代码、**按 `config.json` 的 `timeout` 写云端超时**、**给读 `ADMIN_OPENIDS` 的函数注入环境变量**。写完会回读校验，所以看到 `! · 超时未生效` 就是真没写进去，别忽略。

**如果用户没有这些凭据，就明确告诉他「卡在哪一步、需要去哪拿」，不要把流程假装跑通。**
凭据获取路径：腾讯云控制台 → 访问管理 → API 密钥管理。云开发环境 ID 在小程序开发者工具的「云开发」面板。

最后提醒用户用**微信开发者工具**打开项目根目录（那里有 `project.config.json`），填入自己的 AppID。

---

## 第 5 步 · 验收（做完才叫完成）

逐条跑，把结果贴给用户：

```bash
node scripts/check-env.js --verify   # 装配自洽
node scripts/check-env.js --data     # 零数据 / 零凭据
```

`--verify` 必须全部为 `✅`：

- `app.json` 的 `pages` 数组里没有 `.disabled/*` 的页面
- `app.json` 的每个页面，对应目录真实存在且不空
- 未选中模块的云函数目录确实已从 `cloud/functions/` 移走
- `config/env.js` 里的 `envId` 不是占位符
- `.gitignore` 覆盖了 `config/env.js`、`.env`、`.disabled/`、`node_modules/`、`_backup/`、`_trash/`

`--data` 必须全部为 `✅`（真实 openid / 数据文件 / 云厂商密钥 / 备份目录 四项）。有 ❌ 时：

- 报给用户，**不要自己决定删还是不删**
- 特别是「云厂商密钥」这一项，一旦命中就停手，告诉用户需要到腾讯云控制台轮换密钥

完整的阶段性验收标准在 `docs/VERIFY.md`，用户如果要按阶段推进，以那份为准。

---

## 模块速查（完整定义见 `modules.json`）

| ID | 名称 | 默认 | 依赖 | 一句话 |
|---|---|---|---|---|
| `core` | 对局核心 | 必选 | — | 建房 / 录分 / 结算 / 历史 / 战绩 / 排名 |
| `achievement` | 成就系统 | 是 | core | 52 个成就判定、佩戴、排行 |
| `fortune` | 签运 + 图鉴 | 否 | core, achievement | 抽签、图鉴进度 |
| `tile-draw` | 抽牌小游戏 | 否 | core, achievement | 抽牌、卡册、手牌审核 |
| `table-fee` | 台费计算 | 否 | core | 按人/时长算台费并按名次分摊 |
| `reservation` | 约桌 | 否 | core | 发起约桌 |
| `announcement` | 版本公告 | 否 | core | 首页公告弹窗 + 后台发布 |
| `avatar-frame` | 头像框 | 否 | core | 头像框配置与佩戴 |
| `openapi` | 只读 Open API | 否 | core | 对外 HTTP 只读接口 |

---

## 出问题时的处置顺序

1. 先跑 `node scripts/check-env.js` —— 八成的「跑不起来」是环境没填
2. 看 `.modules-state.json` —— 上次装配选了什么
3. 想全部恢复原状：`node scripts/assemble.js --restore`（把所有 `.disabled/` 搬回来，`app.json` 还原成全量）
4. 仍然不行，把完整报错原文交给用户，**不要静默降级、不要假装成功**
