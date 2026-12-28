# verifier/REPORT — 订单 19739 判分设计与实测记录

## 1. 判分入口与结构

- **主入口**：`python verifier/verify.py <candidate-workspace> [--json <path>] [--log-dir <dir>] [--name <name>] [--renders-dir <dir>] [--skip-probe]`（实现见 [verify.py](verify.py)）。
- **Node 薄入口**：`node verifier/verify.js <...>`（见 [verify.js](verify.js)，只 `spawnSync` Python，转发退出码；已实测）。
- **运行时**：Python 3.7.7 标准库；Node v22.22.1；Playwright-core 1.58.2；真实 Chromium 151.0.7922.34（headless）。详细环境见 [../ENVIRONMENT.md](../ENVIRONMENT.md)。
- **输出**（相对包根）：`verifier/reports/<name>.json`、`verifier/reports/logs/<name>.log`（合并）+ `<name>.legacy.log` / `<name>.contract.log` / `<name>.ui.log` / `<name>.chromium-probe.log`、`verifier/reports/renders/<name>/*.png`。
- **退出码**：0 PASS，1 FAIL，2 运行器/路径错误。PASS 需同时满足：完整性门 + legacy ≥13 且全过 + contract ≥24 且全过 + UI ≥6 且全过。

### 1.1 四个阶段（全是真实子进程）

| 组 | 实际命令 | 条数 | 说明 |
|---|---|---:|---|
| integrity | 计算候选两个冻结文件的 SHA-256 比对 | 2 files | `test/legacy_baseline.test.js` 与 `src/data/seed-v1.json` 必须与 starter 字节一致 |
| legacy | `cwd=<candidate> node --test test/legacy_baseline.test.js` | 13 | 候选自己的冻结旧回归，全绿是门槛之一 |
| contract | `LANTERNYARD_WS=<candidate> node --test verifier/tests/contract.test.cjs` | 24 | 黑盒契约：只 require 候选 `src/host/api.js` 与 `pricing.js` 的 `quote`；真 Node 22 |
| ui | `LANTERNYARD_WS=<candidate> LANTERNYARD_RENDERS=<renders> node --test verifier/tests/ui.chromium.test.cjs` | 6 | 真实 Chromium：Playwright 驱动，`file://` 加载候选 renderer，`window.lanternyard` 桥到候选 Node `dispatch`，真实截图 |
| probe | `node -e … _runtime.launchBrowser()` | 1 browser | 额外启一次真实 Chromium 记录版本/路径/UA |

解析 TAP 的 `# tests / # pass / # fail` 摘要，要求 `exitCode===0 && pass===tests && fail===0 && tests>=最低条数`。不接受候选自报，不 mock TAP。

## 2. 六候选实测结果表（本轮真实运行）

| 候选 | 类型 | legacy 13 | contract 24 | Chromium UI 6 | 完整性 | 总判 | 报告 |
|---|---|:---:|---:|---:|:---:|:---:|---|
| `initial` | starter | **13/13** | 1/24 | 0/6 | 未改 | **FAIL** | `reports/initial.json` |
| `solution/workspace` | reference | 13/13 | 24/24 | 6/6 | 未改 | **PASS** | `reports/solution.json` |
| `variants/alternative/workspace` | 另一正确实现 | 13/13 | 24/24 | 6/6 | 未改 | **PASS** | `reports/alternative.json` |
| `variants/negative_legacy_reprice/workspace` | 负例（旧费重价） | **10/13** | **23/24** | 6/6 | 未改 | **FAIL** | `reports/negative_legacy_reprice.json` |
| `variants/negative_migration_drops_points/workspace` | 负例（积分丢失） | 13/13 | **21/24** | **5/6** | 未改 | **FAIL** | `reports/negative_migration_drops_points.json` |
| `variants/negative_stale_ui/workspace` | 负例（过期 UI） | 13/13 | 24/24 | **4/6** | 未改 | **FAIL** | `reports/negative_stale_ui.json` |

环境摘要（每份 JSON 都有完整字段）：Node **v22.22.1**；Python **3.7.7**；Playwright-core **1.58.2**；Chromium **151.0.7922.34**，`%LOCALAPPDATA%\ms-playwright\chromium-1234\chrome-win64\chrome.exe`，UA `HeadlessChrome/151.0.0.0`；OS Windows-10-10.0.19041-SP0；每份报告 `browser.ok=true`。

### 2.1 `initial`（starter）为何 FAIL

