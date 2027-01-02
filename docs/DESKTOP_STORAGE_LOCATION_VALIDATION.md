# Settings · 存储与数据（Issue #82 / P4.2）

基线 main `44825f71ada37ff09f9fc50ded123491e7043650`，产品版本 V0.0.3 不变。此页将云端测试结果和 Windows 11 / WebView2 实机验收分开。目录选择只是未来文件存储的准备工作，不改变现有 Web / WebView2 IndexedDB、备份去向、应用标识及 WebView2 配置。

## 操作与数据边界

- 系统信息标签保持 #80 的默认应用数据目录及其卷信息。存储与数据标签单独展示配置的位置和该位置的卷信息，不把整卷容量当成 ORBIT 占用量或浏览器配额。仅在页面进入和明确操作时查询。
- 选择默认位置或 Windows 原生父目录后，预览即将使用的专用目标（例如虚构的 `D:\测试空间\ORBIT Data`），确认前不创建、不修改位置配置。取消不改变原选择。明确确认后初始化归属标记、必要目录及配置。
- 固定的七个预留子目录：`database/`、`library/`、`canvas/`、`backups/`、`cache/`、`logs/`、`temp/`。其中 backups 为空目录时不表示已完成备份；同盘备份不防范整盘损坏。
- 更改位置、恢复默认、恢复上一有效配置均需用户明确确认。旧目录和其中的文件原样保留。不可用时保留原配置，禁止自动重置、切盘、搬迁或删除资料；其他模块仍使用其原来的数据源。
- 网页端仅提供说明，不发送原生 IPC、不显示虚构硬件或路径。
- 不采集用户名、目录文件清单或其他设备标识日志；路径仅在本地页面及明确的复制/打开操作使用。验收示例与截图必须脱敏。

## 原生接口与版本化配置

只对可信本地 main WebView 授予 `allow-storage-location`；Rust 再核对窗口及实际 origin（开发 `http://127.0.0.1:1420`，发布 `https://tauri.localhost`）。WebView 无通用文件系统、Shell、任意路径或管理员权限。阻塞操作在后台执行；Win32 原生选择器使用独立 COM STA，打开目录只调用系统文件管理器。与 #80 共用 Windows 卷容量查询，不新增磁盘扫描。

| 命令 | 合同 |
| --- | --- |
| `get_storage_status` | 读取配置、归属标记、结构与卷；不会创建目录或测试文件 |
| `pick_storage_parent` | 原生文件夹选择器，取消返回 null；只读预览 |
| `preview_default_storage` / `preview_previous_storage` | 只读预览默认目标 / 上一有效配置 |
| `apply_storage_location` | 只接收本窗口短时单次 token，原生侧复核后初始化及提交 |
| `cancel_storage_preview` | 只撤销当前窗口匹配的 token；无文件写入 |
| `verify_storage_location` | 用户主动重新检测，创建、写读比对并清理本次独占随机临时文件 |
| `open_storage_location` | 重新核对当前已配置目标后交由系统文件管理器打开 |

选择凭据由 Rust 随机生成，绑定窗口、配置原字节及目标身份，120 秒有效；预览更新、取消、窗口销毁或提交会失效。 启动后台只核验已保存配置及目录身份，不读取整卷容量、不做写入探测、不创建配置或锁文件；存储页进入时重新读取状态。前端没有路径参数。对目录名、卷、本地路径前缀、重解析点及归属标记进行校验，禁止网络 / 设备路径、受保护系统位置、应用安装区、已识别工程目录和不明确的路径别名。Windows 由句柄绑定卷 GUID、128 位文件 ID 与 64 位卷序列号；固定目录的创建依附已验证父句柄。检测到不明目标、变化或权限问题就停止，不尝试跳过系统保护。

固定配置位置由 Tauri `app_config_dir()/storage/` 解析，独立于用户选择的目标及 WebView2 数据：

