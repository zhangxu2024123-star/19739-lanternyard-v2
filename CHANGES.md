# CHANGES — v1.4 → v2.0 改动、变体与收尾校准记录

本文件记录三类变更：**(A) starter → reference 的功能实现**、**(B) 收尾时新建的变体**、**(C) 收尾时对 verifier/UI 测试的如实修正**。其中没有任何对 `initial/`、`solution/workspace/` 源码的收尾改写；“旧回归不绿就改旧测”这类事没有发生（旧回归在 reference 一直绿）。

## A. reference（`solution/workspace`）相对 `initial` 的实现改动

文件级对比（SHA-256 比对，非猜测）：**改 12 个文件、无新增/删除文件**。

`package.json`（version 1.4.0→2.0.0）、`src/main/pricing.js`（最大：v2 `quote` 引擎）、`src/main/money.js`（`pointsEarned`/`resolveRedemption` 整数分积分工具）、`src/main/service.js`（v2 预览/创建/积分账本/迁移/生命周期/overlap 上限/availability 按行）、`src/main/loans.js`（多行 loan 记录与冻结 quote 快照）、`src/main/config.js`（目录标准押金、care coverage/maxDays、policy、日期/窗口常量）、`src/main/catalog.js`（bootstrap tool 的 `standardDepositCents` 等）、`src/host/api.js`（methods 扩展 `rewards.get` 等）、`electron/preload.js`（窄 API version 2.0.0）、`renderer/app.js`、`renderer/index.html`、`renderer/style.css`（Single/Basket tabs、积分/政策/押金/错误钩子等 UI）。

### A1. 计价（纯函数）

- `pricingVersion` 显式门：`'1.4'`/无 version 的单工具 = 冻结旧路径；`'2.0'` 或带 `lines` 的篮子 = v2；其它 version、v2 带 `rateCents`、`1.4` 带 `lines`、非法 points → `E_VALIDATION`。旧 v1.4 的纯 quote 语义未改。
- v2 支持 `lines` 1..8 条，一条一行 `toolId`、可选行内 `from/to` 与 `careIds`；重复工具 `E_DUPLICATE_TOOL`，未知工具/护理错误码沿用；`nights` 1..21 半开区间的整数天。
- 租金逐行 `listedRateCents × nights`；逐行 `percentOff` 折扣（组织 5%，communityProgram +5%）；care：`kit/pickup/cleaning` per_tool/per_day（`fee×nights`），`latewaiver` whole_loan 整笔一次；同一 care 重复/跨层重复均拒；>14 晚不可买 per-tool care（`E_CARE`）。
- 押金：`TL-06` 标准 2200 分，其它 5000，`deposit:'none'` 为 0，v2 逐行求和（TD-114）。旧 `quote` 新建 TL-06 也按目录押金而非旧错值。
- 积分纯函数：`pointsToRedeem`/`pointsBalance` 非负安全整数校验；余额不足 `E_POINTS`（不悄悄当 0）；`cap=floor(A×50/100)`，实抵 `min(P,cap)`；`total = A − redeem + care + deposit`；`pointsEarned=floor((A−redeem)/100)`；不读时钟/不写状态/不信任入参 `rateCents/totalCents`。
- 输出：`schema:2`、`tools[]` 逐工具明细、`lines[]` care 行（含 `careId,label,toolId,days,feeCents,amountCents`）、`pointsRequested/Redeemed/RedeemCents/Earned`、`discountPercent`、`from/to/nights` 封套等。

### A2. 服务、持久化、积分与旧数据