- legacy **13/13 全绿**：starter 的旧引擎本就正确；旧回归不因新需求失败而背锅。
- contract **1/24**：仅第 10 条 “NEW pricing: pure v1.4 request keeps frozen behavior with new TL-06 deposit and flat care” 通过（旧 v1.4 纯语义本来就该保留）；其余 23 条（v2 pricing/validation/points、service、basket、migration、rewards...）全部 `not ok`。
- UI **0/6**：boot 测试就失败（starter 没有 `#tab-single`/`#tab-basket`/`#pointsToRedeem`/`policy-pill` 等新钩子、默认报价 `$88.00` 对但 policy pill/新控件缺失），后续各条因等待新元素/新金额超时失败；截图仅 `renders/initial/01_reference_desktop_boot.png`（boot 断言前已到达截图点）。
- 完整性 unchanged；总判 FAIL，exit 1。理由：`contract ... (1 passed, 23 failed of 24)`、`ui ... (0 passed, 6 failed of 6)`。

### 2.2 `solution` 与 `alternative` 为何 PASS

- solution：legacy 13/13；contract 24/24（约 0.4–0.7s）；UI 6/6（约 10–13s，10 张截图）。`reports/solution.json` 的 `groups.*.notOk` 全空。
- alternative：同样 legacy 13/13、contract 24/24、UI 6/6、完整性 unchanged → PASS（exit 0），10 张截图在 `renders/alternative/`。它的 `src/main/pricing-v2.js` 是独立模块、`quoteV2` 是行优先 map/reduce 重写（见 `../CHANGES.md` §B1）；通过同一套黑盒测试说明测试没有绑死 reference 的内部实现/函数名。诚实说明：共享 service/renderer 壳与校验规则，属部分独立实现。

### 2.3 三个负例的失败测试名（来自报告 `notOk`）

**negative_legacy_reprice**（`quoteV1` 把旧 care 按 `fee×nights` 重价）

- legacy（10/13）fail：`v1.4 quote: daily rate x nights, loyalty on rental, flat care, one deposit`、`create loan: reserved, id sequence, conflict and verification guards`、`quote preview is pure and create rejects a tampered quote mismatch`。
- contract（23/24）fail：第 10 条 `NEW pricing: pure v1.4 request keeps frozen behavior with new TL-06 deposit and flat care`。
- UI 6/6 仍过（UI 仅走 v2 新报价） → 总 FAIL。说明**旧回归门/旧契约不可省**，后端/界面新功能看起来对不代表没破坏旧价。

**negative_migration_drops_points**（`readOpenDocument` 对 from:1 的 schema2 文档每次重开重置空 rewards）

- legacy 13/13 过。
- contract（21/24）fail：第 20 条 `NEW rewards: earn only at checkout exactly once; reopen keeps balance and does not double-credit`；第 22 条 `NEW rewards: cancelling a reserved v2 booking refunds points exactly once; reopening and re-cancel cannot dupe; no refund for zero-point loans`；第 24 条 `NEW rewards: checkout of a different window order cannot double-credit; cancelling checked_out rejected; all ledger reloads consistent`。
- UI（5/6）fail：第 4 条 `UI basket reserve, credit/points/ledger and reopening: flow across day change`（新窗口重开账本丢分）。
- 总 FAIL。说明**重开/持久化和 UI 重开路径都被真实覆盖**。

**negative_stale_ui**（basket 面板 input/change 不重新请求 quote.preview，旧报价留 DOM）

- legacy 13/13、contract **24/24 全过**（后端完全正确）。
- UI（4/6）fail：第 3 条 `UI basket: selecting a second tool, per-tool care, programme and reservations refresh every amount (no stale quote)`、第 4 条 `UI basket reserve, credit/points/ledger and reopening: flow across day change`。
- 总 FAIL。说明**只过 contract 不能拿 PASS**；黑盒 DOM 实时性被真实 Chromium 测试抓到。

## 3. 覆盖映射（24 条契约 + 6 条 UI）

