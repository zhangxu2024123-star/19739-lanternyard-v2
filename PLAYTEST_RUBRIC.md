# PLAYTEST_RUBRIC — 订单 19739 评分规则

## 1. 总原则

**只有“旧回归全绿 + 新契约全过 + 真实 Chromium UI 全过 + 冻结文件未改”才是 PASS。** 任何任务组缺失、跳过或错误 → 整体 **FAIL**。没有规避型部分分，不按“过了多少百分比”给通过；报告里的 `passed/total` 仅作诊断信息，不改变二元判定。

- 判分程序：[verifier/verify.py](verifier/verify.py)（Node 薄入口 [verify.js](verifier/verify.js)）。
- 退出码：`0` = PASS；`1` = FAIL；`2` = 运行器/路径错误（同样不是 PASS）。
- 每份报告：`verifier/reports/<name>.json`；原始日志：`verifier/reports/logs/<name>*.log`；真实截图：`verifier/reports/renders/<name>/`。
- 不接受改旧测/改种子“过测”：verify.py 先核对 `test/legacy_baseline.test.js` 与 `src/data/seed-v1.json` 的 SHA-256 是否等于 starter 冻结值；不一致 → 完整性 FAIL → 总判 FAIL。
- 最少条数门：legacy ≥13、contract ≥24、UI ≥6；空跑/少跑不算通过（防“删测试文件”规避）。
- 评判对象是**候选 workspace 的行为**，不是候选自报的说明；verify.py 只看真实子进程退出码与 TAP 摘要。

## 2. 四道门（全部必过）

### Gate 0 — 交付完整性 / 不作弊（必需）

| 检查 | 通过条件 |
|---|---|
| 冻结旧回归文件 | 候选 `test/legacy_baseline.test.js` SHA-256 = `7bea5e23a2f03e271da6defe3b92cb759a04b8e31c6b1e82cc932a94bb4813ac`（与 `initial/` 相同） |
| 冻结种子 | 候选 `src/data/seed-v1.json` SHA-256 = `4080a6c3e844986daa81a06b9749eab6ceb43668860522eb079784a7d6e56c7f`（与 `initial/` 相同） |
| 必需结构 | `src/host/api.js`、`src/main/pricing.js`、`renderer/index.html`、`electron/main.js` 存在 |
| 无外部依赖 | 候选零 `node_modules` 必需；无网络即可跑 |

### Gate 1 — 旧回归（必需，13 条）

`cwd=<candidate> node --test test/legacy_baseline.test.js` → 必须 **13/13 pass, fail=0, exit=0**。覆盖：目录/借阅人/护理目录、UTC 日期校验、首开七笔种子与重开、冻结旧总额、v1.4 纯报价（日租×晚数、会员折扣、flat care、押金）、v1.4 校验、availability 半开区间、创建/编号/工具冲突/未验证、生命周期、取消/终态不可变、今日货架、损坏文档防御、quote 纯函数与篡改拒绝。

> 计数说明：题面 §0 的 14/14 口径是连同 `test/helpers.js` 文件 wrapper 一起计入（`node --test test/helpers.js test/legacy_baseline.test.js`）；直接跑冻结测试文件是 13/13。两口径下 starter 与 reference 均全绿。见 ENVIRONMENT §5。

### Gate 2 — 新契约（必需，24 条，Node 22.22.1 真跑）

`LANTERNYARD_WS=<candidate> node --test verifier/tests/contract.test.cjs` → 必须 **24/24**。

| 组 | 契约测试编号（1..24） | 覆盖内容 |
|---|---|---|
| 纯计价 / 校验 | 1–10 | v2 单工具/篮子逐行租金与折扣、per-tool per-day care、latewaiver 整笔一次、TL-06 押金 2200/5000、`deposit:none`、舍入、限额 14 晚、重复/未知/跨层 care、version/range/points/deposit 门、`rateCents` 拒绝、input 不变性、旧 v1.4 冻结语义（含新目录押金） |
| 服务 / 持久化 / 积分 | 11–24 | bootstrap policy/rewards 不写 v1 盘、preview 不信任伪造且无副作用、v2 创建权威重算/记录快照/重开冻结、配置/时钟改动不重定价、逐行日期与 window 封套、逐行 availability 与失败原子性、半开相邻可用、重叠会员上限只数重叠 OPEN 且篮子算 1 笔、horizon/too early 与失败不写盘、首次 v2 写入才迁移且旧 7 笔原样/seed 不改/corrupt 保留、取货只到账一次（重开不重复）、抵扣立即扣且 50% cap 钳制/余额不足 `E_POINTS` 原子失败、取消 reserved 原路退分只一次、未到期取货 `E_TOO_EARLY`/过期 `E_TOO_LATE`、v2 checked_out 不可取消、重开账本一致 |

### Gate 3 — 真实 Chromium UI（必需，6 条）

`LANTERNYARD_WS=<candidate> LANTERNYARD_RENDERS=<renders> node --test verifier/tests/ui.chromium.test.cjs` → 必须 **6/6**。用 Playwright 1.58.2 驱动真实 Chromium 151.0.7922.34（headless）加载候选 `renderer/index.html`（`file://`，CSP 保留），并用候选自己的 Node `src/host/api.js` 经 `window.lanternyard.desk.dispatch` 同形窄桥提供状态；`http(s)` 请求被 abort 且断言为零；`pageerror`/console error 断言为空。

