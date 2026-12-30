# Windows 桌面原型：选型、边界与准备清单

[准备度首页](DESKTOP_READINESS.md) · [模块数据审计](DESKTOP_DATA_AUDIT.md) · [迁移与回退](DESKTOP_MIGRATION.md)

**建议先做 Tauri 2 + WebView2 的空数据窗口原型，不建议现在切换日常使用。** 原型只回答「关闭 Vite、断开网络，五个模块还能否工作？」不回答旧数据是否已迁移。下文的 Rust 命令、SQLite、目录、安装包及窗口均是**候选设计**，未在 Windows 上实现或测量。当前版本仍是 Web V0.0.3。

## 1. 为何优先 Tauri，何时换 Electron

| 决策点 | Tauri 2（优先试） | Electron（对照） |
| --- | --- | --- |
| 前端复用 | Windows 使用系统 WebView2；开发时接 Vite，发行时嵌入构建后的静态文件。React 页面和浏览器纯逻辑不必移植到 Rust。 | 同一套页面在内置 Chromium 渲染；需要 Node 主进程、隔离 preload 与窄 IPC，不能在页面开启 Node 来省事。 |
| 开发与运行 | 构建需 Rust/MSVC/SDK；用户不需要编译工具链。Evergreen Runtime 可共享、独立更新；没有 Runtime 时须提供安装路径。 | 常规打包工作流主要是 Node/npm；若依赖原生模块仍可能需要编译/按 Electron ABI 重建。用户不须另装 Chromium、Node 或 WebView2。 |
| 空间 / 更新 | 可不随每个应用捆绑浏览器；小的是**应用增量**，不是「系统零占用」。离线安装器包含运行时后会变大。引入 Rust、原生协议与跨语言测试成本。 | 内置 Chromium、V8、Node 通常使发行包和每次分发更大；引擎版本统一，回归可针对固定组合，但维护者要及时升级整套运行时、重打包。无 ORBIT Windows 包体实测，不承诺节省多少。 |
| 兼容性与取舍 | WebView2 基于 Chromium，但不是 Edge 浏览器；下载、权限、窗口、焦点、新标签与设备策略可能不同。先测试 PDF/Worker/画布、剪贴板、离线安装。 | 也不是普通 Chrome，仍须测本地协议、权限与文件选择器。若受管设备无法提供可维护的 WebView2、关键流程在支持的 Runtime 上不能可靠工作，或团队长期无法维护 Rust，则用同样样例比较 Electron 的功能、包体、冷启动和更新成本后再决策。 |