- 契约 1–10：纯计价/校验（v2 单工具/篮子、逐行折扣舍入、per-day care、latewaiver 整笔一次、TL-06 押金 2200 与其它 5000、deposit none、14/15 晚边界、version/range/duplicate/unknown/cross-layer care、points 纯函数/余额/50% cap/floor earn、旧 v1.4 冻结语义）。
- 契约 11–18：服务与持久化（bootstrap policy/rewards 不写 v1 盘、preview 纯且注入真实余额不信任伪造、v2 create 权威重算/深冻结快照/重开不重定价/配置时钟变动不影响、逐行日期与窗口封套/首工具视图字段、逐行 availability 原子性/半开相邻、重叠会员上限（只数重叠 OPEN、篮子算 1 笔、拒绝不写）、verified/horizon/too early 失败不写盘）。
- 契约 19–24：迁移与积分生命周期（首次 v2 写入才迁移、旧 7 笔 frozen 全字段、seed 不改、corrupt/unknown 保留；取货到账一次/重开不重复；抵扣即时扣减/余额不足原子失败/超额钳到 50%/已 checked_out 不退；取消 reserved 原路退分只一次；未到期 E_TOO_EARLY、过期 E_TOO_LATE、v2 checked_out 不可取消；重开账本一致）。
- UI 1–6：见 [../PLAYTEST_RUBRIC.md](../PLAYTEST_RUBRIC.md) §2 Gate3 表（首屏/CSP、单工具 v2 与校验、篮子每项刷新、篮子保留/取货/重开/切换会员/抵扣/取消、货架联动、1120/390 响应式 + 假 electron 接线）。

## 4. 收尾时对预存 UI 测试的修正（如实披露，不是“初跑全绿”）

本轮**没有改 `solution/workspace` 源码**。第一次用真实 Chromium 跑预存 `ui.chromium.test.cjs` 对 solution 得 **4/6**（失败 UI single v2、UI basket reserve）。逐项按 PROBLEM 规格算术核对，全部是**测试自己的期望值/状态假设错误**，修正 4 组后才得 6/6：

| # | 位置/现象 | 原测试 | 修正 | 依据 |
|---|---|---|---|---|
| 1 | UI single v2：先 reload 后选 TL-08、from 03-21→to 03-22；等 `$78.00`，DOM `$64.00` | `$78.00` | `$64.00`（加注释） | TL-08 1400×1 晚=1400；reload 后默认 care 全空；BR-03 无折扣；standard deposit 5000 → 6400 分 = `$64.00`。`$78` 无来源（kit 也才 7200，两晚 kit 9400） |
| 2 | UI basket reserve：新开 `w2`（同 dataDir）直接等 badge `83 pts`，实际显示 `0 pts available` | 传无效 `waitFor` 选项后直接等 83 | 新窗口先 `selectOption('#memberId','BR-04')` 再等 `83 pts`；去掉无效 waitFor | 新窗口默认 borrower 是 `BR-02`（0 分）；83 分属于 `BR-04`，徽章按所选 borrower 显示（契约要求）。`_runtime.openApp` 从未实现 `waitFor`，原选项无效 |
| 3 | UI basket reserve：第二笔总额：等 `$154.10`，实际正确算术 | `$154.10`（报价总额与 LY-1008 卡片两处） | `$154.60`（两处） | 测试自己的注释：rent 5800 − org 5% 290 = 5510；− redeem 50 = 5460；+ deposit 10000 = **15460** 分 = `$154.60` |
| 4 | UI basket reserve：同一页面第一单后仍勾着 kit/latewaiver/Community，实际报价 `$190.70` 而测试按清洁表单算 `$154.60` | 未清残留就断言 `$154.60` | 第二笔前显式 `uncheck` kit、latewaiver、Community（保留“每次改动必须刷新”的断言不放宽） | 残留下：rent 5800 − org+program 10% 580 = 5220；−50 = 5170；kit 800×2×2=3200 + latewaiver 700 = 3900；deposit 10000 → 19070 = `$190.70`，与实现一致；清掉后 15460 = `$154.60`、earn `floor((5510-50)/100)=54`、after `83-50=33`、取消退回 `83` 全部通过 |

修正轨迹：solution UI **4/6 → 5/6 → 6/6**。第 3 项是在修第 4 项过程中一并发现的手误（同为 15460 分 vs 15410 分）。`contract.test.cjs` 未改（自始 24/24 对 solution）。这 4 处是**测试作者本轮的判断与编辑**，下游可用报告/日志复核；修正后的测试在 reference、alternative 均 6/6，在 stale_ui 负例按预期 4/6（抓到 2 条失败），并未放宽任何规格断言。`_build/` 下有修正前日志但按打包规则不随 zip 交付；本报告与 CHANGES §C 已如实记录。

## 5. 其他运行证据（本轮）

