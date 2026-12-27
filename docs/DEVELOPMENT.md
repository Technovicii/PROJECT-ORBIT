# 开发规范

## 当前阶段

当前项目阶段为 **V0.0.3 · 应用框架**（[package.json](../package.json) 中为 `0.0.3`）。V0.0.1 是文档奠基阶段，V0.0.2 已完成 React、TypeScript 和 Vite 工程初始化。使用 `npm ci` 安装依赖、`npm run dev` 启动开发服务、`npm run build` 检查类型并构建。

Tasks、Library、Canvas、Bookmarks 和 Laboratory 已有可用功能；Dashboard 的任务汇总仍在规划。各模块的交付进度见[功能清单](FEATURES.md)，后续项目版本目标见[开发路线图](ROADMAP.md)；模块版本不等于整个项目的版本。

## 日常开发流程

1. 查看 [开发路线图](ROADMAP.md)，确定本次变更的范围和验收条件。
2. 使用 `git status --short --branch` 检查分支和已有改动，保留与本次任务无关的工作。
3. 围绕一个目标完成修改，按[功能清单](FEATURES.md)验证相关流程。
4. 使用 `git diff` 查看已跟踪文件的改动，另行检查新增文件。提交前使用 `git diff --cached` 核对暂存内容。
5. 更新受影响的文档，记录已验证的结果和仍存在的限制。

## 命名与提交约定

- React 组件及其文件使用 PascalCase，例如 `TaskList.tsx`。
- 函数和变量使用 camelCase，例如 `loadProjects`。自定义 Hook 以 `use` 开头。
- 提交说明建议使用英文类型和中文摘要，例如 `docs: 补充项目蓝图`、`feat: 支持创建任务`、`fix: 修复待办重复显示`。
- 每次提交聚焦一项变更。提交前检查是否误含本地配置、凭据或个人数据。

## 文档维护

文档使用中文，技术名词保留英文。README 描述当前可用状态，路线图记录未来计划。技术选型调整时，在[技术方案](TECHNICAL.md)中说明原因及影响。移动文档后检查相对链接。

## PROJECT ORBIT 协作协议（ACP 1.0）

本协议适用于本仓库的 Codex 软件工程任务，持续有效，直到项目所有者（Human Owner）明确修改。项目仓库为 [Technovicii/PROJECT-ORBIT](https://github.com/Technovicii/PROJECT-ORBIT)。

### 开发范围

- 按已批准的任务实施、测试并维护本地 Git 版本。沿用现有架构，保持代码清晰、模块化，避免不必要的依赖和对稳定模块的无关修改。
- 不擅自扩展范围，不覆盖用户数据，不引入未经批准的重大技术变更。
- 任务来自 GitHub Issue 时，先阅读全文，核对背景和验收标准。按 Issue 范围开发，在报告中注明编号，未经授权不得关闭 Issue。

### 自动本地提交

项目所有者已授权自动创建本地 Git Commit。每个完整开发任务结束时，按以下顺序执行。

1. 运行 `git status`，检查分支、工作区和暂存区。用 `git diff` 和 `git diff --cached` 区分已有改动与本次改动，单独检查未跟踪文件。
2. 逐项确认文件归属和任务范围。检查新增及修改内容中的 API Key、Token、密码、私钥、个人数据和本地配置。报告风险时隐藏敏感值。
3. 运行与任务相关的测试。前端工程执行 `npm run build`。确认必要检查全部通过后再暂存。
4. 只用明确路径暂存本次已核对的文件或变更片段。禁止使用 `git add -A` 或 `git add .`。保留无关的工作区和暂存区改动。
5. 运行 `git diff --cached` 复核完整差异和文件清单，确保本次提交只包含已审核的任务改动。
6. 创建本地提交，遵循 Conventional Commits，使用 `feat`、`fix`、`refactor`、`style`、`docs`、`test` 或 `chore` 等类型。提交后核对完整 SHA、提交说明、实际文件清单、当前分支及 Git 状态。

**停止条件**

任一必要检查、测试或构建失败，存在未解决的重大 Bug，发现敏感信息，变更范围越界，文件归属不明，或本地与远程分支存在无法解释的冲突时，停止自动提交。保留当前修改，报告原因，等待项目所有者指示。不得掩盖错误或跳过检查来创建提交。

### 远程操作

默认没有 Push 授权。每次推送都必须先获得项目所有者针对该次 Push 的明确授权。此前推送的授权、开发任务批准和本地提交授权均不能代替本次授权。未获授权时，本地提交后停止并报告。

禁止 Force Push（包括 `git push --force`）、擅自删除远程分支或改写 Git 历史。禁止通过 GitHub API 创建远程提交、委托其他智能体或以其他方式绕过 Push 审批。

### 完成报告

使用简洁中文，不主动展开编程教学。报告包含以下内容。

- **Task**　任务名称，适用时附 Issue 编号。
- **Implementation**　已完成的工作。
- **Files Changed**　本次变更的文件清单。
- **Tests**　实际运行的测试、结果和未验证项。
- **Build**　构建结果，未执行时说明原因。
- **Git Commit**　提交状态、完整 SHA、Commit Message、当前分支及 Git 状态。未提交时说明原因。
- **Git Push**　未获授权时报告 `NOT PERFORMED — Awaiting Human Approval.`，明确等待本次 Push 授权。
- **Remaining Issues**　未解决的问题和限制。