- `quote.preview`：服务层用真实账本注入余额并附 `pointsBalanceBefore/After`；对旧 v1.4 schema=1 输出旧字段；只读无副作用。
- `loan.create`：重算并原子校验（借款人 verified → 请求/报价 → 每工具行 availability（`details.conflicts` 升序）→ 重叠会员上限 `overlapping` ≥2 拒）；同一篮子的多行只算 1 笔；v2 强制 today≤from、to≤today+60（`E_TOO_EARLY/E_HORIZON`），旧 v1 不强制新窗口；冻结完整 quote 深快照，后续 config/时钟/重开不重定价。
- `rewards.get` / `desk.bootstrap.rewards`（`loyalty` 兼容别名）/ `policy` / `schemaVersion:2`；bootstrap 不写盘，不在 v1 盘里造 rewards 空壳。
- 积分生命周期：创建时实际抵扣立即扣余额并追加 `redeem` 负 settlement；取货（首次）到账 `toEarn` 并追加 `earn`，重开/重复尝试不重复发；取消未取货的 reserved 预订原路退分（`refund`，标记 `redeemedRestored`，只退一次）；v2 checked_out 不可取消（只能 returned）；旧 v1 checked_out→cancelled 的保旧行为仍允许。
- 迁移：首次成功 v2 写入时 schema 1→2，保留 `LY-1000..LY-1006` 七笔全部 pricing/quotedTotalCents/history/state 原样；`migration:{from,to,legacyLoansPreserved:7,atDay}`；`rewards` 新开空账本；seed 不改；`E_STORE_CORRUPT/E_STORE_VERSION` 保留。旧记录 `pricingVersion:'1.4'`。
- availability/board：按 loan 的每一条工具行/范围检查（不只顶层 `toolId`）；`heldByToday` 仅覆盖 today 的行；`availability.check` 返回规范 conflicts。

### A3. UI / Electron

- 新增稳定钩子：`#tab-single/#tab-basket`、`#basket-tool/#basket-tool-2`、`#bfrom/#bto`、`#pointsToRedeem`、`#policy-pill`、`[data-testid=quote-total/rental/care-total/deposit/discount/points-line/earn-preview/points-after/points-badge]`、`#notice`/`notice-code`、`article[data-testid=loan-LY-…]`、`shelf-TL-0N`、counts、checkout/cancel/return 按钮等（详见 PROBLEM §2.5）。
- Single 与 Basket 面板：选项/日期/care/program/积分变动后重新 `quote.preview` 并刷新所有金额与逐工具/逐 care 明细；余额徽章随 borrower 切换、取货后立即刷新；超余额显示 `E_POINTS` 且禁用提交；未验证 borrower 显示 `E_BORROWER_VERIFICATION` 且禁用。
- 保留严格 CSP、无内联脚本/样式/外网；所有动态文本 escape；1120 窄桌面不横向溢出、390 窄屏不横向滚动；`prefers-reduced-motion` 支持。
- Electron：preload 只通过 `contextBridge` expose `lanternyard`（`desk.dispatch`、`formatMoney`、version）；main 只注册 `lanternyard:desk` handler；BrowserWindow `contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true`。**本机 Electron.exe 崩溃，仅以假 electron 模块做导出/接线检查，未做真窗口实测**（ENVIRONMENT §3）。

## B. 收尾新建的 4 个变体（原先只有空目录）

收尾开始时 `variants/{alternative,negative_legacy_reprice,negative_migration_drops_points,negative_stale_ui}` 下**没有任何文件**（alternative 只有空的 `workspace`）。本轮从 `solution/workspace` 复制出 4 个 workspace（排除 `.tmp`/node_modules），再做如下定向修改：

### B1. `variants/alternative/workspace` — 另一正确实现（期望 PASS，实测 PASS）

