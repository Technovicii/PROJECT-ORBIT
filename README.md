# PROJECT ORBIT

PROJECT ORBIT 是一个个人智能工作台（Personal Intelligent Workspace），计划把日常任务、项目资料和常用工具集中在一个工作空间里。

**当前版本 V0.0.3 · 应用框架**

前端已支持 Dashboard、桌面与移动导航，以及深色、浅色和跟随系统三种主题。使用 `npm ci` 安装依赖，`npm run dev` 启动开发服务，`npm run build` 检查类型并构建。

## Library · 个人资料库

从首页工作空间、桌面侧栏或手机菜单进入个人资料库，点击「添加资料」选择文件，确认后在当前浏览器保存独立副本。点击列表中的文件查看详情、下载原件或删除副本。同名文件分别保存，可按资料编号区分。

支持 PDF、常用图片、Office 文档、文本和 ZIP。单文件须大于 0 字节且不超过 100 MiB，实际可用容量取决于浏览器和设备。清除站点数据会丢失副本，更换浏览器、配置或站点地址也可能无法访问。**请另行保留原件。** 分类、搜索、备份和压缩尚未实现。

Assets 继续作为独立模块保留。原件在 Library 归档一次、由 Projects 或 Assets 引用的做法仍是待确认建议。

## 计划中的工作方式

打开 Dashboard 查看今天要处理的任务，进入 Projects 更新进度。通过 Intelligence 整理选定的内容，在 Laboratory 中试用实验性工具。

首个可用版本聚焦一条日常流程：创建项目、添加任务、在控制台查看待办并完成任务。刷新页面后仍能看到保存的结果。

## 技术规划

- 使用 React 和 TypeScript 构建界面，使用 Vite 提供开发与构建环境。
- 资料库使用 Dexie.js 访问 IndexedDB。项目和任务的持久化仍在规划中。
- 使用 Git 管理版本，通过 GitHub 托管仓库。

## 文档导航

| 想了解的问题 | 文档 |
| --- | --- |
| 为什么做这个工作台？ | [项目蓝图](docs/BLUEPRINT.md) |
| 六个模块分别负责什么？ | [功能清单](docs/FEATURES.md) |
| 下一阶段交付什么？ | [开发路线图](docs/ROADMAP.md) |
| 如何参与开发和维护文档？ | [开发规范](docs/DEVELOPMENT.md) |
| 界面和数据如何组织？ | [技术方案](docs/TECHNICAL.md) |
