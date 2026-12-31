# Settings · 桌面系统信息与只读 IPC（Issue #80）

基线 main `7f8eef462133c9ab0bf8987e78bf93769cf1ddc3`，产品版本保持 V0.0.3。此页记录**云端开发与验证**与必须在合并前完成的 Windows 验收；不能用模拟 IPC 代替真实 WebView2 或 Win32 调用。

## 范围及权限

- Settings 沿用原导航、主题及响应式 Shell。首次打开和主动刷新才读取；刷新期间保留有效结果，失败后标示上次成功时间，字段失败就地提示；切页不等待读盘，过期响应不能覆写新页面。不后台定时采集，不记录或持久化硬件快照。
- 唯一业务 IPC：`get_system_info`（无前端参数，限定可信本地主 WebView）。返回应用版本（Tauri 的实际 package 信息）及开发/发布运行模式。网页版使用构建时包版本及“网页版”，不会发送 IPC，不从 UA 或浏览器配额猜测硬件。
- 读取应用默认本地数据目录（`app_local_data_dir`），只查询最近存在的父目录对应的本地卷；目录未创建时不创建，权限错误、不可确定的重定向或无法确认卷时保持不可用。卷容量与当前用户可用容量按字节返回，进度条表示当前用户不可用的比例，可能包含系统配额限制。与 ORBIT 占用量、IndexedDB 配额或资料导入限额无关。
- 读取 Windows NT 内核版本及 Build（不把 NT 10.0 误称为 Windows 10 产品版）、设备架构和 OS 可见物理内存总量（不等同于安装的内存条名义容量）。不采集序列号、主机/账户名、网络标识；无法取得设备架构时明确标为程序架构。目录可能包含用户名称，仅用于页面展示和用户主动复制；不记录至日志，不提交真实路径。
- 不改变应用标识、已有窗口及外链处理、Web 启动方式、业务数据、IndexedDB 版本或持久化格式。不新增 Shell、文件系统通用接口、管理员权限、存储迁移、AI、遥测或常驻服务。

### 示例返回

以下路径、设备、版本和容量均为测试用虚构示例，不代表任何真实设备。

```json
{
  "appVersion": "0.0.3",
  "runtime": "desktop-dev",
  "osVersion": "Windows NT 10.0 (Build 0.1)",
  "cpuArch": "aarch64",
  "cpuArchKind": "device",
  "totalMemoryBytes": 17179869184,
  "appDataDir": "D:\\合成用户\\ORBIT",
  "volume": {
    "mountPoint": "D:\\",
    "totalBytes": 429496729600,
    "availableBytes": 107374182400
  },
  "fieldErrors": {}
}
```

`desktop-release` 表示发布窗口；失败字段可为空（剩余 0 字节是有效值）。客户端校验无效数值，若容量比例不可得则隐藏进度条。错误仅显示脱敏说明；不会将底层异常、路径或原始响应写入日志。

### 依赖与授权

- 前端新增固定 @tauri-apps/api@2.13.0（Apache-2.0 OR MIT，无新增传递依赖），仅使用官方 isTauri() 及 invoke。
- Rust 声明原锁内已有 Serde（derive；无版本漂移）。沿用已锁定 Windows crate，按系统版本、架构、内存、卷定位和容量的 API 增补特性，未增加插件或文件系统通用授权。Tauri capability main-system-info 仅对本地 main WebView 授予 allow-get-system-info；命令自身再核对窗口名及实际 URL（开发 http://127.0.0.1:1420，发布 https://tauri.localhost），系统查询在阻塞任务池执行。
- 卷定位拒绝网络路径和无法确认的挂载或重定向，查询卷 GUID 并在返回前复核绑定；容量以真实总分配单元和当前用户可用分配单元为准，错误或溢出返回不可用。

## 复验命令

```sh
npm ci
npm run lint
npm run build
ORBIT_TEST_BROWSER_PATH="/path/to/chromium" npm test
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo test --manifest-path src-tauri/Cargo.toml
```