- **不是** reference 的字节拷贝：新建 `src/main/pricing-v2.js`，把 v2 校验与计价引擎搬到独立模块；`quoteV2` 用**行优先的 map/reduce 管线**重写（先逐行定价并生成每行 care → 扁平化 care + 整笔 latewaiver → reduce 汇总 → 用 `resolveRedemption` 算积分/earn），不同于 reference 的命令式累加循环。
- `pricing.js` 只剩 v1.4 兼容路径 + 薄路由（`pricingV2.quoteV2`），公共 `pricing.quote` API 不变；service/renderer 壳沿用 reference（诚实说明：这是一个**部分独立**的替代实现——计价引擎独立重写，校验规则/服务/UI 共享，不是从零的第二个产品）。
- 实测：legacy 13/13、contract 24/24、Chromium UI 6/6、完整性 unchanged → **PASS**。
- 生成脚本在本地 `_build/make_alternative.py`（按打包要求 `_build/` 不随 zip 交付）；变体文件本身已物化在包内，不依赖该脚本才能运行。

### B2. `variants/negative_legacy_reprice/workspace` — 旧语义被重算（期望 FAIL，实测 FAIL）

- 定向 bug：`pricing.js` 的 `quoteV1` 把旧 v1.4 的 care 也按天乘（`feeCents × nights`，days 也写成 nights），即“新 per-day 规则泄漏进旧路径”。其它 v2 服务/UI 不变。
- 实测：旧回归 **10/13**（失败：`v1.4 quote: daily rate x nights...`、`create loan: reserved, id sequence...`、`quote preview is pure...`），contract **23/24**（失败：第 10 条 `pure v1.4 request keeps frozen behavior ... flat care`），UI 6/6 仍过；总 **FAIL**。说明仅看 UI/v2 会漏掉旧价回归，旧回归门是必要的。

### B3. `variants/negative_migration_drops_points/workspace` — 迁移/重开清空积分（期望 FAIL，实测 FAIL）

- 定向 bug：`service.js` 的 `readOpenDocument` 对 `schemaVersion===2 && migration.from===1` 的文档每次打开都重新创建空的 `rewards` 账本（迁移元数据仍写 from:1，相当于迁移不幂等），于是重开后已赚/已抵积分丢失。
- 实测：旧回归 13/13、contract **21/24**（失败：第 20/22/24 条：earn/reopen、cancel/refund/reopen、checkout reopen consistency），UI **5/6**（失败第 4 条：新开同数据目录窗口后积分徽章/账本流程）；总 **FAIL**。说明持久化/重开路径被真实覆盖，负例在契约层和 UI 层都会暴露。

### B4. `variants/negative_stale_ui/workspace` — 过期报价（期望 FAIL，实测 FAIL）

- 定向 bug：`renderer/app.js` 的 booking-form `input/change` 监听器在 basket 面板时只重绘日期提示，不调用 `refreshPreview`；此前取到的报价留在 DOM，直到用户手动点 `Refresh price`。service/计价全部正确。
- 实测：旧回归 13/13、contract **24/24** 全过、UI **4/6**（失败第 3 条 `UI basket: selecting a second tool... no stale quote`、第 4 条 `UI basket reserve... flow`）；总 **FAIL**。说明 UI 黑盒测试确实能抓到“后端对但界面过期”，不能靠只过 contract 混过去。

### B5. 替换后的判分（`verify.py`）与新建的文档/清单

- 新增 `verifier/verify.py`（统一判分：冻结完整性 + legacy baseline + contract + UI + Chromium 探针，输出 `<name>.json`、原始日志、退出码）；新增 Node 薄启动器 `verifier/verify.js`；新增本文件、README、ENVIRONMENT、RIGHTS、HANDOFF、PLAYTEST_RUBRIC、verifier/REPORT、SHA256SUMS。
- 新增的证据全部来自真实运行：`verifier/reports/*.json`（6 份）、`verifier/reports/logs/*`、`verifier/reports/renders/<name>/*.png`；另外 `renders/reference`、`renders/baseline` 为先前已有素材未改。
- 没有调用 ClawHunt/GitHub/飞书，没有读取任何 token，没有触碰其它订单目录（只读了共享 `_runtime` 下已有的 Electron 崩溃日志用于如实披露，没有修改它）。

## C. 收尾时对 `verifier/tests/ui.chromium.test.cjs` 的修正（如实记录）

