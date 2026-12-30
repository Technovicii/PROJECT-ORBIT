# Windows 桌面化准备：Web 数据账本

[返回准备度与决策](DESKTOP_READINESS.md) · 源码基线：`75aa09187974feb94100c64fb55a213cae73869f`。以下是对仓库代码和回归用例的审计，**不是一次桌面数据迁移**。文中“验证”是下一阶段用虚构样本做两端核对的方法；Windows/WebView2 并未据此验收。

四个业务 IndexedDB，加一个专用恢复暂存库；实验室和外壳还使用浏览器键值存储。它们都受浏览器用户配置和来源（协议、主机、端口）隔离；数据库名相同不代表新应用能读到旧数据。只从旧网页主动导出，不查个人浏览器目录。下文 **V** 是 Dexie schema 版，斜线后为 IndexedDB 原生版本，均非产品版本或归档版本。路径相对于仓库根目录。

## 先看备份覆盖

“全量”仅指该行定义的逻辑范围，不代表工作台、数据库字节镜像或已在 Windows 验证。**资料库 ZIP 不是整套工作台备份。**

| 范围 | 现有导出覆盖 | 正式切换之前 |
| --- | --- | --- |
| Tasks（含系列、历史、提醒账本、任务回收站） | **缺失**：没有任务文件导出/导入入口 | 阻塞：需精确往返三表，核对活动实例、子任务次序、已投递标记，再启用桌面提醒。 |
| Library 正常资料原始逻辑字节、逻辑字段和全部自定义板块 | **全量（限额内）**：V2 ZIP，可读 V1；五个默认板块由稳定 ID 重建 | 在空目标验收逻辑 ID、板块、字节。超限不能假设可分卷或逐次追加恢复。 |
| Library 回收站、内部修订及压缩表示 | **部分**：回收站不进包，物理编码不承诺相同；恢复暂存不是备份 | 有待保留的回收站或超过容量即阻塞：补带删除状态与更大容量的导出；不能无提示恢复后冒充原状态。 |
| Canvas 单张正常板的可编辑内容 | **部分**：`.cvs`（兼容 `.orbitcanvas`）含图和视口，打开为独立新板；PNG/JPG/SVG/PDF 不可代替工程 | 缺整库清单、原身份、建改时间和回收站。需要精确保留时阻塞；给超限单板另设途径。 |
| Bookmarks | **部分**：HTML 供浏览器交换；JSON v1 比 HTML 多保留标签、笔记、置顶、可选自定义图片，不是整库 | 补手动序、回收站、未使用标签、图片关系等以及明确的访问记录同意策略；不能用一遍 JSON 导入当成精确迁移。 |
| Laboratory 用户公式、历史；偏好与会话草稿 | **缺失**：图片/PDF/图表等导出只产生结果，不是实验室状态备份 | 收藏公式须能恢复；历史、最近工具等由用户选择，默认不带临时输入。有未处理草稿先提示，不擅自捕获。 |
| 外壳外观/服务权限 | **缺失**：普通偏好可重新设置；系统授权本就不可导出 | 除非承诺无损设置迁移，外观不阻塞。桌面端显式申请必要权限，拒绝时基本功能仍可用。 |
| 上述数据在桌面落地、**桌面新增数据回到 Web** | **待验证**：仓库没有该实现；通过 Web 测试不等于双向可恢复 | 真实数据切换阻塞。修订、删除语义、引用和字节需在两端隔离样本中核对。 |

## 1. Tasks：事件不能按标题或时间重新猜

