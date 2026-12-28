# RIGHTS — 原创、许可与第三方归属

## 1. 本包内容的来源与许可

- 订单 **19739** 的全部内容——`PROBLEM.md` 题面与验收契约、`initial/` starter 代码与种子、`solution/workspace/` 参考实现、`variants/` 替代实现与三个负例、`verifier/` 测试与判分器、`renders/` 及 `verifier/reports/renders/` 截图、所有文档——均为**本单作者原创的虚构教学素材**，由本单作者从零撰写/生成，不来自任何外部客户、真实公司、第三方仓库或付费闭源模板。
- 许可：**MIT License**（允许使用、复制、修改、合并、发布、分发、再许可和/或销售，需保留版权与许可声明；按“现状”提供，无担保）。著作权归本单作者（fictional training order 19739）所有；本包不附个人真实姓名、联系方式、地址、证件号、密钥或 token。
- 数据全部为虚构：借阅人 `BR-01 Alder Mews Cooperative` … `BR-05 Priya Masood`、工具 `TL-01..TL-08`、历史贷款 `LY-1000..LY-1006` 与所有金额/日期均为演示数据；营业日固定为 2026-03-02。不存在真实个人数据、真实借贷或真实支付。
- 本包不含任何凭证、cookie、token、私钥、`.env` 或真实平台 API 调用。收尾过程中没有调用 ClawHunt / GitHub / 飞书，没有读取 token，也没有修改其它订单目录。

## 2. 代码与测试的原创关系（如实说明）

- `solution/workspace` 的 v1.4 内核来自本单的 `initial/` starter（同一作者）；v2.0 新功能、积分、迁移、UI 等由本单作者实现。
- `verifier/tests/contract.test.cjs`（24 条）与 `ui.chromium.test.cjs`（6 条）是按 `PROBLEM.md` 的黑盒契约独立编写的验收断言，不 require 候选的内部定价细节（只 require 公共 `src/host/api.js` 与 `pricing.js` 的 `quote`）。
- `variants/alternative/workspace` 是**同一作者**基于同一规格做的第二版 v2 计价引擎（独立模块 + 行优先 map/reduce 管线）；它复用了同一题的校验规则、service 与 renderer 壳，属于**部分独立**的替代实现，不是外部第三方独立实现。详见 CHANGES §B1。
- 三个负例是 reference 的受控定向退化（每例只注入一个明确 bug），目的是证明 verifier 能区分“看起来像完成”的错误实现；详见 CHANGES §B2–B4。

## 3. 第三方运行时（不随包分发）

以下工具仅在本机作为运行时使用，**其二进制、源码与依赖都不在本交付 zip 中**，各自的版权与许可归各自项目：

| 工具 | 用途 | 许可/归属（常识性说明，非法律意见） |
|---|---|---|
| Node.js（本机 v22.22.1） | 运行候选主进程/测试；真实子进程 | Node.js 项目，MIT 风格许可 |
| Playwright / playwright-core（宿主全局 1.58.2） | 驱动 Chromium 的自动化库，仅 verifier 使用 | Microsoft，Apache-2.0 |
| Chromium（本机 151.0.7922.34） | 真实渲染/交互/截图的浏览器引擎 | Chromium 项目，BSD 等开源许可 |
| Python 3.7.7（标准库） | `verifier/verify.py` 运行器 | PSF License |
| Electron 运行时（本机试验，**未随包分发、未成功启动**） | 仅尝试启动并如实记录崩溃；验收不依赖它 | OpenJS Foundation / MIT |

- 交付包没有复制任何第三方源代码、没有 `node_modules/`、没有缓存、没有 Electron 二进制。候选 `package.json` 零 runtime dependencies；无需 `npm install` 或联网。
- 截图是由 Playwright 驱动的真实 Chromium 对候选自己原创的 HTML/CSS 渲染结果；未使用第三方图片、字体文件或图标包（界面使用系统字体 + 原创建模/CSS 图形）。

## 4. 引用与再分发

- 再分发本包时请保留本文件与原始 `PROBLEM.md` 的“原创虚构教学项目”声明，不要把它包装成真实客户交付或真实 Electron 桌面实测（参见 ENVIRONMENT §3 的限制口径）。
- 若要引用实测结果，请连同环境与限制一起引用：**Node 22.22.1 + Playwright 真实 Chromium 151（headless）验证；Electron.exe 本机崩溃，未做真 Electron 窗口实测。**