`solution/workspace` 的源码本轮**一行未改**。第一次用真实 Chromium 跑预存 UI 测试得 **4/6**（失败：UI single v2、UI basket reserve）。逐项核对 PROBLEM 规格算术后，确认都是**测试自身的期望值/操作假设错误**，不是实现 bug。共改 4 组（只改测试与注释，未放宽任何规格断言）：

1. **UI single v2，修好日期后的 TL-08 报价期望**：原等 `$78.00`，实际 DOM 为 `$64.00`。算术：TL-08 1400×1 晚 = 1400；页面 reload 后默认表单 care 全空；BR-03 无折扣；standard deposit 5000 → 6400 = `$64.00`。`$78.00` 在题面/当前控件状态下无来源（若按 1400+kit 800+deposit 5000 只有 $72；即使 care 也保留也不等于 $78）。**改为 `$64.00` 并加注释**。
2. **UI basket reserve，全新窗口的积分徽章**：原测试在新开 `w2` 页面后直接等 badge 含 `83 pts`，但新窗口默认 borrower 是 `BR-02`，其账本 0 分；`83 pts` 属于 `BR-04`（顶栏徽章跟随所选 borrower，这是契约要求）。测试原先把未实现的 `waitFor` 选项传给 `openApp`（`_runtime.cjs` 从未消费它，等于无效）。**改为在 w2 上先 `selectOption('#memberId','BR-04')`，再等 `83 pts`**；去掉无效 `waitFor`。
3. **UI basket reserve，第二笔报价总额手误**：期望 `$154.10`，但同一测试的注释算术明明写 “total 15460”（rent 5800 − org 5% 290 = 5510；− redeem 50 = 5460；deposit 10000 → **15460** 分 = `$154.60`）。**把报价总额与新 loan 卡片两处 `$154.10` 都改为 `$154.60`**。
4. **UI basket reserve，第二笔报价前未清掉上一单的控件残留**：原测试在同一页面完成第一单后，直接切 borrower/tools 并期望按“无 care、无 program”算的 `$154.60`；但页面（按设计）仍保留着第一单勾选的 kit、latewaiver、Community。实际 UI 报价 `$190.70` 的算术是：TL-05 1500×2 + TL-08 1400×2 = 5800；BR-04 组织 5% + program 5% = 10% → 折 580；A=5220；抵 50 → 5170；care kit 800×2 晚×2 工具=3200 + latewaiver 700=3900；押金 5000+5000=10000；合计 5170+3900+10000=19070 分 = `$190.70`。这与实现一致，但不是测试注释所假设的“无 care、无 program”表单。**在第二次报价前显式 `uncheck` kit、latewaiver、Community**（不改 UI 实现，也不放宽“改动后必须刷新”的断言），使测试注释的算术前提成立，随后 `$154.60`、`earn 54`、余额 `33`、取消退回到 `83` 全部通过。

修正后的实测轨迹：solution UI **4/6 → 5/6 → 6/6**（第一轮修 1、2 后 5/6；修 4 后 6/6；第 3 项是同一次排查的手误一并改）。**没有修改 solution/workspace 的 renderer/service/pricing 来迁就测试。** Contract 自始 24/24。上述“测试期望笔误 + 残留状态假设”是本次收尾的重要事实，已在 verifier/REPORT.md §4 再次列出，不能误读为“所有预存测试初跑就全绿”。

## D. 已知未改/未做

- 未做真实 Electron.exe 启动/截图（崩，见 ENVIRONMENT §3）；`electron/main.js` 真实运行仍未实证。
- 未打包安装器/未签名、未做真实支付/并发/i18n 等非目标（PROBLEM §5）。
- `verifier/tests/ui.chromium.test.cjs` 的上述修正为测试作者本轮的判断，若下游有异议可按 git/哈希 diff 复核；报告保留了修正前的 `_build/ui_solution.log` 等（不随 zip 交付），本轮正式证据以 `verifier/reports/` 的修正后运行为准。