- **入口、数据位置。** [TasksPage](../src/tasks/TasksPage.tsx) 调用 [taskService](../src/tasks/taskService.ts) 的 `watchWorkspace/create/update/setSubtaskCompleted` 以及 [recurringOperations](../src/tasks/recurringService.ts) 的 `createRecurring/advance/undoAdvance`。[taskWorkspace.ts](../src/tasks/taskWorkspace.ts) 的 `workspaceName/workspaceVersion/write/watchWorkspace` 是 Dexie 事务及观察入口。`orbit.workspace` V4/40：`tasks(id)`，稀疏唯一 `occurrenceKey` 并索引 `seriesId/reminderVersion`；`recurringSeries(id)`；`reminderEvents(taskId)`。通知中心不另建一个收件箱库。
- **用户记录与关系。** [Task](../src/tasks/taskModel.ts) 保存普通/系列实例标题、备注、优先级、当地日期和时间、建改/完成/软删时间及修订；可空 `projectId` 是保留字段，不据此创建 Projects 表。`subtasks[]` 内嵌稳定 ID、标题、完成时间，**数组次序就是子任务排序**；系列模板只保存 ID/标题，不带单次完成时间，见 [Subtask/instantiateSubtasks](../src/tasks/subtaskModel.ts)。顶层待办以日期、时间、优先级、创建时间、ID 派生排序，见 [selectTaskGroups](../src/tasks/taskSelectors.ts)，不是另一张手排序表。
- **重复、提醒、历史。** [RecurrenceSeries](../src/tasks/recurrenceModel.ts) 包含规则、模板、锚点、游标、消耗水位、状态、`activeTaskId`、修订及可选撤销凭据；对应实例保存 `seriesId/occurrenceKey/scheduledDate/scheduledTime/ruleRevision/skippedAt`。完成/跳过的真实实例组成 [selectSeriesHistory](../src/tasks/recurrenceSelectors.ts)，不是预生成日历或单独的历史表。`StoredTask` 可带删除/完成回执。提醒规则在任务/模板，实际账本 [StoredReminderEvent](../src/tasks/reminderModel.ts) 以任务 ID 联结，含计划版本、轮次、触发/稍后时间、已读/花费状态与 `claimed`；[reconcileReminders/claimReminders](../src/tasks/reminderService.ts) 在事务中去重。不要在只导入 tasks 后就启动调度。
- **去向与验证。** 候选结构化库按原 ID 保存这三类记录及内嵌次序，保留本地民用日期/时区语义、软删除和修订；列表/倒计时重算，任务编辑弹窗中的未提交值不采集。浏览器依赖为 IndexedDB/liveQuery、系统本地时间；通知及多标签锁见第 6 节。用跨日周期任务、两条同名但 ID 不同的子任务及已投递/稍后各一例：导出后对照活动任务、下次时间、全部历史与顺序，重启两次不得重复通知；另验暂停、回收站、夏令时。参考 [系列](../tests/recurringTasks.test.mjs)、[子任务排序](../tests/subtaskOrganize.test.mjs)、[提醒账本](../tests/reminderService.test.mjs)。

## 2. Library：核对原件，不要求两端压缩流相同

- **入口与三表。** [LibraryPage](../src/library/LibraryPage.tsx) 和 [LibraryBackup](../src/library/LibraryBackup.tsx) 通过 [libraryService](../src/library/libraryService.ts) 的 `watchEntries/watchAllEntries/watchSections/importFileResult/readOriginal/updateMetadata/moveToTrash/restoreFromTrash` 访问 `orbit.library` V3/30。元数据 `entries(id)` 与 `originals(id)` **一对一**；`sections(id, &nameKey)` 只保存自定义板块，`entry.sectionId` 可以是自定义 ID、[DEFAULT_SECTIONS](../src/library/libraryCatalog.ts) 的固定 ID 或未分类 null。标签是每行数组；原文件名和显示名不是同一字段。
- **原件和内部字段。** [LogicalEntry/logicalEntry](../src/library/libraryCatalog.ts) 列出 ID、两种名、MIME、逻辑大小、导入时间、板块、标签。新载荷 [PayloadOriginal](../src/library/originalCodecCore.ts) 保存 `format=payload-v2, codec=raw|gzip, logicalSize, storedSize, sha256, data:Blob`；SHA-256 对**解码后的原始字节**。目录附 `storage` 摘要、可选身份/指纹/`deletedAt/trashRevision`。旧 `raw-v1` 无历史摘要，今天计算的指纹不能证明过去未损。按内容核实重复，不以文件名覆盖；[importDedup.ts](../src/library/importDedup.ts) 与 `libraryService.importFileResult`。回收站仍占完整载荷。
- **归档与限制。** [writeStreamBackup/readStreamBackup](../src/library/streamBackup.ts)、[硬限额](../src/library/backupTypes.ts)、`libraryService.streamingBackupSnapshot/beginStagedRestore/requireEmptyForRestore`。V2 ZIP32 保存正常逻辑原件/元数据、自定义板块和原件摘要，不含回收站、内部修订、压缩表示。逻辑单件 ≤100 MiB，文件及自定义板块各 ≤1,000，清单 ≤2 MiB；V2 总原件 ≤1 GiB、包 ≤1,040 MiB；兼容 V1 的相应限制 128/135 MiB。大包导出需要流式另存为和安全暂存能力；无 Web Locks 时只能小容量恢复。目标三表均须为空（含空自定义板块、回收站、孤立载荷）；导出快照、暂存校验和正式发布是不同步骤。[openStage/cleanupRestoreStage](../src/library/restoreStage.ts) 使用 `orbit.library.restore-stage` V1/10 的 `files(id)` 加 Web Lock，是中间产物，**不当作资料导出**。
- **平台与验证。** [原件 Worker](../src/library/originalCodec.ts)、[原件编解码](../src/library/originalCodecCore.ts)、[备份目标](../src/library/backupSave.ts)、[FileRenderer](../src/library/preview/FileRenderer.tsx) 使用 Blob/流、Web Crypto、可用时压缩流和 Worker、文件选择/下载、原生媒体或本地 PDF.js；[useQuota](../src/library/useQuota.ts) 取站点估算，不是 Windows 可用磁盘。候选结构化库存目录，应用附件目录存原件；恢复后逐件解码比较。合成两份同名异字节及一份可压缩文件、自定义空板块、一个回收站文件，核对逻辑 ID/两种名/板块、逐字节或已知独立摘要；回收站未进 ZIP 应有明确差额。参考 [备份](../tests/streamBackup.test.mjs)、[回收站排除](../tests/trashBackup.test.mjs)、[暂存](../tests/restoreStage.test.mjs)。