- `location.json`：当前选择，schemaVersion 1、随机 revision、default/custom 模式、完整路径及目录 UUID / 卷 / 文件身份。
- `previous.json`：上一有效配置；显式恢复时需要重新验证目标身份，不静默回退。
- `location.lock`：跨实例写入互斥。配置以同目录独占临时文件写入、同步后使用 Windows 句柄原子替换；保存失败不得先删旧配置。损坏原件在明确恢复或重设时先保留为随机 `damaged-<uuid>.json`；未能确认/读取的配置与不支持的版本不会被覆盖。 若原子发布成功但随后的读回确认失败，状态为未确认，不断言旧路径仍是当前；重新读取配置，按实际结果决定恢复方式，上一有效配置仍保留。
- 初始化归属标记为两个不可变零字节文件：`.orbit-workspace-v1_<uuid>_<fileid>` 是已认领的初始化状态，`.orbit-ready-v1_<uuid>_<fileid>` 仅在七个目录与写读清理检测通过后创建。中断可明确重新选择并补齐缺失空目录；无有效标记的非空目录、相互冲突的标记及异常结构一律拒绝。已就绪目录的既有普通内容保留，不递归扫描；直接入口有检测上限（4096）。 Linux 自动化使用独立临时目录与可注入模拟卷，不代表真实 NTFS/ReFS、可移动卷、卷 GUID PIDL 及 Windows 共享模式兼容性。失败可能留下本次已创建的空目录、未完成标记或固定配置位置内随机的未发布临时文件，不主动清理这些未知状态。

示例状态（完全虚构，不记录真实路径、设备或选择凭据）：

```json
{
  "state": "ready",
  "mode": "custom",
  "path": "D:\\合成测试\\ORBIT Data",
  "defaultPath": "C:\\合成应用目录\\ORBIT Data",
  "volume": { "mountPoint": "D:\\", "totalBytes": 429496729600, "availableBytes": 107374182400 },
  "errorCode": null,
  "canRestorePrevious": true,
  "checkedAt": 1798700000000,
  "writeVerified": false
}
```

只读状态不能宣称已验证可写。磁盘身份或数据位置无法验证时，返回可辨识错误码且不误报容量为零。对于未知容量，不绘制比例；零可用空间单独处理。系统错误码转换为脱敏的中文解决建议。

依赖：复用锁内 `serde_json`（配置序列化）、`uuid`（随机 v4 归属、版本及短期凭据）与已有 windows crate 的必要 Win32/WDK 功能；不加入通用 Tauri 文件系统、Shell 或对话框插件。不改 JS 运行时依赖或锁定版本。Windows 安全检查采用保守拒绝策略；对不能取得稳定的文件 ID、卷 GUID、路径身份或锁定权限的磁盘/目录不初始化；可能因其他进程占用目录而显示 BUSY，需以实机验收确认兼容性。

## Windows / WebView2 合并前验收（本地 Codex）

**必须使用隔离的测试账户/配置和合成数据。仅创建 Git worktree 不隔离 Tauri Rust 配置目录或 WebView2 用户数据。** 可以使用独立 Windows 测试账户与隔离测试卷/独立临时父目录，确认该账户的应用配置位置、默认应用本地目录及 WebView2 数据目录均与日常使用账户不同。禁止临时清空真实数据、修改系统安全策略、填满实际磁盘或改动实际用户默认目录。使用专用测试目录、独立测试卷或受控模拟；实机条件不足的项目单独列出，不计为已经实测。

1. 拉取 PR 分支并记录 `git rev-parse HEAD`、Windows 版本和 WebView2 版本。执行 `npm ci`、`npm run desktop:dev`；关闭开发窗口、检查 Vite 已退出，执行 `npm run desktop:build`，从产物直接运行 release EXE。分别验证以下流程。
2. 首次访问存储标签、取消原生选择器、取消待确认窗口（含 Esc）、预览后切页：对照隔离配置/目标目录的前后快照，确认无初始化及配置新增或修改；取消后焦点返回触发控件。
3. 默认建议位置和非系统本地卷上的中文空格路径：预览并取消一次，再明确确认；核对实际完整路径、归属标记和七个目录。已有同名 ORBIT Data 不额外嵌套；非空无归属、同名文件、版本过新、子目录冲突均拒绝。打开和复制指向正确目录；不访问真实业务资料。
4. 对照资源管理器及当前卷的可用容量，报告时间、十进制/二进制计量差异及动态变化。验证非 C 盘、更改位置、重启和恢复默认；预置无害测试哨兵并比较散列，旧目录内容逐字节不变。先模拟容量未知、零可用空间，不实际写满磁盘。
5. 在受控测试中模拟磁盘离线、卷替换、目录重命名、拒绝访问、配置内容损坏、目录联接、预览后目标替换。结果必须准确提示且保留原选择，禁止跟随链接写入、覆盖未知文件或静默切换。恢复上一有效配置或重新设置前先预览和明确确认。并发操作应拒绝陈旧凭据/重复保存，写入失败后旧配置仍可用。
6. 测试深浅/系统主题、侧栏、窄窗口、125% / 150% Windows 缩放、键盘方向导航、Esc、焦点可见、长路径完整复制及手动选取、重复点击及切页；浏览器端保持零 IPC，五个既有功能模块正常，测试资料仍走原存储，收藏外链仍由系统浏览器打开。保留脱敏截图，禁止提交真实用户名、路径、配置或文件列表。
7. 检查配置检测时间、失败后的旧值标识和可恢复动作。记录每一项「实机通过 / 自动化或模拟通过 / 未测或失败」，以及测试提交 SHA；后续代码更新复测受影响项。**实机验收完成并获得项目所有者单独批准，才合并 main。**

