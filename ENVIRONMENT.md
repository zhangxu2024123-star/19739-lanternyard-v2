# ENVIRONMENT — 实测环境、复现与局限

本文件记录**本次收尾实际运行**所用环境与命令。所有数字来自 `verifier/reports/*.json` 与 `verifier/reports/logs/`，没有引述或伪造。

## 1. 主机与版本

| 项 | 实测值 |
|---|---|
| OS | Windows 10.0.19041（`platform.platform()` → `Windows-10-10.0.19041-SP0`） |
| Shell | Windows PowerShell 5.1（本文件命令按 `cmd`/PowerShell 均可运行） |
| Node.js | **v22.22.1**，`C:\Program Files\nodejs\node.exe`（`node --version` 实测） |
| npm | 10.9.4 |
| Python | 3.7.7（`C:\Users\ZhangXu\AppData\Local\Programs\Python\Python37\python.exe`；`verify.py` 只用标准库，3.7+ 可运行） |
| Playwright-core | **1.58.2**，`D:/vueTemp/node/node_global/node_modules/openclaw/node_modules/playwright-core`（宿主全局工具，**不在交付包内**） |
| Chromium | **151.0.7922.34**，`C:\Users\ZhangXu\AppData\Local\ms-playwright\chromium-1234\chrome-win64\chrome.exe`（Playwright 驱动，headless） |
| Chromium UA | `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/151.0.0.0 Safari/537.36` |
| 候选运行时依赖 | 零；候选 `package.json` 无 dependencies，无需 `npm install` |
| 网络 | 未使用；UI 测试会把一切 `http(s)` 请求 abort 并断言列表为空 |

Chromium 版本/路径、Playwright 版本、Node 版本、Python 版本都写入了每份报告 JSON 的 `browser`、`playwright`、`node`、`python` 字段，并保存在 `logs/<name>.chromium-probe.log`。

## 2. 实际跑的命令

在包根 `19739/` 下：

```powershell
python verifier\verify.py initial --name initial
python verifier\verify.py solution\workspace --name solution
python verifier\verify.py variants\alternative\workspace --name alternative
python verifier\verify.py variants\negative_legacy_reprice\workspace --name negative_legacy_reprice
python verifier\verify.py variants\negative_migration_drops_points\workspace --name negative_migration_drops_points
python verifier\verify.py variants\negative_stale_ui\workspace --name negative_stale_ui
```

`verify.py` 对每个候选实际启动子进程（不是模拟 TAP）：

1. `cwd=<candidate>`：`node --test test/legacy_baseline.test.js` → 冻结旧回归 13 条。
2. `cwd=19739/`：`LANTERNYARD_WS=<candidate> node --test verifier/tests/contract.test.cjs` → 24 条黑盒契约（Node 22）。
3. `cwd=19739/`：`LANTERNYARD_WS=<candidate> LANTERNYARD_RENDERS=verifier/reports/renders/<name> node --test verifier/tests/ui.chromium.test.cjs` → 6 条真实 Chromium UI。
4. 额外：用 `verifier/tests/_runtime.cjs` 的 `launchBrowser()` 探针再启一次真实 Chromium，记录版本（`logs/<name>.chromium-probe.log`）。
5. 完整性：对候选的 `test/legacy_baseline.test.js` 和 `src/data/seed-v1.json` 计算 SHA-256，与 starter 冻结值比较。

Node 薄启动器 `node verifier/verify.js <...>` 也实测跑过 solution，输出 PASS、退出码 0；它只 `spawnSync(python, [verify.py, ...args])`。

另外单独运行并保存原始日志：

```powershell
cd initial;              npm test    # 实测 13/13 pass, exit 0 → reports/logs/npm_test_initial.log
cd solution\workspace;   npm test    # 实测 13/13 pass, exit 0 → reports/logs/npm_test_solution.log
cd initial;              node --test test/helpers.js test/legacy_baseline.test.js   # 14/14 → legacy_both_files_initial.log
cd solution\workspace;   node --test test/helpers.js test/legacy_baseline.test.js   # 14/14 → legacy_both_files_solution.log
```

## 3. Electron.exe 崩溃与“非真 Electron”披露

**本机 Electron.exe 启动崩溃，未完成真实 Electron 窗口实测。** 这是本轮验证最重要的局限，必须向买家和下游读者明确：

- 造题/收尾阶段对共享目录 `b2_20261228_am/_runtime/` 中的 Electron 运行时（`electron-21.4.4-win32-x64`、`electron-28.3.3-win32-x64`、`electron-45.8.2-win32-x64`）做过启动尝试；日志 `_runtime/smoke/e3.log` 记录 `Received fatal exception EXCEPTION_ACCESS_VIOLATION`，进程在 `app.whenReady` 之前就崩；其它尝试没有产生可用的 ready 页面（`e4.log`/`e5.log` 为空，`stderr2.log` 显示 21.4.4 包装器不接受 Chromium 参数）。**因此不存在本单的真 Electron 窗口截图或真 Electron IPC 实测。**
- 本单**不运行 `electron .` / Electron.exe 作为验收步骤**，也不在文档中声称“Electron 桌面实测通过”。
- 替代验证的两层：
  1. **真实 Node 22.22.1** 加载候选 `src/host/api.js` / `src/main/*`，全部契约、迁移、积分、持久化、冻结旧回归都在真 Node 上执行。
  2. **真实 Playwright 驱动的 Chromium 151（headless）** 用 `file://` 加载候选 `renderer/index.html`（保留严格 CSP），通过 `page.exposeFunction('__deskInvoke')` 把候选自己的 Node `desk.dispatch(method,payload)` 结果桥接为 `window.lanternyard.desk.dispatch`（与 preload 的窄 API 同形：`{ ok:true,data } | { ok:false,error:{code,message,details} }`）。页面内没有 `require`/`process`，网络被拦截且断言无外发。截图是这条真实 Chromium 路径产出的 PNG（见 `verifier/reports/renders/` 与 `renders/reference/`）。
