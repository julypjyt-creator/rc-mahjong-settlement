# VERIFY · 逐步检验清单

> 按顺序做，**上一阶段全绿才进下一阶段**。每一阶段都给了可执行命令和判定标准。
> 目的：让你在碰真实数据之前，把所有可能翻车的地方先踩一遍。

---

## 阶段 0 · 脱敏检验（不写任何代码，纯扫描）

**目的**：确认仓库里没有会把你自己或用户卖出去的东西。这是唯一一件「晚做就留疤」的事——一旦 push，历史里永远有。

```bash
node scripts/check-env.js --data
```

判定：

| 检查项 | 合格标准 |
|---|---|
| 真实 openid | `干净` |
| 数据文件 | `干净` |
| 云厂商密钥 | `干净` |
| 备份目录 | `干净`（`_backup/` `_trash/` 整个删掉，不是加 gitignore） |

**已知现状（2026-11-25 扫描结果）**：24 个云函数文件含你的真实 openid，另有 `_backup/` `_trash/` 两个目录。这一阶段必须清零。

处理顺序：

1. 24 处 `ADMIN_OPENIDS` 改成 `process.env.ADMIN_OPENIDS`
2. `app.js` / `app.ts` 里的 `env: 'cloud1-...'` 改成读 `config/env.js`
3. `_backup/` `_trash/` `dist/` `node_modules/` 从工作目录删除（不是只加 gitignore）
4. `project.private.config.json` 加进 `.gitignore`
5. 重跑 `--data`，直到四项全 `✅`

**这一阶段不要碰业务逻辑。** 只换取值来源。

---

## 阶段 1 · 机制检验（在临时目录，不碰真实项目）

**目的**：验证装配脚本本身靠不靠谱。用空的假目录跑，失败了也不会有任何损失。

```bash
# 造一个假项目：25 个空页面目录 + 70 个空云函数目录
FIX=/tmp/rc-fixture && rm -rf $FIX && mkdir -p $FIX/{scripts,pages,cloud/functions}
cp modules.json app.template.json wizard.html $FIX/
cp scripts/*.js scripts/*.html $FIX/scripts/
for p in $(ls pages); do mkdir -p $FIX/pages/$p; touch $FIX/pages/$p/index.{js,wxml}; done
for f in $(ls cloud/functions); do mkdir -p $FIX/cloud/functions/$f; touch $FIX/cloud/functions/$f/index.js; done
```

逐条跑，看是否与预期一致：

| # | 命令 | 预期 |
|---|---|---|
| 1 | `cd $FIX && node scripts/check-env.js --probe` | 结构全绿 |
| 2 | `node scripts/assemble.js --modules core` | 页面 10/25，云函数 27/70 |
| 3 | `node scripts/check-env.js --verify` | 全绿 |
| 4 | `node scripts/assemble.js --modules fortune` | 自动变成 `core, achievement, fortune` |
| 5 | `node scripts/assemble.js --restore` | 搬回 53 个目录 |
| 6 | `node scripts/check-env.js --verify` | 25/25 全量 |

**第 4 条是关键**：只写 `fortune` 一个模块，脚本必须自动补齐它的两个依赖。补不齐就是依赖图写错了。

已实测通过（2026-11-25）：1→6 全部符合预期。

---

## 阶段 2 · 最小装配检验（新建一个空云环境）

**目的**：验证「只装核心」这条最窄的路径能不能真的跑起来。这条路径能跑，说明地基是干净的。

**前置**：申请一个新的小程序测试号 + 新建一个空云开发环境。**不要用你现有的环境**，否则旧数据会混进来。

```bash
node scripts/assemble.js --modules core
node scripts/check-env.js           # 按提示填新的 envId / appid
node scripts/init-collections.js
node scripts/deploy-functions.js
```

判定：

- [ ] `init-collections.js` 建的集合里，没有一条数据（去云开发控制台逐个点开看，`0 条`）
- [ ] `deploy-functions.js` 全绿，云端函数数 = 27
- [ ] 开发者工具导入项目，编译无报错、首页能出来
- [ ] 建一个房 → 加入 → 录一局 → 结算，全程无报错
- [ ] 历史列表里只有你刚建的那一局

**这一步的数据隔离是硬要求**：新环境里第一局必须是你自己刚建的。如果历史里出现任何 2026-11-25 之前的数据、任何不认识的人名，说明数据被带过来了，立刻停下排查。

---

## 阶段 3 · 增量装配检验（加成就）

**目的**：验证「模块之间」的接缝，而不是单个模块能不能跑。

```bash
node scripts/assemble.js --modules core,achievement
node scripts/deploy-functions.js
```

然后去云开发控制台跑 `initAchievements`（传 `{}`）。

判定：

- [ ] `achievement_defs` 恰好 52 条，且都是定义数据（`name` / `desc` / `type`），没有 `_openid`
- [ ] `user_achievements` 是空的
- [ ] 成就库页面能打开、52 个成就能看到
- [ ] 再录一局 → 结算后触发成就判定，控制台无报错
- [ ] 你自己的账号在 `adminOpenids` 里时，管理页能进；不在时进不去

最后一条最容易漏。管理权限是收窄过的，**不要用前端 `user.isAdmin` 字段判断**。

---

## 阶段 4 · 全量回归（和你线上版本对照）

**目的**：确认开源版的功能和你现在跑的一样，不多不少。

```bash
node scripts/assemble.js --restore      # 或 --modules 全选
node scripts/check-env.js --verify
```

判定：

- [ ] 25/25 页面、70/70 云函数全部启用
- [ ] `app.json` 与你线上版本的 `project.config.json` 编译结果一致
- [ ] 逐页点过去：首页 / 历史 / 实况 / 战绩 / 个人 / 成就 / 签运 / 卡册 / 台费 / 约桌 / 公告
- [ ] 每个页面没有 `-501000`（函数未找到）
- [ ] 数据库里**仍然只有你新环境的数据**

---

## 阶段 5 · 发布前最后一遍

```bash
node scripts/check-env.js --data
```

必须四项全绿。然后再问三个问题：

- [ ] `git log` 里只有提交，没有 `.env` / `config/env.js` / `_backup/`
  （用 `git log --all --oneline -- config/env.js .env` 检查，有输出就说明推送过）
- [ ] README 里写的是「线下麻将计分工具」，没有撮合、没有资金往来表述
- [ ] 台费模块默认关闭（`modules.json` 里 `table-fee.default === false`）

`git log` 那条如果有输出，说明凭据已经进过历史——**不是删文件能解决的**，得重建仓库或改写历史，并且立刻轮换密钥。

---

## 一句话总结

| 阶段 | 检验对象 | 风险 |
|---|---|---|
| 0 | 有没有泄漏 | 不可逆，必须最先做 |
| 1 | 装配机制本身 | 零风险，临时目录 |
| 2 | 核心链路 | 低，空环境 |
| 3 | 模块接缝 | 低，空环境 |
| 4 | 功能完整性 | 中，对照线上 |
| 5 | 发布合规 | 不可逆，最后一道闸 |
