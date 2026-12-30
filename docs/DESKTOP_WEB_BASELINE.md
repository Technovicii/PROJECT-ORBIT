# Web 基线验证（Issue #75）

[返回桌面化准备](DESKTOP_READINESS.md) · 本页记录 **现有 Web 应用** 的验证，不是 Windows 客户端验收或数据迁移演练。

## 环境与复现

- 基线 `origin/main`：`75aa09187974feb94100c64fb55a213cae73869f`；从该提交创建本地 `docs/desktop-readiness` 分支。项目 V0.0.3。
- Debian GNU/Linux 13.7 (trixie)，Linux 6.18.64 x86_64；Node v24.24.0、npm 11.21.3、Chromium 158.0.8127.0（无头）。依锁文件安装的 Vite 8.4.5、TypeScript 7.1.2、playwright-core 1.66.1。
- 所有界面检查使用独立临时浏览器上下文/测试配置与仓库虚构样本。没有打开个人浏览器配置文件，没有从真实资料建库，未安装桌面工具链或新项目依赖。不能将无头 Linux Chromium 的结论外推到实体 Windows 设备。
- 命令在仓库根执行。下列浏览器路径以占位符代替执行机器的绝对路径；复测时替换为自己的兼容 Chromium **可执行文件**，不指向使用者的浏览器配置目录。已有 Edge 的环境可按现有测试的默认 `msedge` 通道运行（本次未使用）。命令来源：[package.json](../package.json) 的 `scripts.test`、`scripts.build`、`scripts.lint`。

```sh
git rev-parse HEAD origin/main
git status --short --branch
node --version
npm --version
npm ci --cache /tmp/orbit75-cache --no-audit --no-fund
ORBIT_TEST_BROWSER_PATH="/path/to/chromium" npm test
npm run lint
```

`npm test` 原样执行内置的 `npm run build && node --test --test-concurrency=1 …`，构建不重复计数。所有 141 个测试文件均由仓库脚本显式登记；单独的容量/性能专用脚本不计入此基线，不将历史专项验收冒充本次运行。

## 本次结果

| 检查 | 结果与边界 |
| --- | --- |
| 锁文件安装 | 成功，安装 71 个包。锁文件 SHA-256：`8c5ffd1eece8621508a420899ebc2fa82352d336cc04cd98e17e42cc1c090dfe`；安装不会替项目选择新版本。|
| 生产构建 | 成功，`tsc -b && vite build` 转换 2841 个模块。保留原有的体积警告及 [Canvas 存储](../src/canvas/storage.ts) 同时静态/动态引入的分包提示；并非无警告或桌面首次启动时间承诺。|
| 仓库测试 | **未全绿。** 完整原样执行一次，670 项中 **667 通过、3 失败**，0 取消、0 跳过、0 TODO，退出码 1，测试阶段约 16 分 54 秒。下列单文件复跑单独报告，不与此轮相加。|
| 额外的模块入口冒烟 | Vite dev 5/5、生产 preview 5/5；各自使用本地回环服务，在独立 1280 × 800 临时上下文进入首页并点击五张模块卡，等待下表控件出现；未捕获页面未处理异常。仅验证可进入，不等同于各模块全部功能通过。|
| `npm run lint` | 退出码 0：模块路径检查覆盖 491 个可执行源文件和 1703 个可解析相对引用；oxlint 报已有 React 警告 18 条，无报错。未修改业务代码消警。|

### 三项失败：如何复核、已知与未知

在相同的生产构建和 Chromium 下，使用测试自带的临时上下文与合成数据分别复跑原文件，未改业务逻辑、用例、断言、等待时间或启动参数：

```sh
ORBIT_TEST_BROWSER_PATH="/path/to/chromium" node --test --test-concurrency=1 tests/canvasV4GestureSafety.test.mjs
ORBIT_TEST_BROWSER_PATH="/path/to/chromium" node --test --test-concurrency=1 tests/tasks.test.mjs
```

| 原始故障点 | 最短操作路径及观察 | 复跑与影响边界 |
| --- | --- | --- |
| [Canvas 组内交互](../tests/canvasV4GestureSafety.test.mjs)，第 35 行 | 桌面尺寸 1440×900，合成卡车画布；靠边框选、Esc 后检查选区/视口，Shift 加选另一项，Ctrl+G 分组，再双击图片成员。前置回退及分组检查通过，但等待进入该组作用域 12 秒超时。 | 原文件 **0/1**，同处再现。独立观察中该图片节点属于新组、命中图片且收到了双击事件，组内编辑作用域仍未切换。影响：此序列不能确认双击可进入组；不是证实框选 Esc 本身失败，不代表 Windows 或其他组入口均失效。 |
| [Tasks 跨页恢复与撤销](../tests/tasks.test.mjs)，第 274 行 | 两标签页切换任务完成/撤销，把任务移入回收站、恢复、再次完成并移入回收站；重进 Tasks 后打开回收站。等待“永久删除”按钮 12 秒超时，未进入后续永久删除确认。 | 完整原文件复跑本项通过。**未稳定复现**；首轮未验证完该流程，不能据此推断误删、竞态的根因或断言所有设备安全。 |
| [Tasks 创建草稿/遮罩](../tests/tasks.test.mjs)，第 586 行 | 1440×800 新建任务，依次走取消按钮、关闭按钮、Esc，再走遮罩；测试要点击对话框左上方空白，先断言边界坐标 `r.x>2 && r.y>2`。该断言失败，尚未执行本次遮罩点击。 | 原文件 **17/18**，只有该断言再次失败。独立合成操作观察到一次表单边界为 x≈−114、y=16 CSS 像素，左上外侧点确实不在视口内；取消/关闭/Esc 的保留步骤可走通。影响：该基线不能为整条草稿/遮罩流程背书；**未观察到草稿因此丢失**。不能仅凭坐标断言将问题定性为数据错误，需区分窗口布局、过渡状态与测试选点。 |

