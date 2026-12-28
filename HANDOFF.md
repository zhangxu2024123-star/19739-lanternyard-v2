# HANDOFF — 订单 19739 收尾交接

**状态：完成，可交付。** 六候选均已用真实 Node 22.22.1 + Playwright Chromium 151 跑完并落盘报告/原始日志/截图；文档与 SHA256SUMS 已补；最终 zip 位于 `b2_20261228_am/19739_lanternyard-v2-change_v1.zip`（以父目录实际文件名为准，见根目录 ZIP 的 `.sha256` 旁证或交付消息）。

## 1. 一眼结论

| 候选 | legacy 13 | contract 24 | Chromium UI 6 | 总判 |
|---|---:|---:|---:|:---:|
| `initial` | 13/13 绿 | 1/24 | 0/6 | FAIL |
| `solution/workspace` | 13/13 | 24/24 | 6/6 | **PASS** |
| `variants/alternative/workspace` | 13/13 | 24/24 | 6/6 | **PASS** |
| `variants/negative_legacy_reprice/workspace` | 10/13 | 23/24 | 6/6 | FAIL |
| `variants/negative_migration_drops_points/workspace` | 13/13 | 21/24 | 5/6 | FAIL |
| `variants/negative_stale_ui/workspace` | 13/13 | 24/24 | 4/6 | FAIL |

证据入口：`verifier/reports/<name>.json` → `summaryLine`/`groups.*.counts`/`notOk`/`failures`；合并日志 `verifier/reports/logs/<name>.log`；分项 `*.legacy.log`、`*.contract.log`、`*.ui.log`；截图 `verifier/reports/renders/<name>/`。详表与失败测试名在 [verifier/REPORT.md](verifier/REPORT.md)。

## 2. 本次收尾实际做了什么

1. 先盘点：发现 `variants/` 四个目录**只有空骨架**（没有 workspace 文件），`verifier/reports/` 为空，无 docs/zip；`solution/workspace`、`initial/`、verifier 三个测试文件、`PROBLEM.md`、renders 已存在。
2. 真实跑 solution：contract 24/24 绿；UI 初跑 4/6。逐项对照规格算术，确认全是预存 UI 测试的期望值/操作假设错误（详见 CHANGES §C），只改测试 4 处（$78→$64；新窗口先选 BR-04；$154.10→$154.60 两处；第二次报价前显式 uncheck 残留的 kit/latewaiver/Community）→ **solution UI 6/6**。**未改 solution 源码**。
3. 写统一判分器 `verifier/verify.py`（+ Node 薄入口 `verify.js`）：完整性哈希门、legacy baseline 组、contract 组、UI 组、Chromium 探针；输出 JSON/日志/渲染/退出码。
4. 跑 initial：legacy 13/13、contract 1/24、UI 0/6 → FAIL（旧回归不背锅）。
5. 从 solution 复制出 4 个变体 workspace（排除 `.tmp`/`node_modules`）：
   - alternative：新 `src/main/pricing-v2.js` 独立引擎 + 行优先 map/reduce 重写 `quoteV2`，`pricing.js` 薄路由；实测 PASS。
   - negative_legacy_reprice：`quoteV1` 把旧 care 按天×nights 重价；实测 FAIL（legacy 10/13、contract 23/24、UI 6/6）。
   - negative_migration_drops_points：`readOpenDocument` 每次重开把已迁移文档的 rewards 账本重置为空；实测 FAIL（contract 21/24、UI 5/6）。
   - negative_stale_ui：basket 面板 input/change 不调用 `refreshPreview`，DOM 留旧报价；实测 FAIL（contract 24/24 但 UI 4/6）。
6. 写全部 docs：README / ENVIRONMENT / RIGHTS / CHANGES / HANDOFF / PLAYTEST_RUBRIC / verifier/REPORT（+ `verifier/README.md`）。生成 `SHA256SUMS`；打最终 zip（根 `19739/`，排除 `_build/`、根 `logs/`、`.tmp/`、`node_modules/`、缓存；预存 initial TAP 已复制到 `verifier/reports/logs/initial_node_test.preexisting.tap` 随包保留）。

## 3. 重跑（拿到包后建议先做的 3 件事）

```powershell
cd 19739
python verifier\verify.py solution\workspace --name solution      # 应 PASS, exit 0
python verifier\verify.py initial --name initial                  # 应 FAIL, exit 1
python verifier\verify.py variants\alternative\workspace --name alternative   # 应 PASS, exit 0
# 其余三个负例同理；全部约 1–2 分钟（initial 的 UI 失败要等超时，约 70s）
```