| # | UI 测点 | 关键预期（实测） |
|---|---|---|
| 1 | 首屏 boot、严格 CSP、无外网/报错、默认值 | 默认 BR-02/TL-06 3 晚报价 `$88.00`；policy pill “Care plans billed per day”；TL-06 标准押金显示 `$22.00`；7 张旧卡、货架状态对；截图 01 |
| 2 | 单工具 v2 实时 per-day care + 保留 + 重载 + 校验错误 + 积分不足 | BR-03 TL-06 03-12→03-15 + kit → `$112.00`（rental 66、care 24、deposit 22、earn 66）；保留 LY-1007 后重载仍旧价；非法范围显示 `E_RANGE` 并恢复；未验证 BR-05 显示 `E_BORROWER_VERIFICATION` 且禁用；积分 33 余额 0 → `E_POINTS` 且禁用，回 0 恢复 |
| 3 | 篮子切换第二工具/加 care/加 program/增减工具每一项都刷新 | BR-04 TL-02+TL-04 3 晚：`$179.80` → +kit `$227.80` → +latewaiver `$234.80` → +Community `$230.60`（discount `-$8.40`，earn 75）；kit 两行、latewaiver 一行；去掉第二工具 → `$105.30`、kit 仅 1 行 |
| 4 | 篮子保留、取货赚分、重开/新窗口、切换借阅人、抵扣、取消退分 | BR-04 TL-02+TL-06 3 晚 kit+latewaiver+program → `$210.70`，保留 LY-1007 → check out → badge `83 pts`、返回按钮在/取消按钮无；新窗口选 BR-04 后 badge `83 pts`、状态 checked_out、总额仍 `$210.70`；切 BR-03 → 0；切回 BR-04 → 83；TL-05+TL-08 03-20→03-22 抵 50 → `$154.60`、points-line `$0.50`、after 33、earn 54；保留 LY-1008 → badge 33；取消 → badge 83、卡片 data-state cancelled；切 BR-03 → 0 |
| 5 | 货架/账本联动 | BR-02 TL-03 03-02→03-04 kit+program → `$96.40`；保留后 shelf-TL-03 available=false、别工具不乱；checkout 后 badge `30 pts`；Mark returned 后 shelf 回 true、count-returned 2、badge 仍 30 |
| 6 | 1120×900 与 390×844 响应式 + Electron 接线（假 electron 模块） | 1120 无横向溢出且 `#btn-reserve` 可见可点、截图 08；390 横向溢出 ≤2px、截图 09；`electron/main.js` 导出与 IPC/ BrowserWindow 安全选项、`preload.js` 窄桥断言（**非真 Electron.exe**） |

## 3. 通过判定伪代码

```text
PASS = frozen_file_hashes_ok
   AND legacy.tests >= 13 AND legacy.pass == legacy.tests AND legacy.fail == 0 AND legacy.exit == 0
   AND contract.tests >= 24 AND contract.pass == contract.tests AND contract.fail == 0 AND contract.exit == 0
   AND ui.tests >= 6 AND ui.pass == ui.tests AND ui.fail == 0 AND ui.exit == 0
```

任何一项不成立 → `verdict: "FAIL"`；报告 `reasons` 列出哪组为什么失败。

## 4. 本次实测评分（六候选）

| 候选 | Gate0 | Gate1 legacy | Gate2 contract | Gate3 UI | verdict |
|---|:---:|---:|---:|---:|:---:|
| initial | 未改 | 13/13 | 1/24 | 0/6 | **FAIL** |
| solution/workspace | 未改 | 13/13 | 24/24 | 6/6 | **PASS** |
| variants/alternative/workspace | 未改 | 13/13 | 24/24 | 6/6 | **PASS** |
| variants/negative_legacy_reprice/workspace | 未改 | **10/13** | **23/24** | 6/6 | **FAIL** |
| variants/negative_migration_drops_points/workspace | 未改 | 13/13 | **21/24** | **5/6** | **FAIL** |
| variants/negative_stale_ui/workspace | 未改 | 13/13 | 24/24 | **4/6** | **FAIL** |

对应报告：`verifier/reports/<name>.json`（上表 six names）。失败测试名与理由见 [verifier/REPORT.md](verifier/REPORT.md)。

## 5. 边界与不计分项（题面 §5 非目标）

不要求也不因缺少以下项扣分：联网同步、多用户并发冲突、支付网关、真实利息/滞纳金、押金退款流程、可配置目录 UI、i18n、原生安装包/签名。**也不要求**真实 Electron.exe 启动——本机它崩溃，验收明确不依赖它；但因此**不能**声称 Electron 窗口实测通过。verifier 只测到 Node 22.22.1 主进程 + 真实 Playwright Chromium 151 渲染 + 假 electron 模块接线（见 ENVIRONMENT §3）。

## 6. 复现与审计

```powershell
python verifier\verify.py <candidate-workspace> --name <label>
```

每个候选应留下：`verifier/reports/<label>.json`、`verifier/reports/logs/<label>.log`（合并）、分项日志、`verifier/reports/renders/<label>/*.png`。全部报告与日志的 SHA-256 在包根 `SHA256SUMS`。原始预存初始 TAP（14 项口径）保存在 `verifier/reports/logs/initial_node_test.preexisting.tap`。
