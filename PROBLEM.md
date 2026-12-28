# Lanternyard v1.4 → v2.0 — change request (fictional training order 19739)

> 原创虚构教学项目。无真实客户数据、联系人、凭证或第三方代码。
> 原始平台订单只给出通用“B5 需求变更·Electron 桌面端·中等·$81”要求；
> 本题面、v2.0 规格、全部素材、代码与测试均由本单作者从零撰写，不是外部客户原文。
> 任务类型：**需求变更 / 保留旧回归**。语言：简体中文（代码与标识符英文）。

## 0. 你拿到什么

`initial/` 是一间虚构社区工具图书馆 **Lanternyard Tool Library** 的离线前台台面（Front Desk，branch 02-Wharf Lane，营业日固定为 2026-03-02）。
v1.4 代码结构：

```
initial/
  package.json               npm scripts, zero runtime dependencies
  electron/main.js           Electron main-process bootstrap (BrowserWindow + IPC)
  electron/preload.js        sandbox contextBridge exposing { desk.dispatch, formatMoney }
  renderer/index.html        offline single-window UI (strict CSP)
  renderer/style.css         original ink/forest/amber design, system fonts
  renderer/app.js            presentation only; all values from main service
  src/host/api.js            createDesk({dataDir, seedFile, clockToday}) → { dispatch(method,payload) }
                             + errorPayload(err); methods: desk.bootstrap, quote.preview, loan.create,
                             loan.get, loan.transition, loan.cancel, board.get, availability.check
  src/main/config.js         tools, borrowers, care catalogue, deposit, dates; pure helpers
  src/main/pricing.js        pure quote(memberId, request)
  src/main/availability.js   half-open [from,to) overlap helpers
  src/main/loans.js          loan record factory + state machine
  src/main/store.js          atomic JSON persistence, corrupt/version guards
  src/main/service.js        application layer: validation, quote, persistence, lifecycle
  src/main/money.js          integer cents, percentOff
  src/main/catalog.js        read-side lists
  src/main/clock.js          injectable calendar day
  src/main/errors.js         DeskError {name:'DeskError', code, details}
  src/data/seed-v1.json      frozen v1.4 fixture: schemaVersion 1, 7 legacy loans LY-1000..LY-1006
  test/helpers.js            freshDesk(clockToday), expectDeskError(fn, code), SEED
  test/legacy_baseline.test.js  13 frozen baseline acceptance tests — DO NOT EDIT
```

已运行环境：Node.js 22.22.1。依赖为零（无 npm install，无网络）。
`npm test` 运行 `node --test test/*.test.js`；`npm run test:baseline` 只跑冻结回归。
`npm start` 是 Electron 入口；**若本机 Electron 可执行文件崩溃，见 ENVIRONMENT.md**。

**初始状态**：starter 的 v1.4 引擎是正确且冻结的，`npm test` 应从初始起全绿（13 旧测 + 1 test-file wrapper）。新需求在 starter 上**完全没做**，verifier 将判 FAIL。

## 1. 业务背景（需求变更）

前台已经用 v1.4 撑了几个月。会员反馈集中在四件事：

1. **只按整笔固定收保险/护理费不公平**：借 3 天的会员和借 14 天的会员付一样的“安全包”和“推车”费用，但消耗量是按天算的。馆方在春季会议决定把这些**按工具、按日**收；只有 **迟还豁免（latewaiver）仍是整笔 loan 一次性收费**，且仅收一次——哪怕一个篮子里有几件工具。
2. **会员想一次给同一段日期借多件工具**（例如打磨机 + 干墙升降机，做同一面墙）。现台面一次只能一单一工具，会员要重复三次、库存也被多次占用。新台面支持**同一预订里的多件工具篮子**。馆规仍然**每位会员同一天最多同时持有 2 笔 OPEN 且时间重叠的预订**——一笔篮子预订本身只算 1 笔；同一段日期里对同一工具重复列两次不合法。预订的篮子包含多把工具时，**整笔预订按 1 笔容量**，但容量检查只数与新预订日期**有重叠**的 OPEN（checked_out 或 reserved）loan；不重叠的未来/过去预订不再算进来。
3. **老会员奖励没有体系**：馆方推出**“Lantern Points”积分**：每实付租金 **$1 得 1 分**（向下取整到整分；只按订单租金的**折后且抵扣后的实收租金**计）；**1 分 = $0.01 抵扣**，只能抵同一笔预订的**租金部分**，不能抵 care 或押金；结账时最多抵掉**折后租金的 50%**（向下取整到整分），不可超过余额；**余额不足要明确报错**，不能悄悄用 0 分或变负数。积分在保留成功时**扣减**，在取货（checked_out）时**到账所赚积分**；取消未取货的 reserved 预订须**原路退回已抵积分**；已 checked_out 不能再取消，只能归还；已使用的抵扣不退回。v1.4 历史贷款不追发积分，积分账本对旧数据迁移后可从空开始。
4. **旧台面继续用**：旧数据、旧价格、旧回归一个不能坏。v2.0 新功能必须通过版本字段或请求形状显式进入，**不改变 v1.4 的纯 quote 语义**。