## 云端复验命令

```sh
npm ci
npm run lint
npm run build
ORBIT_TEST_BROWSER_PATH="/path/to/chromium" npm test
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo test --locked --manifest-path src-tauri/Cargo.toml
cargo check --locked --manifest-path src-tauri/Cargo.toml --tests --target x86_64-pc-windows-msvc
cargo check --locked --manifest-path src-tauri/Cargo.toml --features tauri/custom-protocol --target x86_64-pc-windows-msvc
```

交叉类型检查不能证明真实 Windows 文件系统、选择器、系统文件管理器或 WebView2 已运行。

### 云端验收记录（原生）

- Rust/Cargo 1.101.0，隔离 Linux 环境，`cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` 和 `cargo test --locked --manifest-path src-tauri/Cargo.toml` 通过；**28/28**（原 #80 等既有 9 项 + P4.2 新增 19 项），无失败或忽略。覆盖只读访问、默认/自定义与重启、空目录/同名冲突及未知非空拒绝、合法路径、合成身份/卷变化、零可用及权限错误、符号链接拒绝、标记初始化中断及确认补齐、过期与重复/取消凭据、过期配置及跨实例保存、语义损坏保留有效备份、原子发布前注入失败保留旧配置等。非 Windows 后端只为测试构造临时介质夹具，不启用 Linux 实际目录管理。
- Windows MSVC x86_64 开发（含测试）和 `tauri/custom-protocol` 分支交叉类型检查均退出 0；生成的 Tauri ACL 精确为两个 local main WebView capability，P4.1 的 1 个命令与 P4.2 的 8 个命令，无全局/远程或通用文件系统权限。资源工具有既有 GNU translator 警告。前序开发态失败包括 Linux 合成夹具挂载/环境标识与 Windows 资源工具未就绪，修正隔离夹具或补齐工具后终验通过；并非 Windows 原生 EXE 构建或运行结果。
- 冻结的 13 个原生变更文件按 SHA-256 重新核对一致。Windows 实际文件系统/卷 ID、原生文件夹选择和通过固定 open verb/PIDL 打开目标、磁盘拔出和 Explorer/显示缩放需要本机实测。仅检查绑定，不代表管理员权限下或不遵守锁约束的外部进程能被完全隔离。


### 云端验收记录（前端与全量）

- 实际生产构建运行于 Linux Chromium 158.0.8127.0，使用合成 IPC、容量、路径和剪贴板夹具。新增 `tests/settingsStorageUi.test.mjs` 的 8 项场景与 #80 的 12 项回归专项测试 **20/20**；覆盖两个标签、纯 Web 零 IPC、五个既有模块入口、进入与取消无写操作、Esc/焦点、令牌精准撤销、重复确认、迟到响应、恢复与失败重试、零/未知容量、长路径及窄屏暗色主题；125% / 150% 为 CSS 布局模拟，不是实际操作系统 DPI。截图取自生产页面，路径与硬件信息是虚构样本。
- 最终冻结的完整 `npm test`（含生产构建）一次不间断通过：**693/693**（原 685 项 + 本期 8 项），0 失败、0 取消、0 跳过、0 TODO，约 17 分 58 秒。585 个 Web 源码、测试、配置及依赖文件按 SHA-256 冻结并重验一致。生产构建成功（保留既有分包体积与动态导入提示）；`npm run lint` 退出 0，18 条既有 React 警告。
- 开发中旧的非冻结全量运行与并行 Vite 重构建发生重叠，出现两项 Canvas UI 超时/失败后停止（未作为完整验收）；独立基线与候选同两项分别 2/2，最终冻结全量中的这两项也通过。原断言与 Canvas 业务代码未修改；未确认旧失败根因。以上结果不替代 Windows 本机验收。