- **Electron 接线只做静态/导出函数级检查**（`ui.chromium.test.cjs` 第 6 条）：在 Node 里用假 `electron` 模块注入 `app`/`BrowserWindow`/`ipcMain`/`contextBridge`/`ipcRenderer`，require `electron/main.js` 断言导出 `handleDeskRequest/createMainDesk/installIpc/start`，调用这些函数检查 `desk.bootstrap` 经 `lanternyard:desk` IPC handler 正确返回、`start()` 创建 1 个 `BrowserWindow` 且 `webPreferences` 为 `contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true`、`loadFile` 指向 `renderer/index.html`；再加载 `preload.js` 断言只 expose 一个 `lanternyard`，仅含 `desk.dispatch`/`formatMoney`，不含 `ipcRenderer/process/require`。**这证明“代码接线与安全选项”，不证明真 Electron 可启动或真窗口视觉。**

**结论口径**：本单是“Node 22.22.1 + Playwright 真实 Chromium 151 验证通过（验证的是桌面端代码与渲染器）”，不是“Electron.exe 实测通过”。任何对外说明请保留这句话。

## 4. 截图与渲染路径

- 本轮统一 verifier 为每个候选写 `verifier/reports/renders/<name>/`：solution 与 alternative 各 10 张（01 boot、02 single v2 quote、03 reserved、04 points error、05 basket priced、06 checkout points、06b reopened after checkout、07 shelf、08 1120 窄桌面、09 390 窄屏）；负例与 starter 只有失败前已到达的截图（例如 starter 只有 01 boot 一张；stale_ui 没有 05/06/06b）。
- 造题阶段另有 `renders/reference/`（10 张：含 boot、single、basket 等，中英文件名混合）与 `renders/baseline/`（1 张），是先前真实 Chromium 跑出的历史素材，保留原样；其中 `renders/reference/01_single_default.png` 等与 reports/renders 个别像素差异（不同批次时间/字体抗锯齿）不影响证据，统一以 `verifier/reports/renders/<name>/` 为准。
- UI 截图视口：默认 1440×1000、DPR1、浅色、locale en-US、timezone UTC；另有 1120×900 与 390×844（DPR2）窄屏检查。

## 5. 旧回归计数口径（13/13 与 14/14 都是真的）

- 冻结文件 `test/legacy_baseline.test.js` 内含 **13 条**验收测试。直接 `node --test test/legacy_baseline.test.js`（verify.py 的 legacy 组）得 `# tests 13 / # pass 13`。
- 题面 §0 写的“13 旧测 + 1 test-file wrapper”来自把 **`test/helpers.js` 也作为测试文件**一起交给 Node 的记法：`node --test test/helpers.js test/legacy_baseline.test.js` 在 Node 22.22.1 下把 helpers.js 记为一个通过的“文件级测试”，总数 **14/14**。本次已重跑并保留 `verifier/reports/logs/legacy_both_files_initial.log`、`legacy_both_files_solution.log`（均 14/14 pass, exit 0）。先前遗留的 `logs/initial_node_test.tap` 也是这个 14 项口径，已复制为 `verifier/reports/logs/initial_node_test.preexisting.tap`。
- 用 `npm test`（脚本 `node --test test/*.test.js`，npm 10.9.4 在 Windows 下由 Node 展开）本轮得到 **13/13**（`npm_test_initial.log`、`npm_test_solution.log`，均 exit 0）。**没有**任何一次是红灯或伪造。
- 判定时 verify.py 用的是 13 条那组（另加 SHA-256 保证旧回归文件与种子没被改）。无论 13 还是 14 口径，starter 与参考解都是全绿。

## 6. 可移植性提示

- 换机器时设 `CHROME_EXE`/`PW_CORE`（或 `PW_CORE` 指向已安装 `playwright-core` 目录），或把 `CHROME_EXE` 指到已装 Chromium/Chrome；`_runtime.cjs` 还内置若干候选路径（`%LOCALAPPDATA%\ms-playwright\*`、系统 Chrome/Edge）。找不到浏览器会明确抛 `no usable Chromium found`，不会静默跳过 UI。
- verify.py 要求 Node 主版本为 22；找不到/版本不对会在报告里写明原因并 FAIL，不会假 PASS。
- `solution/workspace/package.json` 里的 `verifier` 脚本是 starter 原有的 `node ../verifier/verify.js`；由于本包把 candidate 放在 `solution/workspace` 两层深处，`../verifier` 相对的是 `solution/verifier`（不存在）。**在包根请用 `python verifier\verify.py solution\workspace` 或 `node verifier\verify.js solution\workspace`**；若把某个 workspace 拷到与 `verifier/` 同级再 `npm run verifier` 则原脚本可用（starter `initial/` 与 `verifier/` 就是同级，路径成立）。未改任何候选的 package.json 以保留原始交付形状。