**验收边界：** Web 可构建、入口可打开，但主线两项原样回归可重复失败，一项首轮失败后通过。根据 [ACP 1.0 的停止条件](DEVELOPMENT.md)，本轮未自动提交或推送。2026-12-28 所有者明确批准仅提交并推送文档 PR、保留失败记录且不合并；这是本次文档交付授权，不表示测试通过。这里记录主线已有用例结果，不在文档议题中修业务代码或更改测试以“转绿”；另行排查仍待决定。下次完整运行应重新报告，而非以单项重试替代全量结果。

### 如何复核 Web 入口和离线边界

从首页的模块卡（[PageContent.tsx](../src/pages/PageContent.tsx) / `PageContent`，模块标识见 [navigation.ts](../src/navigation.ts)）逐个进入。每次使用新的测试上下文。自动冒烟用 Vite 的 `createServer().listen()` / `preview()` 建立回环服务，用 Playwright 点击卡片并等待对应控件；人工可用现有 `npm run dev`、构建后 `npm run preview` 分别重复。

| 卡片 ID | 在已加载的页面等待 |
| --- | --- |
| `tasks` | 按钮「添加任务」 |
| `knowledge` | 按钮「添加资料」 |
| `canvas` | 标题「我的画布」 |
| `bookmarks` | 按钮「收藏中心更多」 |
| `laboratory` | 标题「工具实验室」 |

- 生产 [index.html](../index.html) 含初始化主题的内联脚本（读取 `orbit.theme`），构建输出从 `/assets/` 加载入口及样式，图标依赖根路径 `/orbit.svg`。[vite.config.ts](../vite.config.ts) 未配置桌面协议或其它 `base`。在原型中测试应用源、根路径、CSP 和动态加载，不要假设双击 HTML 就等同于 Web 服务或 WebView2。
- 本次产物包含 PDF.js 本地 Worker、168 个预定义字符映射（CMap）、14 个标准字体文件（PFB/TTF）及 JBIG2/OpenJPEG 两个 WASM 文件。资源路由见 [PDF 预览](../src/library/preview/PdfPreview.tsx) 和[实验室 PDF 读取](../src/laboratory/tools/pdf/reader.ts)。这是**构建产物清单**，不是 Windows 下所有字体、PDF、Worker 或 WASM 已加载成功的证明。
- [browserProfile.mjs](../tests/browserProfile.mjs) 的 `profile` 将部分浏览器场景置于离线并仅允许所列本地构建资源；[library.test.mjs](../tests/library.test.mjs) 中独立预览服务器和测试临时配置用于持久化往返。两类环境的目的不同，**不能据此承诺原 Web 首开断网、跨浏览器读取或跨应用延续权限**。

## 可复现的两项集成风险（仅测试端模拟，未改应用）

| 如何复现（本次在生产产物实测） | 观察到的结果 | 对下一阶段的要求 |
| --- | --- | --- |
| 将入口按仅有 `/app/` 前缀的本地静态资源处理；`/app/assets/…` 提供产物，根 `/assets/…` 不提供。用全新上下文访问 `/app/`。 | HTML 请求成功，主 JS/CSS 却请求 `/assets/index-…` 并得到 404，模块卡数为 0。现有 Vite 根部署的正向冒烟仍通过。 | 先明确打包后页面的协议、主机与资源根，再测懒加载、Worker、PDF 字体/CMap/WASM。**不是** Windows 桌面已白屏的结论。 |
| 独立测试配置内设置 `orbit.theme=light`，模拟系统深色；仅对首页响应添加 `Content-Security-Policy: script-src 'self'`，重载。 | 浏览器拦下内联主题启动脚本；首页任务模块卡仍由外部 JS 加载，存储值仍为 `light`，但根节点 `data-mode=system`、`data-theme=dark`。原因见 [ThemeProvider](../src/theme/ThemeProvider.tsx) 从根节点初始化。 | 桌面原型应在严格 CSP 下外置或精确授权启动脚本，再验证首次绘制及重开是否尊重主题；不要通过放宽整个脚本策略解决。未测试 Tauri 实际产出的策略。 |

## 仍待验证

未测试 Windows 10/11 实机、Microsoft Edge / WebView2、系统权限/凭据服务、原生文件选择器、中文系统 IME、通知和休眠唤醒、物理摄像头/压感、Windows DPI 125%/150%、桌面安装升级卸载、不同卷和断电故障。亦未测试 Android、Firefox 或 Safari；无桌面安装包、没有导入个人数据，也没有验证两端数据互通。桌面原型及迁移演练应独立记录实机系统、运行时版本、测试样本、失败步骤和数据保全结果。