另有一个和旧回归相关的小修：**TD-114** 标准押金按工具目录：重物升降机 **TL-06 Drywall Lift 的标准押金是 $22.00**（2200 分），其它工具标准押金 $50.00（5000 分），`deposit:'none'` 一律 0。`desk.bootstrap` 的每个 tool 应返回 `standardDepositCents`（2200/5000）。旧冻结种子 LY-1000..LY-1006 全部不动；但新报价（无论 v1.4 还是 v2.0 请求体）的标准押金按目录，因此新建 TL-06 的总额从旧的错误 $124 变为 $96 baseline / v2 另有 care。

## 2. v2.0 必须行为（验收契约）

接口仍是 `src/host/api.js` 的 `dispatch(method, payload)`；以下数值必须由主进程服务重算，客户端传来的 `totalCents` 等一律忽略。金额全部为整数分，不对浮点做运算。日期为 `"YYYY-MM-DD"` UTC 日，区间半开 `[from,to)`；`nights = (to−from)` 整天，须 1..21（原规则）。

### 2.1 进入 v2.0 vs 冻结 v1.4

- 请求对象可带 `pricingVersion: '2.0'` 或 `pricingVersion: '1.4'`。其它值 → `DeskError code='E_VALIDATION'`。
- 没有 `pricingVersion` 且只有 `toolId`（无 `lines`）→ 走 **冻结 v1.4 路径**：care 每项**整笔一次性**（如 kit $8 不论几晚），没有积分扣抵/赚取字段要求，schema 1，旧测试不变。
- `pricingVersion:'2.0'`（单工具或篮子）→ v2.0 定价。对旧单工具形态仍可沿用 `toolId/from/to/careIds/deposit/communityProgram`。无版本但带 `lines` 的篮子也可接受为 v2.0（可选宽容，测试不强制此宽容）。
- `pricingVersion:'1.4'` 带 `lines` → `E_VALIDATION`。v2.0 不接受 `rateCents` 覆盖（`E_VALIDATION`）；v1.4 继续允许正的整数覆盖（旧行为）。
- v1.4 的报价不得出现积分抵扣，且 `npm run test:baseline` 必须继续 13/13 通过。`seed-v1.json` 一字不改。

### 2.2 v2.0 报价（纯函数）

`pricing.quote(memberId, request)` 必须保持**纯**：不读时钟/存储/全局可变账本；同样入参返回深相等结果，调用不改变任何状态。余额只能从入参进入：`request.pointsBalance`（默认 0，非负整数；负数/小数/非数字 → `E_VALIDATION`）。余额不足时抛 `DeskError` `code='E_POINTS'`。服务层 `quote.preview` / `loan.create` 负责用账本的真实余额注入 `pointsBalance`；调用者自己传的 `pointsBalance` 不被信任，`rateCents` / `totalCents` 不被信任。`pointsBalanceBefore/After` 是服务层预览返回的账本快照；纯 quote 不必有这两个。服务层预览不得改任何账本或贷款。

对于一笔 v2.0 预订 R（成员 M，可选参数默认：`communityProgram=false`、`deposit='standard'`、`pointsToRedeem=0`、`careIds=[]`）：

