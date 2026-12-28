# Lanternyard Tool Library v1.4 → v2.0（订单 19739）

> B5 需求变更 · 虚构 Electron 桌面端 · 中等规模培训单。全部代码、题面、数据和截图均为本单原创的虚构教学素材；无真实客户、联系人、凭证或第三方代码。

本包是订单 **19739** 的完整验收包：原始题面、可运行 starter、参考解、另一正确实现、三个定向负例、独立 verifier、真实 Chromium 截图与本次运行的逐项证据。

## 1. 包内有什么

| 路径 | 内容 |
|---|---|
| [PROBLEM.md](PROBLEM.md) | 唯一需求与验收契约（v1.4 → v2.0，行为规格 + 稳定 DOM 钩子）。 |
| [initial/](initial/) | starter：v1.4 冻结引擎，旧回归全绿，新需求未实现。 |
| [solution/workspace/](solution/workspace/) | 参考实现（v2.0 全部需求）。 |
| [variants/alternative/workspace/](variants/alternative/workspace/) | 另一正确实现（不同 v2 计价引擎）。 |
| [variants/negative_legacy_reprice/workspace/](variants/negative_legacy_reprice/workspace/) | 负例 1：把 v1.4 的旧护理费也按日重算 → 旧回归/契约失败。 |
| [variants/negative_migration_drops_points/workspace/](variants/negative_migration_drops_points/workspace/) | 负例 2：重开已迁移文档时重复套用迁移并清空积分账本 → 积分持久化失败。 |
| [variants/negative_stale_ui/workspace/](variants/negative_stale_ui/workspace/) | 负例 3：篮子面板改选项不重新报价，界面留着过期金额 → 仅 UI 失败。 |
| [verifier/verify.py](verifier/verify.py) · [verify.js](verifier/verify.js) | 统一判分入口（Node 启动器 / Python 主运行器）。 |
| [verifier/tests/](verifier/tests/) | `contract.test.cjs`（24 条黑盒契约）、`ui.chromium.test.cjs`（6 条真实 Chromium UI）、`_runtime.cjs`（Playwright 运行时）。 |
| [verifier/reports/](verifier/reports/) | 6 份 `*.json` 判分报告、`logs/` 原始 TAP/输出、`renders/` 真实截图。 |
| [renders/reference/](renders/reference/) · [renders/baseline/](renders/baseline/) | 造题阶段保存的参考/基线 Chromium 截图（保留的历史素材）。 |
| [ENVIRONMENT.md](ENVIRONMENT.md) | 实测环境、版本、Electron.exe 崩溃披露、复现命令与局限。 |
| [CHANGES.md](CHANGES.md) | 从 v1.4 到 v2.0 的改动、变体设计、以及收尾时对 UI 测试的如实修正记录。 |
| [PLAYTEST_RUBRIC.md](PLAYTEST_RUBRIC.md) | 评分规则：全通过才算 PASS，不给规避型部分分。 |
| [HANDOFF.md](HANDOFF.md) | 交接状态、重跑入口、证据位置、遗留限制。 |
| [RIGHTS.md](RIGHTS.md) | 原创声明、MIT 许可、第三方运行时的许可归属。 |
| [verifier/REPORT.md](verifier/REPORT.md) | verifier 设计、六份实测结果、失败点、保密/局限与残余风险。 |
| [SHA256SUMS](SHA256SUMS) | 交付 zip 中除本文件外每个文件的 SHA-256。 |

## 2. 实测结论（本轮真实运行，非引述）

环境：Node.js **v22.22.1**（`C:\Program Files\nodejs\node.exe`）、Python **3.7.7**、Playwright-core **1.58.2**、真实 Playwright 驱动 **Chromium 151.0.7922.34**（headless，有头窗口未验证）、Windows 10.0.19041。

| 候选 | 类型 | 旧回归 13 条 | 新契约 24 条 | Chromium UI 6 条 | 冻结文件完整性 | 总判 |
|---|---|---:|---:|---:|:---:|:---:|
| `initial` | starter | **13/13** 绿 | 1/24 | 0/6 | 未改 | **FAIL** |
| `solution/workspace` | reference | 13/13 | 24/24 | 6/6 | 未改 | **PASS** |
| `variants/alternative/workspace` | 另一正确实现 | 13/13 | 24/24 | 6/6 | 未改 | **PASS** |
| `variants/negative_legacy_reprice/workspace` | 负例 | 10/13 | 23/24 | 6/6 | 未改 | **FAIL** |
| `variants/negative_migration_drops_points/workspace` | 负例 | 13/13 | 21/24 | 5/6 | 未改 | **FAIL** |
| `variants/negative_stale_ui/workspace` | 负例 | 13/13 | 24/24 | 4/6 | 未改 | **FAIL** |

要点：