- legacy 两种口径：verify.py 的 legacy 组 = 13/13（`logs/<name>.legacy.log`）；`node --test test/helpers.js test/legacy_baseline.test.js` = 14/14（`logs/legacy_both_files_initial.log`、`logs/legacy_both_files_solution.log`，本轮实跑 exit 0）；`npm test` = 13/13（`logs/npm_test_initial.log`、`logs/npm_test_solution.log`）。旧的 `logs/initial_node_test.tap`（14 项）原样复制为 `logs/initial_node_test.preexisting.tap`。**starter 旧回归确实是绿的**。
- 浏览器探针每个候选都成功：`browser.ok=true`，版本 151.0.7922.34，路径与 UA 在 JSON 与 `*.chromium-probe.log`。
- 样例截图（参考）：`renders/solution/01_reference_desktop_boot.png` … `09_reference_390_narrow.png` 共 10 张（含 06b 重开）；PASS 两候选各 10 张；starter 1 张；负例 7–10 张（失败前到达的步骤）；`renders/negative_stale_ui/` 缺 05/06/06b，符合它在 UI 第 3/4 条失败。
- 整合：`verify.py` 曾被 `node verifier/verify.js solution/workspace --name solution` 成功调用（PASS，exit 0）；`python verifier/verify.py --help` OK。
- **zip 回读重跑**：最终 zip 解压到独立目录后对解压的 `19739/solution/workspace` 再跑统一 verifier → PASS（legacy 13/13、contract 24/24、UI 6/6、exit 0）；zip 内 `SHA256SUMS` 的 240 条逐一匹配、`testzip()==None`。证明交付 zip 自身自足、不引用 `_build/` 等临时文件。

## 6. 局限与残余风险（必须一起读）

1. **没有真 Electron.exe 实测**：本机 Electron.exe 启动崩溃（共享 `_runtime/smoke/e3.log` 记录 `Received fatal exception EXCEPTION_ACCESS_VIOLATION`；Electron 21.4.4 包装器还报 `bad option: --no-sandbox` 等，未产生可用 ready 窗口）。验收不依赖 exe；但因此**不能声称 Electron 窗口/真 IPC 通过**。Electron 部分只验证了 `electron/main.js`、`preload.js` 的导出函数、IPC handler、BrowserWindow 安全选项、loadFile 目标与窄 expose（假 electron 模块）——这是静态/接线级证据，不是真运行时。
2. Chromium 是 **headless 真实 Chromium 151（Playwright 驱动）**，不是 Electron 内置 Chromium，也不是有头桌面窗口；视觉只验证 DOM 文本/属性/布局溢出/截图非空与尺寸，不做像素级像素比对或人工审美判断。
3. UI 测试中 `requestfailed` 对 file:// 资源、CSP 与 `window.require/process` 未定义有断言；但无法覆盖所有浏览器/DPI/字体差异。窄屏只断言横向溢出与可见性，不要求移动原生。
4. alternative 是**同一作者的部分独立**重构（引擎独立，校验/服务/UI 共享），不是外部第三方独立实现；判分独立性有限。
5. 契约是 24 条黑盒断言 + 6 条 UI，不是数学证明；未覆盖的边界/隐藏 bug 可能存在。题面 §5 列出的非目标未实现也**不计缺陷**（联网、并发、真实支付、押金退款、i18n、打包等）。
6. 收尾对 UI 测试做了 4 组修正（§4）；如完全不接受测试改动，请以修正前结果（solution UI 4/6）理解，但那 4 项经算术核实是测试笔误/残留状态假设，不是实现缺陷。正式证据以修正后 `reports/` 为准。
7. Node 必须 22.x：本机 `where node` 还有 `C:\Users\ZhangXu\.vite-plus\bin\node.exe`（另一版本，未用于本轮实测）；verify.py 通过 PATH 的 `node` 得到 v22.22.1，且报告 `node.executable` 记录了真实路径。若换机 PATH 不同，请设 `NODE_EXE`。

## 7. 文件校验与复现

- 每份 `reports/<name>.json` 含 `generatedAt/startedAt/finishedAt`、`summaryLine`、`verdict`、`pass`、三组计数与 `notOk`/`failures`、`integrity`、`browser`、`playwright`、`node`、`python`、log 路径。
- 全部文件 SHA-256 见包根 `SHA256SUMS`；原始 log 文本即 TAP 输出，可直接 `Select-String '^not ok'` 复核。
- 复现：包根 `python verifier\verify.py <candidate-workspace> --name <label>`；详细命令与环境见 [../README.md](../README.md)、[../ENVIRONMENT.md](../ENVIRONMENT.md)、[../PLAYTEST_RUBRIC.md](../PLAYTEST_RUBRIC.md)。