1. **逐工具行**：每个 line 有且仅有 `toolId`（必填已知工具）。`from/to` 可在行内给出；若行内省略两者，则继承顶层 `from/to`。行内只给一个而起止缺失 → `E_VALIDATION`；给的两个均必须在顶层范围内（若顶层也给了 range）。顶层 `from/to` 若非空则两者必须同时给（只有其一 → `E_VALIDATION`；日期非法 → `E_VALIDATION`；`to<=from` / 超 21 晚 → `E_RANGE`；行内 `to<=from` 或超 21 晚 → `E_RANGE`）。
   工具行数 1..8；`lines` 非非空数组 / 空数组 / 超过 8 → `E_VALIDATION`。未知工具 → `E_TOOL`。同工具在一个 baskets 中出现两次 → `E_DUPLICATE_TOOL`（任何重复 toolId 都拒，含日期不同）。`lines` 与顶层 `toolId` 同给 → `E_VALIDATION`。
2. **每行租金** = `listedRateCents × nights`（v2.0 无覆盖价）。租金的百分比折扣按**每一行**计算：
   - 组织会员（BR-01、BR-04）5%；个人 0（旧规则）。`communityProgram:true` 再加 5%。因此组织 + program 每行 10%，否则组织 5%，个人 program 5%。
   - 每行 `discountCents` 四舍五入到整分（旧 `percentOff`），总折扣为行折扣之和。总租金为各行租金之和。`discountPercent` 返回本单适用百分比（各行相同）。
3. **护理费 care（v2.0 变了！）**：工具目录 4 项：`kit` Safety kit $8、`pickup` Pickup & return cart $6、`cleaning` Heavy cleaning $9 三项是 **per_tool / per_day**；`latewaiver` $7 是 **whole_loan**（整笔仅收一次）。
   - 顶层 `careIds` 是整笔选择：`kit/pickup/cleaning` 加在**每条工具行**上并各收 `unitFee × 该行 nights`；`latewaiver` 在整笔中只收 $7 一次（选择器/报价行可挂在首条符合日期的工具行上，但金额总额只加一次）。
   - 行内 `careIds` 是该工具行追加的专用附加项（可含 per-tool 或 latewaiver）。允许在顶层和行内分别列；但同一选择列表内重复（如顶层 `['kit','kit']`）→ `E_VALIDATION`。行内若重复列顶层已选的同一项？为了简单明确：**行内追加的 id 若与顶层 careIds 重复 → `E_VALIDATION`**（避免双收有歧义）。行内重复 id 同 → `E_VALIDATION`。未知 care → `E_CARE`。
   - 日限额：kit/pickup/cleaning 仅当对应行 `nights <= 14` 可购，否则 `E_CARE`；latewaiver `maxDays=3650`（在 1..21 常规晚数内始终可用）。顶层 per-tool care 时只要某行超 14 晚 → `E_CARE`。行内 care 对行 nights 超 maxDays → `E_CARE`。
   - `careCents` 是所有 care 金额之和。`lines` 数组中 care 行（`kind:'care'`）至少包含 `careId,label,toolId,days,feeCents,amountCents`，其中 per-tool 行 `days=nights, amountCents=feeCents*days`，latewaiver 行 `days=1, amountCents=feeCents`（`feeCents` 为目录 unit fee $7，不是总）。同一份 `quote` 应包含逐工具明细 `tools` 数组（每项至少 `toolId,from,to,nights,rateCents,rentalCents` 及行折扣字段）供 UI/测试读取。