对应的专项文件为 `tests/settingsSystemInfo.test.mjs` 与 `tests/settingsSystemInfoUi.test.mjs`，后者利用测试页预置合成的 Tauri 传输桥，只对生产前端模拟调用返回值。浏览器截图使用合成样本，不是 Windows 真实硬件读数。

## 云端验证结果

- Linux Chromium 158.0.8127.0：系统信息模型及 SDK 7/7、生产页面 5/5；另有五个原业务模块与 Settings 之间的离线导航烟测 1/1，除 Settings 进入时的唯一合成 IPC 外无其他调用。桌面输入、路径、硬件及剪贴板响应均为虚构数据。
- Rust/Cargo 1.101：隔离 Linux 环境补齐 GTK/WebKit 开发依赖后，标准 cargo test 通过 9/9（7 项组装/卷定位规则、1 项主窗口及可信 URL、1 项既有外链测试）；cargo fmt --check 通过。原仓库 ICO 的内嵌 256×256 PNG 帧（9961 B）按字节提取为 src-tauri/icons/icon.png，供 Linux Tauri 上下文编译使用，Windows 图标/打包配置及界面视觉不变。原始标准命令曾因缺 Linux 环境及 PNG 失败；修复后不依赖 TAURI_CONFIG 覆盖。
- 对实际项目执行 cargo check --locked --tests --target x86_64-pc-windows-msvc 及 cargo check --locked --features tauri/custom-protocol --target x86_64-pc-windows-msvc 均通过。交叉类型检查覆盖 Win32 API 绑定、Serde、命令和权限配置及 Windows 专属测试编译；未链接 EXE、未运行 Win32 API。Windows 构建过程存在 GNU resource compiler target 警告，不宣称 Windows 原生构建通过。
- Windows API 以用户态 RtlGetVersion 获取 Windows NT 版本与 Build，不依赖安装包身份；Windows 专属 API、卷绑定与文件系统行为仍需实机验证。

全仓原样串行 npm test（含生产构建）全部通过：685/685（原 673 项 + 本期 12 项），0 失败、0 取消、0 跳过、0 TODO，执行约 17 分 35 秒；npm run lint 退出 0（18 条既有 React 警告），生产构建成功（原有分包及体积提示）。Web 源码、测试、配置和依赖锁按文件 SHA-256 冻结并重新核对无变更。上述均为 Linux 云端验证，并非 Windows 实机验收。

## Windows / WebView2 合并前验收（由本地 Codex 执行）

在独立测试配置中拉取 PR 分支，记录 `git rev-parse HEAD`；不要复制日常 Web 数据或删除旧目录：

1. `npm ci`，`npm run desktop:dev` 进入 Settings；核对实际运行版本、桌面开发版、Windows build、设备架构（如只能取进程则按程序标签）、物理内存口径及实际卷容量。关闭开发窗口，检查端口已释放，`npm run desktop:build` 后直接启动 release EXE，确认无 Vite 也能读取，并显示桌面发布版。
2. 在本地系统信息和资源管理器中现场比对容量与架构；使用独立测试目录或模拟卷策略验证非 C 盘、目录不存在、权限受限、卷绑定变化和零可用容量；不得改变用户日常数据路径。保留脱敏截图和测量时间，说明 GiB/TiB 与十进制单位差异及容量动态变化。
3. 复验路径长文本、复制及权限拒绝后手选、手动刷新、切换模块再进入、主题与侧栏、窄窗口及 125% / 150% 显示缩放。确认无白屏、无长时间 UI 阻塞，日志不含真实目录；只记录脱敏结果。
4. 网页不调用 IPC，五个既有模块可进入，收藏外链仍由系统默认浏览器打开；不迁移、删除或覆盖原数据。验证构建和 Rust 测试。
5. 报告准确测试 SHA，区分实机、模拟及未测，提交变动后复测受影响项。**仅在 Windows 验收通过且 Human Owner 明确授权后合并 main。**