## 3. Canvas：单板工程与整库是两种交付

- **入口与结构。** [CanvasRoute](../src/canvas/CanvasRoute.tsx) → [CanvasWorkspace](../src/canvas/CanvasWorkspace.tsx)；[storage.ts](../src/canvas/storage.ts) 的 `subscribeBoards/loadScene/loadAsset/commitScene/persistView/trashBoard/restoreBoard` 管理 `orbit.canvas` V7/70。七表：`boards(id)` 含标题、建改、revision/contentRevision、删除时间/lifecycle；`views(boardId)` 保存中心和比例、写入时间/作者戳；`nodes(id)`、`edges(id)`、`groups(id)` 以 boardId 归属；`assets(id)` 以 boardId 限定原图 Blob、MIME、尺寸和预览；`thumbnails(boardId)` 是按内容版本生成的**非权威缓存**。
- **引用。** [nodes.ts](../src/canvas/nodes.ts) 的 `CanvasNode/CanvasAsset`：图片节点可在同板共享 assetId，思维导图节点以 parentId 和 order 组成树；节点含位置/尺寸/z、笔迹或几何数据、隐藏/锁定/可选 groupId。边可连接节点或自由坐标，`edges.nodeIds` 是派生邻接索引；[validateGraph](../src/canvas/edges.ts)、[validateMembership](../src/canvas/groups.ts)、[remapScene](../src/canvas/sceneRemap.ts) 保证端点/组/资源一致。软删在板上，不能只导活动列表；原图应保留，预览可从原图重建，见 [prepareCanvasImage](../src/canvas/imageAssets.ts)。
- **可携带范围。** [saveEditableArchive/inspectEditableArchive/importEditableArchive](../src/canvas/editableArchive.ts)、[encodeScene/checkScene/ARCHIVE_LIMITS](../src/canvas/editableProtocol.ts) 及 [exportSave.ts](../src/canvas/exportSave.ts)：`.cvs`/旧后缀的 V1/V2 逻辑工程保存一张活动板标题、视口、对象、分组、连线和已引用原图；检验图与摘要后原子创建另一张板，**重新分配 ID**，不保留全局身份、原建改/软删时间和撤销记录。单个 ZIP ≤98 MiB、总解包 ≤96 MiB、场景 ≤12 MiB、对象合计 ≤10,000、图片 ≤256、点数 ≤240,000。PNG/JPG/SVG/PDF 是输出效果，不可还原编辑关系。
- **会话与偏好。** [saveTextDraft/loadTextDraft](../src/canvas/textDraft.ts)：未提交文本在 sessionStorage 的 `orbit.canvas.draft.<boardId>`，含板生命周期和节点修订；不是已提交场景。切换前提示逐板保存/处理，而非批量读取个人草稿。[canvasSession](../src/canvas/canvasSession.ts) 的 `orbit.shell.canvasActive/orbit.canvas.lastBoard/orbit.canvas.lastBoardGeneration` 只记当前标签页位置；[commands.ts](../src/canvas/commands.ts) 的撤销栈、[ObjectClipboard](../src/canvas/objectClipboard.ts) 与工具选区在内存。localStorage 的 `orbit.canvas.ink.preferences.v1`（[loadInkSettings](../src/canvas/inkSettings.ts)）、`orbit.canvas.palette.v1`（[readPalettePrefs](../src/canvas/palettePrefs.ts)）、`orbit.canvas.precise-tool`（[usePrecisionEditor](../src/canvas/usePrecisionEditor.ts)）和 `orbit.canvas.gestureHelpSeen`（[firstHint](../src/canvas/CanvasWorkspace.tsx)）属可选个人设置，不在工程文件内。
- **去向与验证。** 桌面候选：板/视口/对象/边/组/删除状态入结构化库，原图单独附件；缩略图重建，剪贴板和旧标签页指针不移植。除 IDB，还要验证本地图片解码/Canvas2D、Pointer Events、Blob/文件保存与导出 Worker。造一张两节点共享一图的思维导图，另带自由端点边、组、隐藏对象和独立回收站板。重开后图像字节和相对关系不变，视口/位置不漂移，恢复回收站正常；以 ID 对照表检查工程导入，不能期待新板 ID 等于旧 ID。参考 [便携工程](../tests/canvasPortableUi.test.mjs)、[格式兼容](../tests/canvasEditableCompatibility.test.mjs)、[板管理](../tests/canvasBoardManagement.test.mjs)。