4. **押金**：v2.0 每条工具行按**工具目录标准押金**收（TL-06=2200，其他=5000）。`deposit:'none'` 整单押金 0；`deposit:'standard'`（默认）押金 = 所有行标准押金之和。`deposit` 仅接受 `'standard'|'none'` 或省略，其它值 → `E_VALIDATION`。押金不计折扣、不扣积分、不赚分。
5. **积分抵扣**：`pointsToRedeem` 可省略/null/0（=0），否则必须是**非负安全整数**（负数/小数/非数字/字符串 → `E_VALIDATION`；旧 v1.4 请求带非零 points 也 `E_VALIDATION`）。令 `A = rentalCents − discountCents`。若抵用 `P>0`：需要显式传入 `pointsBalance`（纯函数没有就视为 0，余额不足 → `E_POINTS`）；`P > balance` → `E_POINTS`；`capCents = floor(A × 50 / 100)`；实际 `pointsRedeemed = min(P, capCents)`（1 分=1 分钱，未超过 cap 的零头也可用）；`pointsRedeemCents = pointsRedeemed`。**不能抵 care 或押金**。`totalCents = A − pointsRedeemCents + careCents + depositCents`，保证永不为负。返回 `pointsRequested, pointsRedeemed, pointsRedeemCents, pointsEarned`。
6. **赚取**：`pointsEarned = floor((A − pointsRedeemCents) / 100)`（只按折后、积分抵扣后的实收租金，每 $1 一分，向下取整；不含 care/押金）。例：$66.00 租金 → 66 分；$42.00 无折抵 → 42 分；抵 104 分后 $40.96 → 40 分。
7. **舍入**：所有 cents 用整数；percentOff 仍 `Math.round(rental*percent/100)`；积分 cap 向下取整。负数/NaN/超过安全整数的字段按上述 kinds 报 `E_VALIDATION`（不要让浮点混入）。

### 2.3 服务层预览与创建

- `quote.preview {memberId, request}` 返回 v2 报价并附带 `pointsBalanceBefore/pointsBalanceAfter`（真实账本）；对旧 v1.4 请求保持旧 schema=1 输出并保留旧字段（不要求有 points）。无副作用（ledger/cards/schema/文件 hash 都不变）。`totalCents`、`quotedTotalCents` 是**整数分**；`viewLoan` 仍提供 `totalLabel` `$X.YY`。
- `loan.create {memberId, request}`：验证券/核价后**主进程重算**，不信任 `request.totalCents/pointsBalance/pointsEarned/...` 的篡改。校验顺序：借款人存在且 verified（`E_BORROWER` / `E_BORROWER_VERIFICATION`）；请求有效（报价可能抛 E_*）；**工具可用性**：篮子每行对同一 toolId 与 OPEN（`reserved`/`checked_out`）时间重叠（半开区间）则 `E_TOOL_UNAVAILABLE`，`details.conflicts` 是冲突 loan id 字符串升序去重，`details.toolId` 是该行工具；未取货/已归还/已取消不占工具。**任一工具行冲突则整单失败且不写任何东西**（原子性）。**重叠会员上限**：数会员已有 OPEN 且与本预订任一工具行时间重叠的**不同 loan** 个数；若 `≥2` → `E_BORROWER_LIMIT`，`details.overlapping` 为这些 id 升序。同一篮子里的多工具行一起只算一笔新预订。无重叠的现有预订不计入上限。`E_BORROWER_LIMIT` 判定在工具冲突之后（与旧服务顺序一致：先 tool unavailable 后 borrower limit）。注意 v2 新单日期必须是 `today <= from <= to` 且 `to <= today+60天`（horizon）；`from < today` → `E_TOO_EARLY`；超过 horizon → `E_HORIZON`。**旧 v1.4 请求不强制这一新窗口/新上限**（旧回归要求）。
- 成功：产生记录，id 继续 `LY-1007, LY-1008…` 最大数字+1；`state='reserved'`；`schema=2`；`pricingVersion='2.0'`；`pricing.schema=2`；`pricing` 是完整报价的**深冻结独立快照**，后续目录/函数修改不影响已存 record；`quotedTotalCents = pricing.totalCents`；`createdAtDay=today`；`history` 首项 `{at:today,from:'new',to:'reserved'}`；`tools` 每行工具/日期已快照。记录至少带 `window:{from,to}` 或等价保留顶层预订范围、`toolIds`、`toolNames`、`careIds`（去重的已选 care 类别或逐项快照均可，核心是持久化明细）及 `careItems`（至少 id/toolId/days/feeCents/amountCents），**以后编辑 config/改价/删除工具、重开服务都不得改变该已订价格与明细**。`viewLoan` 增加 `toolIds/toolNames/tools（工具行） / careItems / pricingVersion / schema / points`；旧 `toolId/toolName/from/to/nights` 保留：若多个工具共享窗口，取首工具的 `toolId/toolName`、窗口 `from/to`、`nights=windowDays`，并在 `toolIds/toolNames/tools` 给出全部。
- **积分落账（创建）**：若实际 `pointsRedeemed>0`，立即从 `rewards.balances[memberId]` 扣减，向 `rewards.settlements` 追加 `{atDay,loanId,memberId,type:'redeem',points:-redeemed,balanceAfter}`；若 0 则无变化。记录 `points.requested/redeemed/redeemCents/toEarn(即 pointsEarned)/earned(创建时 0)/accrued(false)/balanceBefore/balanceAfterReservation`。校验失败不扣分、不写记录、不写账本、不写盘；旧 v1.4 创建不涉及积分。
- **持久化**：任何写入落盘在 `dataDir/desk.json`。只有首次创建/成功写入新单后，文档从 `schemaVersion:1` 变为 `2`（迁移），保留 `migration:{from:1,to:2,legacyLoansPreserved:<v1 loan count>,atDay}`（或等价元数据）。**首次打开已有 v1 文件/新种子时文件应保持合法 schema1，不强制立刻迁移**；但任何首次成功 v2 写入之前必须迁移。迁移不得改冻结旧 loan 任何报价字段/历史，也不得删除旧 loan；`LY-1000..LY-1006` 7 笔在迁移后仍存在，各自 `totalLabel/quotedTotalCents/pricing` 原样；`pricingVersion` 对旧记录显示 `'1.4'`；`legacy:true` 可加。旧字段（如 `schema:1`）保留。`state.rewards = {ledgerVersion:1, balances:{}, settlements:[]}` 新开。迁移后旧 loan id 和后续新 id 不冲突。配置文件 seed 不能被改写。`desk.json` 结构损坏继续 `E_STORE_CORRUPT`，未知 schemaVersion `E_STORE_VERSION`（保持旧测）。

