# verifier — Lanternyard 19739 验收器

从包根 `19739/` 运行（Node 22.x 在 PATH；Playwright-core + Chromium 为宿主工具，不随包分发）：

```powershell
python verifier\verify.py <candidate-workspace> [--json <report.json>] [--log-dir <dir>] [--name <label>] [--renders-dir <dir>] [--skip-probe]
node verifier\verify.js  <candidate-workspace> [同样的参数]     # 薄封装，等价
```

- 例：`python verifier\verify.py solution\workspace --name solution`
- 候选省略时默认当前目录（方便把某个 workspace 单独拷出与 `verifier/` 同级后 `npm run verifier`；本包内 `solution/workspace` 嵌套两层，原 starter `package.json` 的 `../verifier` 从那里不成立，请在包根用上面的命令）。
- 退出码 0 PASS / 1 FAIL / 2 运行器或路径错误。
- 默认输出：`reports/<name>.json`、`logs/<name>.log` + 分项日志、`renders/<name>/*.png`（均相对 `verifier/`）。

目录：

| 文件 | 作用 |
|---|---|
| `verify.py` | 统一判分：冻结文件 SHA-256 完整性门 + legacy baseline 13 + contract 24 + Chromium UI 6 + Chromium 探针；解析 TAP、写 JSON/日志；要求条数不少于下限，空跑/少跑不算 PASS |
| `verify.js` | Node 薄启动器，`spawnSync(python, [verify.py, ...argv])`、透传退出码 |
| `tests/contract.test.cjs` | 24 条按 PROBLEM 黑盒契约编写的 Node 22 断言（只经候选公共 `src/host/api.js` 与 `pricing.js` 的 `quote`） |
| `tests/ui.chromium.test.cjs` | 6 条真实 Playwright Chromium UI：boot/CSP、single v2、basket 刷新、basket 保留/积分/重开/取消、货架、1120/390 响应式 + 假 electron 接线 |
| `tests/_runtime.cjs` | Playwright 启动（自动找 playwright-core/Chromium）、每候选临时 dataDir、`window.lanternyard` 窄桥（`page.exposeFunction` 直接调候选 Node `dispatch`）、截图辅助 |
| `reports/` | 本轮 6 份实测 JSON、logs、renders（证据） |
| `REPORT.md` | 结果表、失败测试名、覆盖映射、测试校准记录、局限 |

**限制**：UI 用真实 Chromium 151（headless，Playwright 驱动）加载 `renderer/index.html`，**不是 Electron.exe**；本机 Electron.exe 启动崩溃（EXCEPTION_ACCESS_VIOLATION），electron 接线仅用假 electron 模块检查导出与安全选项。详见 `../ENVIRONMENT.md` §3 与 `REPORT.md` §6。**不得把本验收写成“真 Electron 桌面实测通过”。**

环境/命令/计数口径的更多细节见 `../ENVIRONMENT.md`、`../PLAYTEST_RUBRIC.md`、`../CHANGES.md`。