依据：[Tauri 进程模型](https://v2.tauri.app/concept/process-model/) · [WebView 版本策略](https://v2.tauri.app/reference/webview-versions/) · [微软列出的 WebView2 与 Edge 差异](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/browser-features) · [Electron 进程模型](https://www.electronjs.org/docs/latest/tutorial/process-model)与[安全建议](https://www.electronjs.org/docs/latest/tutorial/security/)。以上是官方机制及项目取舍，不是两个版本的本机性能对比。

## 2. 从哪里接，不改哪些部分

**当前（源码）**

```text
浏览器 → index.html → src/main.tsx → App → MainLayout / PageContent
    ├─ Tasks / Library / Canvas / Bookmarks 页面 → 各自服务、事务 → 各自 Dexie / IndexedDB
    ├─ Laboratory → 本地懒加载、计算 / 媒体 Worker → 会话草稿、少量主动保存的偏好/公式
    └─ 外壳与工具能力 → Web Storage / Notification / 剪贴板 / 文件选择与下载
```

这里的「Web 适配器」指已有读写边界，不代表仓库已有统一接口。可追踪入口：[App](../src/App.tsx)、[PageContent](../src/pages/PageContent.tsx)、[Laboratory 注册表](../src/laboratory/registry.ts)。模块细节及旧数据缺口见[数据审计](DESKTOP_DATA_AUDIT.md)。

**候选（分两阶段，原型成功 ≠ 已使用 SQLite）**

```text
Vite 开发入口 / Web 发布 ─┐
                          ├─ 同一 React 页面、模型、纯计算与设计样式
桌面窗口（WebView2）──────┘
   P1 原型：隔离应用标识、独立 WebView 数据；仍走现有 Web 服务，只放虚构记录
   P2 通过迁移演练后逐模块接入：
     页面 → 领域操作（如保存任务）→ Web 适配器 → 现有 Dexie（Web）
                             └→ 桌面适配器（Tauri IPC）
                                  → Rust：调用来源、权限、输入、工作区与版本核验
                                  → SQLite 事务 / 附件仓 / 系统选择器
```

P1 不指向用户日用的 localhost，不借 Edge 的配置目录；开发服务绑定回环、选独立固定端口并在被占用时停止，不更改 Web 启动命令。生产包仅加载本地前端，不靠常驻 HTTP 服务器。P2 先用单个外壳偏好做适配层冒烟（不算业务模块迁移），再选 **Laboratory 的主动公式收藏** 作为低风险首个业务试点：少量显式保存的合成结构化记录、无大附件，先补齐双向导出并核对读回；不迁移临时输入或未经选择的计算历史。验证重启、权限和回迁后，再扩展到其他业务模块。不要造一个可执行任意 SQL、访问任意路径的通用桥。React 展示、表单与校验规则、日期/周期语义、图形数学、文本算法和虚构测试向量可复用；Dexie 事务/订阅、Web Storage、下载句柄、通知、剪贴板、摄像头及外链是边界。SQLite 不能替代实时订阅，需在事务提交后按模块发送变更通知，用 revision 重读。一个模块同一时刻只有一个权威写入点，不做无协议双写。

**一次打开资料：** 现在 [FilePreviewDialog](../src/library/preview/FilePreviewDialog.tsx) 根据元数据检查预览上限，调用 [libraryService.readOriginal](../src/library/libraryService.ts)；事务中重新核验资料仍正常及 original 匹配，再解码/校验成原件，交给预览器。候选桌面仅传资料 ID、预览意图和取消标识；Rust 按工作区查可读的非回收站记录，从受控根目录映射内部附件名，复核编码、长度及既有摘要（旧数据没有历史摘要不作承诺）。在预览预算内分块读或发给绑定该窗口的短时只读令牌；限字节/超时/关闭即撤销，不通过字符串 IPC 传整份 base64。返回内容类型与受限字节，不返回绝对路径。不匹配/损坏/无权限分别给稳定错误，UI 留在资料列表或提示重新授权；绝不展示未经校验的文件。

**一次保存普通任务：** 现在 [TaskCreateDialog](../src/tasks/QuickAdd.tsx) → [taskService.create/update](../src/tasks/taskService.ts) → [taskWorkspace.write/current](../src/tasks/taskWorkspace.ts)：规范化表单，短事务加新记录或按 revision 更新，成功后才更新界面。桌面适配器以草稿、稳定操作 ID、已有任务 ID / 期望 revision 调用 task_save；Rust 重验权限、工作区状态、标题/日期/子任务等边界，事务内检查版本与操作 ID，新建/更新后回传 ID/revision。写满、分歧、过期权限返回不同错误，草稿仍在，重试不生成第二条任务。周期操作是单独的领域事务，不能把一次普通保存误当作生成下一实例或重复提醒。

## 3. 持久化候选：可恢复，而非「数据库加一个文件夹」

建议从系统 API 取得 [appLocalDataDir](https://v2.tauri.app/reference/javascript/api/namespacepath/#applocaldatadir)，逻辑默认根为 `%LOCALAPPDATA%/<稳定应用标识>/`，不硬编码盘符、个人用户名，也不写在程序安装目录或漫游/同步盘。原型使用不同标识和测试根。子路径均为方案，并非当前系统目录：

| 位置 | 保存什么 / 规则 |
| --- | --- |
| `active.json`、`generations/<id>/workspace.sqlite` | 前者选择唯一已核验的工作区代；后者只放结构化记录、关系、版本与写入日志。开放的 WAL 数据库不能只复制主文件作为备份（[SQLite WAL](https://sqlite.org/wal.html)）。 |
| `generations/<id>/attachments/` | 不可变的、内部生成名称的附件；显示名只存在元数据。多处共享要登记引用，删除一条引用不是删除共享文件。 |
| `staging/<job-id>/` | 迁移/移动时在**目标卷**准备候选代、独立数据库、进度日志；未决定如何恢复的任务不是可清缓存。 |
| `backups/` | 默认生成有清单的独立快照；同盘不等于防硬盘故障。可主动另存到用户选择的其他介质，确认回读后才称可恢复。 |
| `cache/`、`temp/`、`logs/` | 仅可重建缩略图/资源、已结束作业的临时解码文件、轮转限量脱敏诊断。日志不写正文、路径、网址参数、请求或密钥。WebView 用户数据目录不是这类缓存。 |

- **平时追加附件**：先写同卷专属暂存文件，分块计数与校验，持久化写入意图；校验后放入最终不可变名。数据库短事务一次添加元数据/引用并标记操作完成，事务成功才显示成功。重启核对日志与 DB：未提交的孤文件隔离并列入核查；已提交但缺附件标为不可读、保留原状请求恢复，不假装完整。回收/去重须考虑所有当前引用及保留代，先报告后处理。不能把文件重命名与数据库事务说成跨介质原子提交。
- **迁移/移动根**：用户用系统选择器授权空目标；确认卷空间、目录范围、根身份，独占写入。复制到目标暂存并验数量、引用、字节，在目标同卷准备完整代；落盘并用可恢复的同卷替换选中 `active.json`。更换外部根时再在应用默认目录切换经校验的根引用，保留旧根、旧指针及日志；新卷离线/权限撤销时不新建空库冒充成功。Windows 下文件占用、断电和移动介质写回顺序必须演练；首版不支持无法保证本地语义的网络共享或同步目录。
- **升级与卸载**：升级先备份并在隔离副本迁移，不让旧程序写新 schema；若已产生新数据先单独保存。卸载默认仅移除程序，不删除工作区/外部附件/备份。原型 WebView 存储亦要明确保留或仅建测试副本；在真机验证安装器行为后才能承诺。清除用户数据须另行明确确认、列明目录并确认恢复路径。切换和回退全过程见[迁移方案](DESKTOP_MIGRATION.md)。

## 4. 权限、打包与离线检查

- 只允许本地可信主窗口调用特定业务命令，按窗口/意图授权。Tauri 注册的应用命令不能假定已默认隔离：显式配置应用命令清单和 capabilities，在 Rust 内再次验证调用者、参数、授权时效与当前工作区。用户仅授予此次选择的文件/目录范围；拒绝绝对/越界相对路径、Windows 设备路径、重解析点绕出根目录等情况。拒绝前端任意 shell、通配文件读写、SQL 与通用 URL 请求。正文或网页内容不能成为命令。见 [Tauri capabilities](https://v2.tauri.app/security/capabilities/) 中的 AppManifest::commands。
- 外链仅由用户操作触发；Rust 再解析规范化 URL，仅许 HTTP(S)、拒绝内嵌凭据与其他协议，由系统默认浏览器打开，不在有权限的工作台窗口导航；拦截新窗口请求。收藏图标/链接检查是可选联网动作，沿用现有隐私限制，失败不删收藏。复制、下载、摄像头、通知采用按需授权，拒绝则给手动复制/另存/静态图片扫码/应用内通知等退路；不会继承 Edge 权限，关闭窗口不承诺后台提醒。
- [Vite 配置](../vite.config.ts)只挂 React 插件。[index.html](../index.html)有内联启动主题脚本及根路径图标。此次构建产物核对：入口使用 `/assets/` 和 `/orbit.svg`；`dist/assets` 含 168 份 CMap、14 份字体、2 份 WASM 及 PDF/绘图等 Worker。这证明生成了文件，不证明 Windows 打包可读。[本次 Web 基线](DESKTOP_WEB_BASELINE.md)用 Chromium 模拟仅在子路径托管时，根绝对资源路径未能加载；这是宿主路径风险，不是已复现的 Tauri 故障。下一期按 [Tauri Vite 指南](https://v2.tauri.app/start/frontend/vite/) 从正确位置绑定 `frontendDist`（常规布局为 `../dist`）；开发专用 `devUrl` 不进发行入口。安装后校验各模块的动态 JS、CSS、字体、图标、MIME、Worker 和许可证；不能以打开 `index.html` 或 Linux dev server 正常代替验证。
- **CSP 按实际依赖收紧**：默认同源；限定本地资源和 IPC 来源；禁对象嵌入/远程脚本；主题启动脚本用构建期 hash/nonce 或外部文件，运行时主题样式逐项检查。独立 [Web 基线](DESKTOP_WEB_BASELINE.md) 对当前构建加上只允许同源脚本的策略后，阻断内联主题初始化，用户选定浅色而系统深色时会回落到系统深色；未在 Windows 复现。按需允许 Worker 的可信本地 URL / Blob、图像与音视频预览的 Blob URL。仅在 PDF 解码确有需要的作用域评估 `wasm-unsafe-eval`，不允许一般 `unsafe-eval`，不为修复白屏关闭整个 CSP。[Tauri CSP 说明](https://v2.tauri.app/security/csp/)。
- **不可只测热缓存**：[PdfPreview](../src/library/preview/PdfPreview.tsx) 和 [Laboratory PDF reader](../src/laboratory/tools/pdf/reader.ts) 以构建期白名单取本地 PDF Worker/CMap/字体/JBIG2、OpenJPEG WASM；[QR 解码](../src/laboratory/tools/qr/qrScanUtils.ts)用内联 Worker，[3D 采样](../src/laboratory/tools/plot/useSurfaceSampling.ts)发行时从本地资源生成 Blob Worker。用新测试配置、断网、停止开发服务器后**首次**打开，检查懒加载、二维码生成和离线回扫、中文及带图 PDF、二维与三维曲线、编辑和导出、Worker 取消/重试及退出回收。验收看实际像素/文件回读并检查无意外外发；缺资源应在模块内提示，不能使工作台白屏。
- **未来 Intelligence 不在本期**：系统凭据服务（Windows 可评估 [Credential Manager](https://learn.microsoft.com/en-us/windows/win32/secauthn/credentials-management)）保存用户自带密钥，桌面 UI 只看到「已配置/删除」。不进 Vite 环境变量、JS 包、SQLite 明文、导出包、日志或仓库。不自动索引/上传。每次云调用前展示服务商、模型、准确的字段/附件范围、费用或无法准确估价的上限及确认按钮，可取消；不确认不发。缺密钥、网络或预算不影响五个本地模块。即使未来联网也不向前端开放任意原生请求。

## 5. Windows 核对表：16 GB 内存、剩余约 50–100 GB

**适用：** 先以受支持的 Windows x64、普通用户为原型目标；ARM64 另行验编译目标和安装包。下面是给开发者/用户的**只读检查**，本次未在 Windows 执行，没有安装任何桌面工具链。PowerShell 检查只查程序/SDK/运行时，不查任何浏览器配置或用户文件。

| 角色 / 组件 | 检查与预期 | 缺少时的官方入口（后续自行决定安装） |
| --- | --- | --- |
| 两者：系统、磁盘、内存、架构 | `Get-CimInstance Win32_OperatingSystem \| Select Caption,Version,OSArchitecture,TotalVisibleMemorySize`（内存单位 KiB）；`Get-PSDrive -PSProvider FileSystem \| Select Name,Free`（字节）。系统、工作区、暂存及备份盘分别核算。 | [Tauri Windows 前置条件](https://v2.tauri.app/start/prerequisites/)，[MS 构建工具支持平台](https://learn.microsoft.com/en-us/visualstudio/releases/2022/system-requirements)。 |
| 开发：Node + npm | `node --version`、`npm.cmd --version` 均有版本。用仓库[锁文件](../package-lock.json)复现，选仍受支持的兼容 LTS（如 24.x 的维护版本）：Vite 要求 `^20.19.0 或 >=22.12.0`，当前 pdfjs-dist 要求至少 22.13；不能仅据 Vite 声称 Node 20 可用。用户运行打包程序不需两者。 | [Node 官方 Windows 安装包（含 npm）](https://nodejs.org/en/download)。 |
| 开发：Rust / Cargo / 编译目标 | `rustc -vV`、`cargo -V`、`rustup show active-toolchain`；架构一致，x64 示例 host 为 `x86_64-pc-windows-msvc`，不是 GNU/WSL。 | [Rust Windows 安装入口](https://rust-lang.org/tools/install/)。 |
| 开发：MSVC Build Tools | 下方 A 查询有 VC x86/x64 工具的实例；在其 x64 Native Tools 终端执行 `where.exe cl`、`where.exe link` 应各找到 MSVC 二进制。普通终端 PATH 缺项不等于未安装。 | [Microsoft C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) 选「使用 C++ 的桌面开发」，不强制完整 IDE；[vswhere 检测](https://learn.microsoft.com/en-us/visualstudio/install/tools-for-managing-visual-studio-instances)。 |
| 开发：Windows SDK | 下方 B 在所选工具链的同一 SDK 版本和架构核对头文件、库及资源编译器；应输出匹配版本。仅检测到目录不是编译成功。 | [Windows SDK](https://developer.microsoft.com/en-us/windows/downloads/windows-sdk/) 或通过上述工作负载选择 SDK。 |
| 两者：WebView2 Evergreen Runtime | 下方 C 查询每用户和机器安装；至少一个 `pv` 版本有效并大于 `0.0.0.0`。不要用 Edge 浏览器版本代替。未来安装程序还须验证目标 API 所需最低版本，在标准用户、首次断网的干净测试机上实际启动。 | [WebView2 官方下载](https://developer.microsoft.com/en-us/microsoft-edge/webview2/)；[检测与分发说明](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution)。 |
| 开发：Web 回归浏览器 / Git | `git --version`；保持与仓库脚本一致的 Edge 或显式提供兼容 Chromium 给 `ORBIT_TEST_BROWSER_PATH`（如[现有浏览器测试](../tests/library.test.mjs)）。浏览器端 Web 基线和安装包 WebView2 验收是两项不同工作。 | [Git for Windows](https://git-scm.com/downloads/win) · [Microsoft Edge](https://www.microsoft.com/edge/download)。 |
| 普通使用者 | 只需与系统架构匹配的已签名 ORBIT 安装包（本期没有）及兼容 Runtime；不需 Git、Node、npm、Rust、MSVC 或 SDK。若未来二进制额外动态依赖 VC 运行库，按最终包检测并在干净机器验证，不能要求用户装编译器。 | [Tauri Windows 安装包选项](https://v2.tauri.app/distribute/windows-installer/)；缺 Runtime 时纯离线设备应配对应的离线安装器，不依赖联网引导器。 |

A–C 在 **64 位 PowerShell** 运行（B 的环境变量来自 x64 Native Tools 开发者终端，可在该终端启动 PowerShell）：

```powershell
# A：VS / Build Tools x64 工具
$vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
if (Test-Path $vswhere) { & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath }

# B：所选 x64 SDK 的版本、头/库/程序是否匹配
if ($env:WindowsSdkDir -and $env:WindowsSDKVersion) {
  $sdk = $env:WindowsSdkDir; $v = $env:WindowsSDKVersion.TrimEnd('\')
  $required = @("Include\$v\um\Windows.h", "Include\$v\ucrt\stdio.h",
    "Lib\$v\um\x64\kernel32.lib", "Lib\$v\ucrt\x64\ucrt.lib", "bin\$v\x64\rc.exe")
  $missing = @($required | Where-Object { -not (Test-Path (Join-Path $sdk $_)) })
  if ($missing.Count) { $missing } else { "SDK $v (x64) OK" }
} else { '请在 x64 Native Tools 开发者环境复查 Windows SDK。' }

# C：64 位 Windows 上机器级、用户级的 Evergreen Runtime 产品键
$id = '{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
@("HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\$id",
  "HKCU:\Software\Microsoft\EdgeUpdate\Clients\$id") |
  ForEach-Object { Get-ItemPropertyValue -Path $_ -Name pv -ErrorAction SilentlyContinue }
```

### 空间怎么留

下表是**一套 x64、单 Rust target、仅选 C++ 所需组件的规划预算，不是安装承诺**，以安装器给出的下载和本地空间为准。单位 GiB。下载列是网络传输量，不应再把已释放的下载大小计入永久占用；若保留离线安装介质则另计。微软工作负载选择可使实际差异很大，完整 VS/多个 SDK 不在估算内。

| 项目 | 预计下载 | 安装、缓存或峰值预算 | 谁需要 |
| --- | ---: | ---: | --- |
| Node/npm、Rust/MSVC Rust target | 0.3–2 | 1–4 | 开发机；Rust 只安装实际目标 |
| MSVC C++ 工作负载和一个 Windows SDK | 3–12 | 8–25（离线安装介质另计） | 开发机；先看 VS Installer 的分盘预估 |
| 前端依赖、npm 缓存、可选测试浏览器 | 0.2–1.5 | 0.5–3 | 开发机；已有兼容测试浏览器可复用 |
| Cargo 注册表与原生依赖 | 0.2–2 | 0.5–4 | 开发机；与下一项区分 |
| Cargo target 调试/发布中间件 | 不单独下载 | 3–15+ | 开发机；特性、双架构及遗留构建会放大 |
| 发行包、一次解包与 Runtime | 包体待测；规划 0.02–0.4 | 0.1–2；含共享 Runtime 与解包余量 | 两者；官方的 offlineInstaller 增量示例约 127 MB，并非 ORBIT 包体 |
| 用户资料、迁移、回退和备份 | 本地，不上传 | **按实际资料另算** | 用户；旧份、导出包、暂存代、回退份不能互相抵扣 |

参照物：本期 Linux Web 构建的 271 个正常文件合计 **6,521,206 B**（逐文件求和）；这不是 Windows 安装包或 Rust 构建缓存。假设尚有 50 GiB，按各项高位相加约 53 GiB，**未计迁移就可能不够**；先盘点已有组件、只留一个目标，空间不够则换构建卷，不能动旧资料。100 GiB 也不保证大资料能导入。16 GB 下先串行进行构建和回归测试，避免同时开大量浏览器/双架构编译；不调整系统虚拟内存。

迁移另按每个卷核算「尚待落盘的源导出包 + 解包后的新代 + 校验/解码中间峰值及 SQLite 日志 + 需另作的回退副本 + 安全余量」，不要把已存在旧数据误算成可用空间。新代和暂存同卷改名不重复计，跨卷复制要分别计。[迁移方案](DESKTOP_MIGRATION.md)给出预检方法。安全清理仅限能重建的、**已完成任务**的 `dist`、项目自己的 Cargo target、明确可重建的下载缓存；先确认锁文件、再下载能力、无活跃构建。不要删除 Rust/MSVC/SDK 安装目录来清缓存。**工作区、附件、浏览器/WebView2 数据目录、备份、恢复日志及未完成的 staging 都不是缓存。**

## 6. 真机窗口验收（下一期的计划，不是已通过）

| 场景（用虚构数据） | 验收观察 |
| --- | --- |
| Windows 100% / 125% / 150% 系统缩放；在两台不同 DPI 的显示器间拖动窗口；反复最大化、还原、重启 | 分别记录物理分辨率、逻辑客户区、页面 zoom、Runtime 版本；不要把 CSS 放大截图当作系统 DPI。初次建议测试 1200×800 逻辑默认、800×600 候选最小值（非既有规范）和 899/900 px 断点；若工作区放不下，缩到可见范围或使用窄布局，不能迫使用户降低系统缩放。 |
| Light / Dark / 跟随系统，运行时切换；键盘走完整导入流程 | 沿用 [theme.css](../src/styles/theme.css) 和 [ThemeProvider](../src/theme/ThemeProvider.tsx) 的 Elegant Futurism 配色；不只用颜色表达失败，显示文字和可定位的错误。Tab/Shift+Tab 顺序、Esc 取消、对话框关闭后焦点还原；进度可读，危险覆盖不是默认按钮。 |
| 画布拖动、选区靠四边/角、125%/150% 下打开检查面板，再缩放和旋转 | 浮动栏不盖旋转手柄和键盘焦点；按钮命中与绘制位置一致，窄窗口不遮「确认/重试」。参照 [selectionBarPosition](../src/canvas/selectionBarPosition.ts) 和[现有 UI 回归](../tests/canvasRotationToolbarUi.test.mjs)，再用真实鼠标、触控板和键盘验。 |
| 首次无网安装/启动、再次启动、打开五模块、换权限、更新或卸载后重装 | 历史数据未自动读取；本地资料、导入来源和工作区能区分。文件选择取消可重试、摄像头/通知拒绝能退回相应本地功能；不读取个人资料做验收。失败保留 Web 并报告原因，原型不能被宣传为可安全切换。 |

**进入原型前请所有者决定：** 主测 Windows 版本与架构；优先「已有 Evergreen 的轻量包」还是「无需联网安装的包」；是否接受用单独的虚构工作区先验五个模块。SQLite、默认保留数据和移动目录只是可复核的候选，正式切换须另行批准。
