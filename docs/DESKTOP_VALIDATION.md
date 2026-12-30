# Windows 桌面原型验收

本次环境为 Windows 11 x64、WebView2 159、Tauri 2.13.1、Rust 和 Cargo 1.101.0（stable MSVC）。使用隔离的 WebView2 用户数据目录和合成数据。保留原有 IndexedDB 数据库、浏览器开发入口和业务界面。

## 复验路径与结果

1. 用 `npm run desktop:dev` 启动。最小化、最大化、还原、改变尺寸及关闭正常。1280 × 800 验证主题和侧栏，跟随系统模式通过模拟色彩偏好验证。676 × 943 验证移动导航，404 × 783 逐一打开主页和五个模块，未发现横向溢出、白屏或页面异常。
2. 关闭开发窗口并核对 1420 端口不再监听。运行 `npm run desktop:build`，直接启动 `src-tauri/target/release/project-orbit.exe`。WebView2 模拟断网后刷新，检查本地资源和以下操作。重启使用相同的隔离配置。
3. 复现收藏外链无响应后，给主窗口增加新窗口处理。用本机临时 HTTP 页面复测，确认请求来自独立的 Edge 进程且未携带来源地址，应用仍在收藏页。用 `cargo test --manifest-path src-tauri/Cargo.toml` 验证 URL 筛选。

| 模块 | 已验证路径 |
| --- | --- |
| Tasks | 创建、编辑、移入回收站、永久删除合成任务。新建每日任务，重启后提醒设置仍在。模拟页面时间到截止前 50 分钟，通知中心出现提前一小时的提醒。 |
| Library | 导入和预览 57,600 字节重复文本，gzip 载荷 202 字节。下载原件并核对字节。模拟缺少保存选择器，走 ZIP 下载回退路径，在独立空库恢复。重启后再次预览和下载，与原件逐字节一致。 |
| Canvas | 新建画布、鼠标绘制两笔、全选编组、放大到 125%。重新打开核对两个笔迹、一个组及缩放。下载回退路径导出 PNG 并检查文件头。 |
| Bookmarks | 新建两条合成收藏，批量移动至新建目录，打开本机测试链接。 |
| Laboratory | 生成并下载含中文、日文及表情的二维码，重新导入 PNG 后识别原文。计算 2+3×4，格式化 JSON，处理 PNG，生成单页 PDF，绘制二次函数。 |

## 网页回归

最终使用下方配套 Chromium 执行完整串行 `npm test`（含 TypeScript 与 Vite 构建），670 项通过，0 失败、0 取消、0 跳过。Rust 格式检查、单元测试及离线 Release 构建通过。最终 WebView2 在隔离配置中复测了 320 像素预览、任务草稿和回收站、周期设置、画布编组及 PNG 导出、查找替换和实验室工具，未捕获页面或控制台错误。

首次使用本机 Edge 159 并发运行 141 个文件，670 项中有 10 项失败。5,000 条收藏导入串行复测通过。对其余 9 项，从桌面化前的 `75aa09187974feb94100c64fb55a213cae73869f` 提取网页源码、配置和原始测试，在独立目录重建并运行。Edge 同样失败 9 项，Playwright 1.66.1 配套的 Chromium Headless Shell 161.0.8219.4 失败 3 项。未发现由 Tauri 引入的失败。

| 位置 | 根因与处理 |
| --- | --- |
| Tasks 跨标签恢复 | 点击移入回收站后立即重载，事务尚未提交，重载后记录的 `deletedAt` 仍为空。增加另一标签的可见性、删除时间和完成时间断言，确认写入后再重载。保留旧确认框的防误删检查。 |
| Tasks 弹窗 | 创建弹窗继承导航抽屉的滑入动画，初始左边界为负。取消该弹窗的滑动，保留原有遮罩和草稿检查。 |
| Canvas 编组 | 取消框选也启动了拖动结束后的 400 毫秒双击拦截。取消操作不再更新该时间戳，已提交拖动仍有保护。 |
| Canvas 透明度、Laboratory 三维曲面 | Edge 默认渲染下 SVG 与 PNG 透明度为 127 和 128。曲面尺寸、三角形和相机参数相同，像素摘要会在重复读取后变化。仅在临时 Edge 进程中切换软件渲染，两项均通过。保留逐像素值和摘要的精确比较。 |
| Bookmarks 新标签 | 无项目代码的离线静态链接也能复现。Edge 左键命中模拟路由，中键打开内部错误页，未命中路由。配套 Chromium 两次均命中。没有放宽来源、父窗口或访问次数检查。 |
| Laboratory 二维码 3 项 | Edge 打开只含静态标题的本机页面时也会尝试请求 `me.kis.v2.scr.kaspersky-labs.com`，触发禁止外部请求的断言。相同页面在配套 Chromium 下没有外部请求。未更改安全软件或加入例外。 |

修复后，前三项在本机默认 Edge 也通过。其余六项为环境差异，不能据此推断默认 Edge 已全部通过。配套 Chromium 独立复验 9 项均通过。桌面运行仍用 WebView2。

完整套件另暴露两处问题。320 像素宽的资料库模态预览在入场时超出视口，改为只淡入，桌面非模态侧栏保留原动画。查找替换用例在载入 9,000 行原文后重复预览时，增删操作按钮和反馈节点触发耗时的样式重算。改为保持节点稳定并切换可见性。保留 12 秒交互超时、Worker 的 2.5 秒硬超时、过期结果拒绝及原文完整性断言。

### 复验环境

在新的 PowerShell 会话中使用仓库已有的 `ORBIT_TEST_BROWSER_PATH` 选项。首次需要下载配套测试浏览器。以下设置只作用于当前进程，关闭终端后失效。测试清单、顺序和断言仍由 `npm test` 管理。

```powershell
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $PWD 'src-tauri\target\qa-browsers'
node node_modules/playwright-core/cli.js install chromium --only-shell
if ($LASTEXITCODE) { throw '测试浏览器准备失败' }
$shells = @(Get-ChildItem $env:PLAYWRIGHT_BROWSERS_PATH -Recurse -Filter chrome-headless-shell.exe)
if ($shells.Count -ne 1) { throw '请核实匹配的 Chromium 版本' }
$env:ORBIT_TEST_BROWSER_PATH = $shells[0].FullName
npm.cmd test
```

## 范围限制

测试使用进程启动及 WebView2 网络模拟，未物理断开系统网络，未实测资源管理器鼠标双击。系统另存为流程停在选择位置，未确认原生流式写入。未验证系统级通知、所有工具边界情况、其他默认浏览器和分发安装包。网页测试独立运行，桌面抽查不能替代网页回归。
