# 子任务整理：真实浏览器验收（#29）

本次验证针对任务的单层清单，使用生产构建、隔离的 Chromium 配置和合成资料。浏览器路由仅放行本地构建文件；不读取真机剪贴板或用户文件，不启动远程服务。测试操作界面后直接读取 IndexedDB 对照行 ID、顺序、创建/更新时间、勾选时间、修订号及周期模板，而非只比较画面上的标题。

环境：Linux、Chromium 158.0.8127.0；桌面 1440×1080、窄屏 320×710，包含浅色/深色和减少动态效果偏好。图片来自同一项目的实际运行界面，不是设计稿。

## 可重现的检查

- `tests/subtaskBatch.test.mjs`：解析、行号、去除前缀开关、Unicode 标题和容量、不可变的稳定 ID 排序、批次撤销。
- `tests/subtaskOrganize.test.mjs`：从工作台卡片进入 Tasks，使用手柄、按钮、键盘、行粘贴、批量编辑及父级保存。覆盖唯一 ID、同名项、取消、编辑后撤销、批量确认前后的无写入、重试和刷新。
- 普通和专用周期创建窗、任务详情「仅本次 / 本次及以后」、历史只读，使用同一套界面。包含模拟的 IndexedDB 配额失败以及两个标签页同时打开一条任务，核对冲突草稿、事务回滚与重新加载。
- 长清单使用 100 项、短标题和多行长标题；比较边缘自动滚动前后滚动位置，拖动取消后连续采样滚动帧。窄屏使用 320px 视口和 Chromium DevTools 的触屏输入，实际派发 touchStart / touchMove / touchEnd。键盘检查包括可见的行内移动、上下方向键、焦点和 aria-live 文本。
- 测试不依赖系统剪贴板。多行粘贴使用含 text/plain 的浏览器 ClipboardEvent，中文组词使用 composition/key 事件；不等于真实 Windows/Android 输入法或系统软键盘验收。无真机、物理触屏、真实磁盘配额/断电或读屏软件测试。本次无 Library 实现或备份格式变更，未再跑独立 1 GiB 容量演练。

### 运行方式

```sh
npm ci
npm run lint
ORBIT_TEST_BROWSER_PATH=/path/to/chromium npm test
# 单独运行新增浏览器组，并在指定目录生成 PNG/JPG 实际运行截图：
npm run build
ORBIT_TEST_BROWSER_PATH=/path/to/chromium ORBIT_ORGANIZE_SCREENSHOTS=/tmp/orbit-29-screens node --test tests/subtaskOrganize.test.mjs
```

## 截图

| 生产界面 | 核对内容 |
| --- | --- |
| [批量预览](screenshots/issue29-01-bulk-preview.jpg) | 标记解析、同名保留、待加入数量 |
| [真实鼠标拖动落点](screenshots/issue29-02-drag-landing.jpg) | 松手前的浮动行、原位占位和插入指示 |
| [深色整理](screenshots/issue29-03-keyboard-dark.jpg) | 向首位移动同名已完成项，未保存草稿未写库 |
| [超过容量](screenshots/issue29-04-over-limit.jpg) | 98 项再贴 3 项、空行后的原始行号和剩余名额 |
| [320px 触屏模拟](screenshots/issue29-05-narrow-touch.jpg) | 长标题换行、行内移动与底部保存入口 |

## 运行结果

新增 7 条纯函数和 8 条端到端测试。验收中复现并修复了悬浮通知消失后、鼠标静止时落点线可能落后的问题；保留了无需等待真实通知的 6px 布局位移回归。最后的桌面原址/首尾、100 行长列表、320px 触屏专项合计 3/3 通过；另一次普通创建、选区恢复及重新选择父任务、周期双范围回滚/历史专项也为 3/3（是常规用例的附加执行，不重复计数）。

独立拖拽专项另在 100 个不等高行的生产侧栏中分别模拟整体位移 156px 和 228px，固定指针时插入指示随实际落点更新，释放、保存并刷新后 100 个 ID 与预期顺序逐项一致；保存前无 IndexedDB 写事务。0.5 秒采样的两轮分别 10 帧/80 次、23 帧/184 次行边界读取（每帧 8 次，非帧率承诺）。桌面创建、详情及 320px 模拟触屏独立探针通过。不重复计入 157 项。

生产构建通过。lint 退出码 0；保留旧版 Library Markdown 渲染器已有的一条 startsWith 风格建议。冻结同一份源代码和测试后，`ORBIT_TEST_BROWSER_PATH=/tmp/chromium npm test`（先构建后串行执行）**157/157 通过**：142 个既有用例、7 个新纯函数用例、8 个新浏览器用例；失败、跳过、取消均为 0，测试阶段耗时 1,217.30 秒（约 20 分 17 秒），进程退出码 0。
