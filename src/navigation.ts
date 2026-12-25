import {
  Archive, Boxes, PanelsTopLeft, FlaskConical, FolderKanban, LayoutDashboard, ListChecks, Settings, Sparkles,
} from 'lucide-react'

export const dashboard = {
  id: 'dashboard', name: 'Dashboard', icon: LayoutDashboard,
} as const

// 保留原模块标识，显示名称与内部导航独立。
export const library = {
  id: 'knowledge', name: 'Library', icon: Archive, title: '个人资料库',
  description: '归档和查找个人电子文件',
} as const

export const tasks = {
  id: 'tasks', name: 'Tasks', icon: ListChecks, title: '任务中心',
  description: '记录待办，查看截止时间',
} as const

export const canvas = {
  id: 'canvas', name: 'Canvas', icon: PanelsTopLeft, title: '无限画布',
  description: '在无限空间整理创意与灵感',
} as const

export const workspace = [
  tasks,
  { id: 'projects', name: 'Projects', icon: FolderKanban, title: '项目管理', description: '整理项目目标与阶段进度' },
  library,
  canvas,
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

export function pageLabel(page: Page) {
  return page.id === library.id || page.id === tasks.id || page.id === canvas.id ? `${page.name} ${page.title}` : page.name
}

export type RegisterLeaveGuard = (guard: (() => boolean) | null) => void