## 4. Bookmarks：便携书签清单不等于数据库还原

- **入口与关系。** [BookmarksRoute](../src/bookmarks/ui/BookmarksRoute.tsx)、[database.ts](../src/bookmarks/database.ts) 的 `readSnapshot/subscribeSnapshot/readExportSnapshot/runImport`、[repository.ts](../src/bookmarks/repository.ts) 的 `saveBookmark/recordVisit/readImage`。Dexie `orbit.bookmarks` V1/10：`bookmarks(id, &canonicalUrl)` 以 folderId、tagIds[]、iconId/coverId 等引用 `folders(id,parentId)`、`tags(id,&key)`、`imageBlobs(id,ownerId)`；`settings(key='state')` 记 generation、记录访问/自动图标/卡片列表与导航折叠偏好。目录有手动 order；书签有 manualOrder、pinnedOrder、note、建改/最近访问/软删、revision 和可选检查结果。最近访问只记录应用内打开；无浏览器历史抓取。合并后的 `selectedCover` 可借用别条记录的图片，不能因原 owner 在回收站就删除字节。证据：[Bookmark/effectiveCoverId](../src/bookmarks/model.ts)、[mergeDuplicate/moveBookmarkBefore](../src/bookmarks/bulkRepository.ts)、[目录标签](../src/bookmarks/foldersTags.ts)。
- **可携带范围。** [makeExport/previewImport/commitImport](../src/bookmarks/importExport/migration.ts)、[jsonSource/htmlSource/TRANSFER](../src/bookmarks/importExport/format.ts)：HTML 含嵌套目录、标题、标准化 URL、添加时间（整秒）；不含备注、标签、置顶、自定义图片等。JSON v1 另含备注、使用中的标签名、置顶相对顺序、建改时间、可选自定义 PNG 图标/有效封面；自动获取的图标缓存从不导出。两者均不是精确快照：只导活动站点，不保留原实体 ID/修订、未使用标签、站点 manualOrder、访问/探测结果、回收站、设置；JSON 图片逐逻辑引用展开，导入清洗像素并赋新身份。目录树和同级顺序可通过按序建立文件夹表达，不是保留原 order 数值。
- **重复策略和上限。** 现有便携导入可指定目录：预览区分文件内重复、目标已有或回收站已有、无效、新增；同规范 URL 不覆盖/不自动复活；同父规范化同名目录可合并，标签以标准化名映射；预览代次失效则中止。文件 ≤24 MiB、节点 ≤10,000、深度 ≤32、单图 ≤512 KiB、图片总量 ≤12 MiB。将来整库空目标导入应另作明确定义，不把“跳过重复”记为无损还原。
- **平台、去向与验证。** [parseFile.ts](../src/bookmarks/importExport/parseFile.ts) 在本地 Worker 解析；[checkLink](../src/bookmarks/siteResources/network.ts) 和[图标模块](../src/bookmarks/siteResources/icons.ts) 涉及可取消 fetch/CORS/网络状态，不能因受限/离线就判为死链；用户同意的联网操作独立于迁移。自选图标/封面是真实附件，远端自动获取图标和探测状态可重建或标记过期；站点、目录、标签、次序、回收站入库，访问历史需选择，自动联网许可不继承。用两层中文目录、手排与置顶不同、共享封面、同网址（文件内、库内、回收站各一例），比较 HTML/JSON 预览数量、略过原因和重开后的归属；完整迁移再核对次序、归属及图像。参考 [传输](../tests/bookmarkTransferBrowser.test.mjs)、[V2 操作](../tests/bookmarksV2Acceptance.test.mjs)。

