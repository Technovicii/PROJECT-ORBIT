# PROJECT ORBIT

PROJECT ORBIT 是一个个人智能工作台（Personal Intelligent Workspace），计划把日常任务、项目资料和常用工具集中在一个工作空间里。

**当前版本 V0.0.1 · 项目规划阶段**

仓库目前包含项目文档和 Git 忽略规则。尚未初始化应用工程，没有可运行的页面、安装依赖或启动命令。

## 计划中的工作方式

打开 Dashboard 查看今天要处理的任务，进入 Projects 更新进度。后续可从项目中查阅 Knowledge 里的笔记、找到 Assets 中的资料，并通过 Intelligence 整理选定的内容。实验性工具放在 Laboratory 中试用。

首个可用版本聚焦一条日常流程：创建项目、添加任务、在控制台查看待办并完成任务。刷新页面后仍能看到保存的结果。

## 技术规划

- 使用 React 和 TypeScript 构建界面，使用 Vite 提供开发与构建环境。
- 使用 Dexie.js 访问 IndexedDB，在浏览器本地保存数据。
- 使用 Git 管理版本，通过 GitHub 托管仓库。

## 文档导航

| 想了解的问题 | 文档 |
| --- | --- |
| 为什么做这个工作台？ | [项目蓝图](docs/BLUEPRINT.md) |
| 六个模块分别负责什么？ | [功能清单](docs/FEATURES.md) |
| 下一阶段交付什么？ | [开发路线图](docs/ROADMAP.md) |
| 如何参与开发和维护文档？ | [开发规范](docs/DEVELOPMENT.md) |
| 界面和数据如何组织？ | [技术方案](docs/TECHNICAL.md) |