### 2.4 积分与生命周期

- 新接口 `rewards.get {memberId?}` → `{ledgerVersion:1, balances:<memberId→非负整分>, balance:<指定memberId余额或0>, settlements:[...], earnPercent:1, redeemUnitCents:1, maxRedeemPercent:50}`。注意 earnPercent 是旧展示字段，实际赚分 `floor(实收租金分/100)`，不是租金的 1%。`desk.bootstrap` 返回相同 `rewards`（及兼容别名 `loyalty`），另 `policy:{schemaVersion:2,careBilling:'per_day',wholeLoanCare:['latewaiver'],rewards:{...},...}`，`schemaVersion:2`（API contract 版本，不要求文件已迁移）；bootstrap 不得创建 rewards 空壳到 v1 盘中（不写）。`borrowers` 不新增假余额。
- `loan.transition {loanId,to}`：
  - 旧状态机不变：reserved→checked_out / cancelled；checked_out→returned / cancelled；returned/cancelled 终点不可再动。**v2.0 checked_out→cancelled 禁止**（`E_STATE_TRANSITION`）。旧 v1.4 记录(含 checked_out 的 LY-1000)→cancelled 仍允许以保旧行为。
  - `to:'checked_out'`：`today<from` → `E_TOO_EARLY`；v2.0 若 `today>=to`（已过可租期）→ `E_TOO_LATE`；成功记 `history`。对 v2.0 新 loan（schema 2）首次取货且未 accrued：`earned=toEarn`，`balances[memberId] += earned`，追加 `settlements` `{atDay,loanId,memberId,type:'earn',points:earned,balanceAfter}`（即使 earned 0，不要求 settlement；accrued 置 true）。二次取货因状态机失败，不重复发分。重开/复制服务状态仍只发一次。旧 v1 记录不赚分。`to:'returned'` 不再加/扣分，押金不变（仍为已报总价一部分，不自动退款/重算；本题不建模退款）。
  - 取消 **reserved** 的 v2 含抵用分：`balance += points.redeemed`，追加 `{type:'refund',points:+redeemed,balanceAfter}`，标记 `points.redeemedRestored=true`（后续重开/重复取消不重复退）。取消不含抵扣时不写无用 settlement。已 checked_out 的 v2 不能取消（所以不存在退已消费抵扣）。历史金额保持原样（取消不改记录 `quotedTotalCents`）。