## 5. Laboratory：分清用户作品、计算历史和临时输入

| 数据 | 读写依据 | 候选处理 |
| --- | --- | --- |
| 八类内置工具；收藏工具 ID、最近工具、全局 DEG/RAD | [LaboratoryPage](../src/laboratory/LaboratoryPage.tsx)、[registry/catalog](../src/laboratory/registry.ts)、[readPreferences/writePreferences](../src/laboratory/catalog.ts)：localStorage `orbit.laboratory.preferences.v1`，version 1。无实验室业务 IDB。 | ID 白名单上的可选偏好；最近使用信息单独披露。 |
| 用户主动保存的公式、历史开关/上限；显式选择保存的历史 | [readNotebook/storeNotebook/configureHistory](../src/laboratory/tools/math/notebook.ts)、[useNotebook](../src/laboratory/tools/math/useNotebook.ts)：localStorage `orbit.laboratory.calculator.v1`。公式含 id/name/expression/angle；历史项 expression/angle/raw。默认关闭记录；关闭不等于清空已有历史。 | 收藏公式是用户数据，不能按缓存扔掉。无内置文件导出；需加白名单导出及空目标恢复。历史另行选择，关闭后不迁临时输入或自动重启记录；变量试算值不在笔记本中。 |
| 二维/极坐标曲线草稿 | [draftKey/saveDraft/readDraft](../src/laboratory/tools/plot/planeDraft.ts)、[DraftControls](../src/laboratory/tools/plot/DraftControls.tsx)：仅用户按“暂存”才写 sessionStorage `orbit.laboratory.plot.tabDraft.v1.plane` / `.polar`；手动恢复后移除快照。三维不共享此记录。 | 不随整库迁移；提示用户先处理要保留的草稿；PNG/SVG 导图不是可编辑公式档案。 |
| 文本、QR/Wi-Fi 内容、试算和试值、临时图片/PDF 队列、处理结果 | [ToolMemory](../src/laboratory/session.ts)、[工具注册表](../src/laboratory/registry.ts)、[exportMedia](../src/laboratory/tools/mediaShared/export.ts)。输入/运算结果主要在挂载期间内存或组件状态；用户另存的新文件属于选定位置，不属于库内附件。 | 不采集整个 Web Storage、Worker 缓冲、最近文件路径或二维码秘密。不将导出结果当作原件替身；原文件不移动。 |

**离线与适配。** [LaboratoryPage.prepareOffline](../src/laboratory/LaboratoryPage.tsx) 只预加载随包工具模块/部分资源；不表示断网后可在任意浏览器配置冷启动。QR 生成使用[本地 qrcode](../src/laboratory/tools/qr/model.ts)，解码使用 [jsQR Worker](../src/laboratory/tools/qr/decode.worker.ts)，**二维码不要求摄像头或 WASM 才能识别本地图片**；[QrScanner](../src/laboratory/tools/qr/QrScanner.tsx) 的实时摄像头另需安全上下文/授权，结束应释放。文本统计/差异/替换分别用本地 Worker；图片转换用 [runWorker](../src/laboratory/tools/image/runWorker.ts)；2D/3D 采样用 [usePlot](../src/laboratory/tools/plot/usePlot.ts) 和 [useSurfaceSampling](../src/laboratory/tools/plot/useSurfaceSampling.ts)；矩阵和工程计算是本地模型，不依赖云 API。PDF.js [openPdf/localAssets](../src/laboratory/tools/pdf/reader.ts) 使用本地 module worker、CMaps、字体与 jbig2/openjpeg **WASM 资源**（按输入解码需求）；PDF 页面写出用 [writer](../src/laboratory/tools/pdf/writer.ts) 与 [copyClient](../src/laboratory/tools/pdf/copyClient.ts)。包内脚本、图片、Worker 及 WASM 不是待迁用户附件。