## Issue #84 — Windows 本地验收失败及修复复验

### 保留原验收证据

本节补充 [Issue #84](https://github.com/Technovicii/PROJECT-ORBIT/issues/84)；上面的云端原始验收记录保持不变。Windows 实测针对 PR #83 原提交 `60cfba588a2c77af5487a9293b76a377c7fa9135`。Windows 11 家庭中文版 24H2 x64（Build 26100.8655），Rust/Cargo 1.101.0、stable MSVC x64、Tauri 2.13.1、WebView2 159.0.4402.78。Debug、Release 构建及只读界面通过，真实 Windows 临时文件系统测试在 D 盘默认并发、C 盘串行各 **13/19 通过、6/19 失败**，均为首次正常配置写入的 `CONFIG_SAVE_FAILED`（退出 101）；后续断言尚未到达。两轮出现非空 .pending 文件，不据此判断用户数据丢失。用户日常数据未迁移、未覆盖。

失败清单保持原样：

- `storage::config::tests::failed_publish_and_changed_revision_preserve_original`
- `storage::tests::read_only_cancel_default_restart_change_and_explicit_repair`
- `storage::tests::valid_config_offline_keeps_path_and_never_recreates_location`
- `storage::tests::damaged_config_requires_confirmation_preserves_original_and_recovers_backup`
- `storage::tests::malformed_default_mode_does_not_displace_a_good_backup`
- `storage::tests::two_instances_preview_same_revision_only_one_commits`

原 Windows 对照实验在专属 D 盘临时目录，用父目录访问权限 0xA0、FILE_SHARE_READ 和 OPEN_REPARSE_POINT/BACKUP_SEMANTICS，独占创建临时文件、写入并刷盘。目标用完整卷 GUID 路径或普通盘符路径，均在保持父句柄时失败（Win32 32，ERROR_SHARING_VIOLATION），仅作为定位释放该测试句柄后均成功。它证明上述句柄约束足以引发完整路径重命名冲突，**不是对原六项 Rust 具体失败阶段或错误码的直接测量**。另一个本机现象是长度约 302 字符的合法中文空格父目录在选择后显示路径不安全；未确认原选择器返回的精确路径拼写或失败层级。

### 修复方案及安全边界

- 原配置发布以完整目标路径调用 Win32 `SetFileInformationByHandle(FileRenameInfo)`。本次采用 Microsoft WDK [FILE_RENAME_INFORMATION 同目录文件名语义](https://learn.microsoft.com/en-us/windows-hardware/drivers/ddi/ntifs/ns-ntifs-_file_rename_information) 的 `NtSetInformationFile(FileRenameInformation)`：保持同目录临时文件独占源句柄，将 `RootDirectory` 置空且仅传固定的单个文件名。避免再次按绝对目标路径打开父目录，不允许通用路径、目录分隔符、设备名或 ADS。不放宽目录 pin 访问/共享、不释放祖先/配置目录句柄、不先删除旧文件、不回退到非原子覆盖；实际 Windows 驱动的兼容性必须本机复验。
- 持跨实例锁，临时文件 CREATE_NEW，先写再刷盘，发布前再次按不跟随链接的方式比较目标原始字节（包括有效备份和损坏原件副本的目标），不允许覆盖意外新增文件。发布失败不能宣称成功；发布后读回不确定时保留上次有效备份，要求重新读取现状，不盲目回滚或重放凭据。配置对遵守锁的实例提供串行化与原字节比对，不宣称对同账户任意恶意外部文件操作构成强原子 CAS；未模拟真实断电。
- 原生错误阶段区分临时文件创建、写入、刷盘、目标检查、发布、读回确认；只记录固定阶段和可得的底层数值错误码（NTSTATUS 映射 Win32，非系统校验错误无数值），前端稳定错误枚举不变。禁止输出路径、用户名、文件名、选择凭据、原始响应或配置内容；不得从诊断日志推断未实测的根因。
- 仅在原生 `SIGDN_FILESYSPATH` 返回边界识别普通盘符拼写及严格等价的扩展盘符 `\\?\D:\...`，验证原始字符串后转换成普通绝对本地盘符路径。配置和其他入口保持原有语法限制；所有祖先句柄、卷类型、身份、联接/重解析点、别名及目录策略继续执行，不引入前端路径参数。原失败的具体选择器返回形式尚待 Windows 实机确定。若仍失败，仅在本地调试记录返回类别（普通盘符 / 扩展盘符 / 其他）与 UTF-16 长度是否超过 260，定位词法、祖先、卷 GUID、身份校验层级，不输出原始路径，也不在产品加入选择日志。

### Windows 复验门槛（待本地 Codex 执行）

先在独立 Windows 测试账户中以本次 PR 远端新 head 为准，记录 SHA（不要复测旧提交或编辑测试绕过失败）；Rust 配置、默认本地目录、WebView2、输出文件都需隔离。Git worktree 本身不隔离运行数据。将 TEMP/TMP 分别指向 C、D 盘本次唯一、空白测试目录，原始六项和新增 Windows 专属测试应全部运行。至少执行：

```powershell
cargo test --locked --manifest-path src-tauri/Cargo.toml
cargo test --locked --manifest-path src-tauri/Cargo.toml -- --test-threads=1
cargo test --locked --manifest-path src-tauri/Cargo.toml storage::config::tests::failed_publish_and_changed_revision_preserve_original -- --exact --nocapture
```

C、D 盘都执行默认并发及串行；随后严格按上面的完整 Debug / Release、原生选择取消、确认取消、默认/中文空格/超过 260 字符位置、打开与复制、重启、恢复、旧哨兵逐字节不变、占用/写满（注入）、权限、目录联接及卷身份变化的实机清单重新验收。故障记录只提供脱敏阶段及数值错误码，禁止完整用户路径、选择凭据或配置正文。不要实际填满磁盘，也不调整系统安全设置。未测项目明确记录。本节云端结果不能替代 Windows 实机通过；**阻塞 P4.3 与合并，直到实机验收完成并另获 Human Owner 合并许可。**

### #84 修复候选的云端验收

- Rust/Cargo 1.101.0 Linux，`cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`、`cargo test --locked --manifest-path src-tauri/Cargo.toml` 默认并发 **30/30**，独立串行（`-- --test-threads=1`）**30/30**，均 0 失败、0 忽略。原六项断言保留，新增两项跨平台回归：按阶段注入 OS 拒绝/写满/中断/读回不确定，检查活跃配置、上一有效配置和预置未知文件保持字节边界；以 UTF-16 长度验证原生选择器严格等价的普通/扩展盘符拼写，拒绝 UNC、设备命名空间、遍历、ADS、双前缀、超限等。故障注入为测试夹具，不改实际磁盘或系统权限。
- Windows MSVC x86_64 `cargo check --locked --tests --target x86_64-pc-windows-msvc` 及 `--features tauri/custom-protocol` 交叉检查退出 0，保留已有 GNU 资源预处理器警告；Windows 回归测试代码编译通过，**原 19 项 + 新 8 项共 27 项待实际运行，不是 27/27 实机通过**。
- 新增 Windows 专属真文件系统测试（不依赖 WebView2）：首次创建、已存在 active/backup 原子替换且父目录仍拒绝 DELETE sharing，外部不共享 DELETE 的普通读者造成真实发布失败、旧内容不变和安全重试，目标检查之间插入未知目标拒绝覆盖；独立旧绝对路径对照仅记录盘符/GUID、持 pin/不持 pin 的结果和数值错误，之后生产持锁发布必须成功；短/超过 302 个 UTF-16 单元的中文空格路径同一身份初始化，以及真实目录联接和经它的子目录拒绝且哨兵不变。所有操作位于本轮唯一临时夹具；实际 Windows 运行待本地 Codex。
- 六个 Rust 改动/新增文件逐项 SHA-256 冻结复核一致。无新依赖、无 Cargo 锁变化、无 IPC/ACL 扩张。生产前端不改动，只追加回归测试。独立 Linux Chromium 158.0.8127.0 生产 dist，Settings P4.1/P4.2/故障恢复 **23/23**（原 20 + 新 3），模拟 native IPC；首次发布失败、已有配置替换失败、发布后读回不确定三态均不虚报成功，必须重读或重新选择凭据才能继续。
- 冻结候选 `npm ci`、`npm run lint`、`npm run build` 与最终完整 `npm test` 一次不间断通过：**696/696**（原 693 + 新 3），0 失败、取消、跳过、TODO，约 17 分 06 秒；585 个 Web 文件 SHA-256 复核一致。Lint 为既有 18 条 React 警告，无新增警告；构建保留既有分包提示。未修改任何原测试断言，也未降低验收标准。