- **starter 旧回归是绿的，但整体 FAIL**：旧 13 条验收全过；新契约只有第 10 条（“旧 v1.4 纯 quote 保持冻结语义”）保留通过，其余 23 条新需求全败；真实 Chromium 的 6 条 UI 全败。说明“只交 starter / 只做旧回归”拿不到 PASS。
- **reference 与 alternative 都 PASS**，且二者 v2 计价引擎是不同模块/不同代码路径（见 CHANGES §3）。
- **三个负例分别在正确的层被抓到**：旧语义被重算（旧回归 + 契约同时失败）、积分被迁移清空（契约 + 重开 UI 失败）、仅 UI 过期（契约全过、UI 挂 2 条）。没有“规避型高分”。
- 旧回归口径：`node --test test/legacy_baseline.test.js` 为 **13/13**；把 `test/helpers.js` 也作为一个测试文件计入的 `node --test test/helpers.js test/legacy_baseline.test.js` 记法为 **14/14**（13 条真测试 + 1 个 helper 文件 wrapper）。`npm test` 本次输出 13/13。三者日志都在 `verifier/reports/logs/`，旧的历史 `initial_node_test.tap`（14 项）保存在 `verifier/reports/logs/initial_node_test.preexisting.tap`。详见 ENVIRONMENT §5。

> **重要局限（如实披露）**：本机 `Electron.exe` 启动即崩溃（`EXCEPTION_ACCESS_VIOLATION`），所以**没有做真 Electron 窗口实测**。本轮验证 = 真实 Node 22.22.1 运行候选主进程代码 + 真实 Playwright Chromium 加载候选 `renderer/index.html`（把主进程 `dispatch` 以 preload 同形的窄桥 `window.lanternyard` 注入页面）+ 用假 `electron` 模块检查 `electron/main.js`/`preload.js` 的导出与接线。详见 ENVIRONMENT §3 与 verifier/REPORT §6。

## 3. 复现

从本包根目录（`19739/`）运行，无需 `npm install`、无需联网：

```powershell
# 统一入口（Python 主运行器）
python verifier\verify.py solution\workspace --name solution
python verifier\verify.py initial --name initial
python verifier\verify.py variants\alternative\workspace --name alternative
python verifier\verify.py variants\negative_legacy_reprice\workspace --name negative_legacy_reprice
python verifier\verify.py variants\negative_migration_drops_points\workspace --name negative_migration_drops_points
python verifier\verify.py variants\negative_stale_ui\workspace --name negative_stale_ui

# 等价的 Node 薄启动器（转发给 verify.py，退出码相同）
node verifier\verify.js solution\workspace --name solution

# 单独看候选自己的旧回归
cd solution\workspace; npm test
```

判分入口行为：

- 默认报告 `verifier/reports/<name>.json`，原始日志 `verifier/reports/logs/<name>*.log`，截图 `verifier/reports/renders/<name>/`；可用 `--json <path>`、`--log-dir <dir>`、`--renders-dir <dir>`、`--name <label>` 覆盖。
- 退出码：`0` = PASS，`1` = FAIL（候选不合格），`2` = 运行器/路径错误。
- PASS 条件：冻结文件（`test/legacy_baseline.test.js`、`src/data/seed-v1.json`）SHA-256 未变 **且** 旧回归 13/13 **且** contract 24/24 **且** UI 6/6（不接受少于最低条数的空跑）。
- `--json` 报告不信任候选自报，全部来自本次子进程真实退出码 + TAP 计数。

单独跑某套测试（与 verify.py 内部等价）：

```powershell
$env:LANTERNYARD_WS = "$PWD\solution\workspace"
node --test verifier\tests\contract.test.cjs
node --test verifier\tests\ui.chromium.test.cjs
```

环境变量说明：`LANTERNYARD_WS` = 候选 workspace；`LANTERNYARD_RENDERS` = 截图输出目录；可选 `NODE_EXE`、`PYTHON`、`PW_CORE`、`CHROME_EXE`。Playwright-core 的自动发现路径见 `verifier/tests/_runtime.cjs`（本机命中 `D:/vueTemp/node/node_global/node_modules/openclaw/node_modules/playwright-core`，浏览器命中 `%LOCALAPPDATA%\ms-playwright\chromium-1234\chrome-win64\chrome.exe`）。

## 4. 每个候选的独立证据

- `verifier/reports/<name>.json`：判定、三组 TAP 计数、失败测试名、环境、冻结文件哈希、Chromium/Playwright 元数据、日志路径。
- `verifier/reports/logs/<name>.log`：单文件完整原始记录（完整性 → legacy → contract → UI → 浏览器探针）。
- `verifier/reports/logs/<name>.{legacy,contract,ui,chromium-probe}.log`：分项原始 TAP。
- `verifier/reports/renders/<name>/`：该候选真实 Chromium 截图（通过者各 10 张；失败者在失败前尽量截图；starter 仅 1 张 boot）。
- 更细的判定理由 / 负例失败测试清单见 [verifier/REPORT.md](verifier/REPORT.md)。

## 5. 许可与归属

原创虚构教学内容，MIT；详见 [RIGHTS.md](RIGHTS.md)。Node.js、Playwright、Chromium 只是本机运行的第三方工具，未打包进本交付；各自许可归各自项目。
