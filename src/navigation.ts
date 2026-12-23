import {
  BookOpen, Boxes, FlaskConical, FolderKanban, LayoutDashboard, Settings, Sparkles,
} from 'lucide-react'

export const dashboard = {
  id: 'dashboard', name: 'Dashboard', icon: LayoutDashboard,
} as const

export const workspace = [
  { id: 'projects', name: 'Projects', icon: FolderKanban, title: '项目与任务', description: '拆分目标，跟踪每一步的进度' },
  { id: 'knowledge', name: 'Knowledge', icon: BookOpen, title: '个人知识库', description: '记录笔记，整理灵感与参考资料' },
] as const

export const tools = [
  { id: 'intelligence', name: 'Intelligence', icon: Sparkles, title: 'AI 智能中心', description: '借助 AI 提炼重点与行动项' },
  { id: 'assets', name: 'Assets', icon: Boxes, title: '数字资产', description: '集中管理文件、链接与素材' },
  { id: 'laboratory', name: 'Laboratory', icon: FlaskConical, title: '工具实验室', description: '探索新工具与实验性插件' },
] as const

export const settings = {
  id: 'settings', name: 'Settings', icon: Settings, title: '偏好设置',
  description: '你可以在顶部切换主题，更多偏好设置正在规划中',
} as const

export type Module = typeof workspace[number] | typeof tools[number] | typeof settings
export type Page = typeof dashboard | Module
export type Navigate = (page: Page) => void