- 需要 Node **22.x**（实测 v22.22.1）。`verify.py` 发现主版本不是 22 会直接 FAIL 并在 reasons 说明。
- Playwright-core 与 Chromium 不在包内，需要宿主有（本机路径见 ENVIRONMENT §1；可用 `PW_CORE`、`CHROME_EXE` 指定）。
- 从 `solution/workspace` 里直接 `npm run verifier` 会因包内嵌套路径找 `solution/verifier` 而失败（starter 原脚本假设候选与 verifier 同级；未改 package.json）；在包根请用上面的 `python verifier\verify.py …` 或 `node verifier\verify.js …`（已实测 wrapper exit 0）。把单个 workspace 单独拷出与 verifier 同级后 `npm run verifier` 可用。
- 单独跑旧回归：`cd initial; npm test` → 本轮 13/13；`cd initial; node --test test/helpers.js test/legacy_baseline.test.js` → 14/14（helpers 文件 wrapper 口径）。starter 在收尾开始时旧测就是绿的，本次仍是。
- **交付 zip 回读验证（本轮已做）**：把最终 zip 解压到独立空目录（`_build/zipcheck/`，不随包交付）后，对解压出的 `19739/solution/workspace` 重新执行 `python verifier\verify.py solution\workspace ...` → **PASS**（legacy 13/13、contract 24/24、Chromium UI 6/6、exit 0）；zip 内 `SHA256SUMS` 的 240 个条目逐一重算全部匹配，`ZIP_TEST=OK`，无 `_build/`、根 `logs/`、`.tmp/`、`node_modules/`。解压重跑输出保存在本地 `_build/zipcheck_out/`，不随 zip 交付。

## 4. 未完成 / 不可声称

- **真 Electron.exe 未实测**：本机 Electron.exe 启动崩溃（EXCEPTION_ACCESS_VIOLATION，见 ENVIRONMENT §3），未产出 Electron 窗口截图，未做真 Electron IPC。只做了 Node 22 主进程 + 真实 Playwright Chromium 151（headless）渲染 + 假 electron 模块接线。对外措辞必须保留限制，**不能**写“Electron 桌面端实测通过”。
- 没有做安装包/签名、真实支付、并发、多语言、联网（均为题面非目标）。
- alternative 是部分独立重构（引擎独立重写，validation/service/renderer 共享参考壳），不是外部第三方从零实现。
- UI 测试本轮修正 4 组（CHANGES §C / REPORT §4）；这是收尾事实，不要写成“预存测试本来就全绿”。修改后的测试在 solution 上 6/6、在 reference/alternative 都 6/6，且在 stale_ui 负例上按预期抓出 2 条失败。
- 没调用 ClawHunt / GitHub / 飞书；没读 token；没动其它订单。仅读取了共享 `_runtime` 既有 Electron 崩溃日志做披露，没有修改它。

## 5. 资产清单（关键）

| 路径 | 说明 |
|---|---|
| `PROBLEM.md` | 题面/契约，未改 |
| `initial/` | starter，未改（本轮只读/复制） |
| `solution/workspace/` | reference，未改（源码一行未改） |
| `variants/alternative/workspace/` | 新：alternative（含新文件 `src/main/pricing-v2.js`） |
| `variants/negative_legacy_reprice/workspace/` | 新：定向负例 |
| `variants/negative_migration_drops_points/workspace/` | 新：定向负例 |
| `variants/negative_stale_ui/workspace/` | 新：定向负例 |
| `verifier/verify.py` / `verifier/verify.js` | 新：统一判分入口（Python 主 / Node 薄） |
| `verifier/tests/ui.chromium.test.cjs` | 预存，本轮修 4 组测试期望/操作假设（见 CHANGES §C） |
| `verifier/tests/contract.test.cjs` / `_runtime.cjs` | 预存，未改 |
| `verifier/reports/*.json`（6） | 本轮实测报告 |
| `verifier/reports/logs/*` | 本轮原始 TAP/输出、探针、npm test、两次旧回归口径日志、预存 TAP 副本 |
| `verifier/reports/renders/<name>/` | 本轮真实 Chromium 截图（PASS 各 10 张） |
| `renders/reference`（10 张）/ `renders/baseline`（1 张） | 先前真实截图，保留未改 |
| `README.md` `ENVIRONMENT.md` `RIGHTS.md` `CHANGES.md` `HANDOFF.md` `PLAYTEST_RUBRIC.md` `verifier/REPORT.md` `verifier/README.md` | 本轮新文档 |
| `SHA256SUMS` | 交付 zip 内除自身外全部文件的 SHA-256 |
| `19739_lanternyard-v2-change_v1.zip`（父目录） | 最终交付 zip；根为 `19739/`；不含 `_build`/`logs`/`.tmp`/`node_modules`/caches |

## 6. 如有下一轮要接着查的点（可选，不阻塞交付）

1. 在有可用 Electron 的机器上，对一个 workspace 执行 `npm start` 做一次真窗口冒烟，记录版本/截图；当前 Electron 部分仍只是代码接线。
2. 若要更强的“独立实现”证据，可另请不共享 reference 校验/UI 代码的作者只读 PROBLEM 写第二实现，再跑同一 verify.py。
3. contract 中 test 10 在 starter 也通过（旧 v1.4 纯语义本来就该保留），若想让 starter 0/24 基线更整齐，可评估是否把该条断言绑定到“v2 已交付存在”上下文；但不建议为了好看改测试，当前 1/24 的通过项在报告里有说明。