**验证样例。** 用合成公式收藏和历史开/关两组样本，核对重启后收藏可用、开关保持，临时值与关闭后的新输入均不出现。离线打开桌面安装包，加载曲线和 3D、再用本地虚构 PNG 二维码读回原文；拒绝摄像头，图片识别仍应可用。另以需要本地解码资产的合成 PDF 测试冷启动，而非只测已预热标签页。参考 [笔记本](../tests/laboratoryNotebookUi.test.mjs)、[绘图](../tests/laboratoryPlotV31Ui.test.mjs)、[QR](../tests/laboratoryQrResolutionUi.test.mjs)、[PDF](../tests/laboratoryPdfUi.test.mjs)。

## 6. 外壳、设置和系统能力

| 范围 | Web 入口和状态 | 桌面候选与验收动作 |
| --- | --- | --- |
| 主题、侧栏 | [index.html](../index.html) 首屏读 `orbit.theme`，[ThemeProvider.setMode](../src/theme/ThemeProvider.tsx) 写 light/dark/system 并监听 matchMedia；[MainLayout.toggleSidebar](../src/layouts/MainLayout.tsx) 写 `orbit.shell.desktopSidebar`（expanded/hidden，移动抽屉只在内存）。两者都是 localStorage 偏好。 | 白名单设置；先在 WebView 保持原实现，验证重启后值、切换系统深浅色和 899/900px 的行为。 |
| 导航与设置入口 | [App.initialPage/navigate](../src/App.tsx)、[PageContent](../src/pages/PageContent.tsx)、[navigation.ts](../src/navigation.ts)；主要是 React 状态，Canvas 有当页恢复键；规划中页由 Placeholder 呈现，没有一个已实现的总 Settings 数据库。 | 导航、菜单开合和焦点不当作个人档案；测试五模块互切、编辑离开保护和提醒按 ID 跳转。 |
| 通知与重新授权 | [systemDelivery.readPrefs/savePrefs/systemPermission](../src/reminders/systemDelivery.ts) 使用 localStorage `orbit.reminders.system.v1`（enabled/hideTitle）；`orbit.workspace.reminders.visible.v1` **是 Web Lock 名，不是存储键**。[ReminderCenter](../src/reminders/ReminderCenter.tsx)、[useReminderRuntime](../src/reminders/useReminderRuntime.ts) 使用 Notification/页面可见性；关闭所有页面并非后台推送服务。 | 可选择保留隐藏标题偏好；旧 Notification.permission 和跨页锁不可复制。桌面默认不打开系统推送，单独请求授权；拒绝时检验应用内通知与账本仍正常。 |
| 下载、文件句柄 | [backupSave](../src/library/backupSave.ts)、[Canvas exportSave](../src/canvas/exportSave.ts)、[exportMedia](../src/laboratory/tools/mediaShared/export.ts) 经用户选择临时文件句柄创建可写流，或 Blob URL + 下载；File 输入/拖放授予当次文件接触。未见将这些系统句柄存入业务表。 | 不带旧绝对路径/授权；目标应重新选择，拒绝或取消不写入。核验真实文件可重开、字节正确，浏览器通知“已请求下载”不等于落盘。 |
| 剪贴板和外链 | [CopyText](../src/laboratory/ToolControls.tsx)、[Generate](../src/laboratory/tools/qr/Generate.tsx)、[BookmarksPage](../src/bookmarks/ui/BookmarksPage.tsx) 请求文本或图片剪贴板；Canvas 对象复制不进入系统剪贴板。[BookmarkCards](../src/bookmarks/ui/BookmarkCards.tsx)、[BulkOrganizeDialog](../src/bookmarks/ui/BulkOrganizeDialog.tsx)、[ReadDetails](../src/laboratory/tools/qr/ReadDetails.tsx)、[markdownBlocks](../src/library/preview/Markdown.tsx) 有打开外部网页入口。 | 不读取或迁移系统剪贴板；验证拒绝复制时可手工操作。原型验证由一次明确点击发起、仅允许合规 HTTP(S) 由系统浏览器打开，不让 WebView 带着本地命令权限导航到外部内容。 |

**旧文档阅读顺序。** [TECHNICAL](TECHNICAL.md) 开头仅概述 Library 与 Tasks，不能推断为当前全部存储；以上四个业务库的 schema 以各服务声明为准。[Laboratory V1 验收](LABORATORY_V1_VALIDATION.md) 开头的“仅当前模块内存”是早期工具行为，同文 V1.1 已补充计算器持久化，[V3.1 验收](LABORATORY_V3_1_VALIDATION.md) 又增加用户显式暂存曲线；不能把整个实验室一刀切为可丢弃缓存。上列 Web 测试为定位依据，不替代桌面试点的往返、断电/权限、实际 Edge 来源和 WebView2 验证。