- `board.get`：`today,horizonEnd,counts,cards,availability,rewards` 等。counts 按 loan.state 计数，`open=checkedOut+reserved`，取消/归还不 open。`cards` 含新旧全部，按 id 升序。`availability` 8 工具，`heldByToday` 是所有 OPEN 且某个工具行/范围含 today（`from<=today<to`）的 loan id 去重升序；篮子某工具只在其行日期覆盖 today 时 held，若篮子工具日期较短，仅覆盖今天的那行 held。`availability.check {toolId,from,to}` 仍对旧/新 loan 的每个工具行正确检查（旧的日期/工具验证不变，错误 E_TOOL/E_VALIDATION/E_RANGE），返回 `available` 和 `conflicts:[{loanId,state,memberId,toolId,from,to}]`（升序）。**迁移/重载/UI 刷新后的可用性也必须按篮子多工具检查**，不能只看 loan.toolId。

### 2.5 UI / Electron（界面契约）

- 保留 `window.lanternyard.desk.dispatch(method,payload)` → `Promise<{ok:true,data}|{ok:false,error:{code,message,details}}>`；preload 仅暴露该窄 API 与 `formatMoney`（不能把 `ipcRenderer`/`fs`/`child_process` 放进 renderer，`nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true`）。main 只能接收 `lanternyard:desk` IPC channel；未知 method 走 E_METHOD。不要添加任何外部网络加载。页面 `Content-Security-Policy` 无内联脚本/内联 style/远程资源；所有文本经 HTML escape。
- **页头**：仍 `Lanternyard Tool Library`，desk 日期（Mar 2, 2026 或 ISO）、分支、Offline desktop。政策 pill 必须随 bootstrap `policy.careBilling` 显示按日（例如文本含 `per day`），旧 v1.4 服务端（不返回 policy）时显示旧 `per loan` 并不崩溃。默认单工具面板：Borrower、Tool、Pickup/Return day、Deposit（standard/none）、care 多选、Community 勾选、积分输入、按钮 `Review & reserve`、`Refresh price`。默认可选值不强制但报价应与所选一致（starter 默认 BR-02 TL-06 3 晚）。每张 care 行展示 per-day/per-tool 或 whole-loan（旧服务只 flat）。选中工具标准押金文案应反映目录（TL-06 $22.00，不是旧硬编码 $50）。
- 新页签按钮：`Single tool` 与 `Basket · several tools`（无障碍 tab 属性可选，但点击后可达）。篮子面板能选至少两个工具（如 Tool A/Tool B 或增减行）、共享起止日期、共用 care 多选、Community、积分输入并显示合计。**篮子选项变动（切换第二工具/加 care/勾 program/改积分/改日期）必须重新调用主进程 `quote.preview` 并刷新所有金额**，不能把前一个工具/账单页的报价留在 DOM。保留并显示逐工具/逐 care 明细（至少总租金、总 care、押金、总额、抵扣行/积分 earning 与可用余额）。取消/增加 care 要同步；返回 single 后同样同步。数字千分位/`$x.xx` 格式可选但总额必须是美元两位小数且文本与主服务一致，`−`/`-` 可选。
- **可用余额显示** borrower 切换时刷新（读 `rewards.get`/bootstrap.rewards）。BR-02 默认 0 pts；完成一单赚分并取货后 UI 立刻显示（如 `104 pts`）重开/刷新浏览器仍显示。积分输入可键入数字（`input[type=number]` 或 text），用该数字调用服务；超过余额的错误必须显示给用户，`Review & reserve` 禁用（或点击后显示错误且不创建）。
- **保留行为**：点击 `Review & reserve` 成功 → 新 loan 卡片出现在 ledger（`LY-1007` 及总额、工具、日期、状态）、counts open/ reserved 增、shelf 对应工具在窗口覆盖 today 时只改变对应工具、notice 显示成功包含 loanId 或总额；失败 → 显示错误（代码或 message，含 `E_BORROWER_VERIFICATION`/`E_TOOL_UNAVAILABLE`/`E_BORROWER_LIMIT`/`E_POINTS` 等），board 不变；刷新后保留。重复点击不应双创建。较窄桌面 1120px 保持可用（右列不遮盖按钮），不要求移动原生。`prefers-reduced-motion` 支持。
- 前端可做防御性显示；但 verifier 的**黑盒 DOM 测试**会以真实 Chromium 加载 `renderer/index.html`，用 `window.lanternyard` stub 把同一 window 的 `desk.dispatch` 响应递给你（等价真实 preload/IPC），检查上述可见文本/按钮/状态/刷新。因此 renderer 的纯 UI 逻辑必须完全走 `window.lanternyard.desk.dispatch`，不要直接 require Node 模块或绕过它读本地 state。
- **稳定 DOM 钩子（供自动化验收）**：除保留 `initial/renderer` 已有 id 外，新控件需带以下稳定钩子（可以额外加但不许改名）：页签 `#tab-single`、`#tab-basket`（可点击的 button，纯文字 Single tool / Basket · several tools）；篮子选择 `select#basket-tool`、`select#basket-tool-2`（“无第二件”选项 value 为空字符串）、`input#bfrom`、`input#bto`；积分输入 `input#pointsToRedeem`；政策胶囊 `#policy-pill`。报价区 `[data-testid="quote-total"]`（总额 `$X.XX`）、`[data-testid="rental"]`、`[data-testid="care-total"]`、`[data-testid="deposit"]`、`[data-testid="discount"]`（仅有折扣时显示，金额带 `$`，符号 `−`/`-` 均可）、`[data-testid="points-line"]`（仅抵用>0 时显示）、`[data-testid="earn-preview"]`（文本含 `N points`）、`[data-testid="points-after"]`（文本含剩余余额数字）、`[data-testid="points-badge"]`（文本含 `N pts`）。错误/成功通知 `#notice[role="alert"]` 可见，文本含错误 code 或新 loanId；错误码还要出现在 `[data-testid="notice-code"]`。每个账本卡片 `article[data-testid="loan-LY-100N"]` 带 `data-state`，内部有总额文本（可直接含 `$X.XX`）；卡片内动作按钮按可见文字 `Check out`、`Mark returned`、`Cancel reservation`。计数 `[data-testid="count-open"]`、`count-reserved`、`count-in-use`、`count-returned`、`count-cancelled` 的 strong 文本为数字；货架 `[data-testid="shelf-TL-0N"]` 带 `data-available="true|false"`。`document.documentElement[data-desk-ready="true"]` 表示首屏 bootstrap 与默认报价已渲染。按钮在不能提交时置 `disabled`（如未验证或报价无效）。
- true Electron 启动入口仍需 `electron/main.js` 正确 `app.whenReady → createMainDesk → installIpc → BrowserWindow.loadFile`，可由 verifier 在 Node 中以假 electron 模块调用其导出的 `start` 检查接线（无需真实 exe）。`src/host/api.js` 被 Node 测试直接 require；不要依赖只存在于 Electron 的全局。

## 3. 典型验收算例（示例，非全部）

日期均 2026-03-02 今天，之后 60 天内。

| 例 | 会员/请求 | 应得 |
|---|---|---|
| A | BR-02，v1.4 无版本：TL-06 03-12→03-15，careIds:['kit'] | 租金 2200×3=6600；无折扣；flat care 800；TL-06 押金 2200；总 **9600** = $96.00。旧版错得 12400 是 starter 的 TD-114 缺陷。 |
| B | BR-03，`pricingVersion:'2.0'`, TL-06 03-12→03-15, careIds:['kit'], deposit:'standard' | 租金 6600，无折扣，care 800×3=2400，押金 2200，总 **11200**，earn=66。 |
| C | BR-01，v1.4 无版本 TL-07 03-12→03-16, careIds:['pickup','kit'], program:true | 冻结旧纯 quote=10400−1040+1400+5000=**15760**；老 care 整笔 600、800。 |
| D | BR-02，v2 TL-07 03-02→03-06, deposit:'none', careIds:[] | 租金 2600×4=10400，earn **104**，total **10400**。reserved 时 earn=0 余额 0；checkout 后余额 104。 |
| E | 承 D 余额 104 后，BR-02，v2 TL-08 03-20→03-23, deposit:'none', careIds:['kit'], pointsToRedeem:104 | 租金 1400×3=4200，A=4200；抵 104 分券 $1.04→charge=4096；care 800×3=2400；押金 0；总 **6496**；earn=floor(4096/100)=**40**；创建后余额 0。 |
| F | 承 A? 无需余额：BR-04，v2 篮子 TL-02 + TL-04 03-16→03-19（3晚）, careIds:['kit','latewaiver'], program:true | TL-02 900×3=2700，TL-04 1900×3=5700；rent=8400；组织 5+program 5=10%：行折 270、570 → discount=840；A=7560；care kit 800×3×2=4800 + latewaiver 700×1=700 → care=5500；押金 5000+5000=10000；总额 7560+5500+10000=**23060**；earn=floor(7560/100)=**75**。 |
| G | BR-03，v2 TL-04 03-16→03-29（13晚）, careIds:['kit'] | 租金 1900×13=24700；care 800×13=10400；押金 5000；总 **40100**；earn=247。 |
| H | BR-02，v2 TL-06 03-12→03-15, careIds:['kit'], pointsToRedeem:33（余额0） | `E_POINTS`，不创建、不扣分。 |
| I | BR-02，v2 TL-06 03-12→03-15, careIds:['kit'], pointsToRedeem:50, 假设纯 quote 入参 pointsBalance:100 | A=6600；cap=floor(3300)=3300；redeem=50 分；charge=6550；care 2400；押金2200；total=11150；earn=floor(6550/100)=65。 |
| J | BR-02，v2 TL-06 03-12→03-15, careIds:['kit'], pointsToRedeem:4000, pointsBalance:9000（纯） | cap=3300 → 实抵 3300（不超过余额，也不超过 rental 50%），charge=3300，earn=33，total=3300+2400+2200=7900；实际从账本扣 3300。 |
| K | 任何，v2 TL-02 03-16→03-30（14晚）careIds:['cleaning'] → care 900×14=12600 可；15晚（03-31结束）→ 超 care maxDays 14 → `E_CARE`。 |  |

> 提示：上表是**行为规格**，实际 verifier 包含更多边界；不要只硬编码这些例。实现必须能泛化（任意工具组合、任意合法日期、任意会员）。

## 4. 交付与验收标准（验收包）

你得到初始工程后，提交改好的 workspace（`initial/` 的原结构），不要改旧回归文件、seed 或删除旧模块。验收由独立 verifier 黑盒运行：

- `verifier/verify.js <candidate-workspace> [--json <path>] [--log-dir <dir>]`（在 ENVIRONMENT.md 给出真实命令/路径；从包根运行）。
- 它真实运行 Node22.22.1 `node --test verifier/tests/*.test.mjs` 并用 Node 起一个本地静态 server 与**真实 Chromium**（Playwright 驱动，见 verifier README）加载渲染器、截图、交互；**不依赖 Electron.exe**（本机已知 exe 崩溃）；Electron main/preload 接线通过导出的纯 Node 可测函数验证，并如实披露这一局限。
- 报告写 `reports/<name>.json` 与 `logs/<name>.log`；参考解、另一不同正确实现通过；starter 和不完整/回归/规避负例不通过（详见 verifier/REPORT.md 实测表）。
- 评分（详见 PLAYTEST_RUBRIC.md）：旧回归必须全过、新功能/数据/持久化/UI 必须全部通过才算 PASS；任何任务组缺失/错误为 FAIL，不给规避型分数。
- 不要求 Electron 打包、没有窗口截图依赖 exe、无需 npm install 或联网；不得引入真实个人数据/密钥。

## 5. 非目标

不做联网同步、多用户并发冲突解决、支付网关、真实利息/滞纳金计算、押金退款流程、可配置目录 UI、i18n、原生打包安装器；未实现以上不属于缺陷。不要求兼容 v1.4 以外 schema。不要把题干中举例的接口字段当作需要隐藏的内部实现细节：内部结构由你设计，但 verifier 按本契约的公共字段和可见行为校验。

---

**题面来源/授权**：本文件、starter 的 `src/` 与两种实现、verifier、截图均为本单原创，MIT 许可（见 RIGHTS.md）；参考实现与替代实现用独立架构（见 CHANGES.md）。
