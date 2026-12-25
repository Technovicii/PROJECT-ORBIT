import { Menu, PanelLeftClose, PanelLeftOpen, Search } from 'lucide-react'
import { ReminderCenter } from '../reminders/ReminderCenter'
import { ThemeSwitcher } from './ThemeSwitcher'

type Props = {
  name: string; onMenu: () => void; drawerOpen: boolean; sidebarExpanded: boolean
  onToggleSidebar: () => void; onViewTask: (taskId: string) => Promise<boolean>
}

export function Header({ name, onMenu, drawerOpen, sidebarExpanded, onToggleSidebar, onViewTask }: Props) {
  const sidebarLabel = sidebarExpanded ? '隐藏侧边栏' : '显示侧边栏'
  return (
    <header className="topbar">
      <div className="topbar-inner">
        <button className="icon-button menu-toggle" aria-label="打开导航" aria-controls="mobile-navigation" aria-expanded={drawerOpen} onClick={onMenu}>
          <Menu />
        </button>
        <button className="icon-button sidebar-toggle" aria-label={sidebarLabel} title={sidebarLabel}
          aria-controls="desktop-sidebar" aria-expanded={sidebarExpanded} onClick={onToggleSidebar}>
          {sidebarExpanded ? <PanelLeftClose /> : <PanelLeftOpen />}
        </button>
        <h1>{name}</h1>
        <div className="toolbar">
          <button className="search" disabled aria-label="搜索（暂未开放）">
            <Search /><span>搜索工作台</span>
          </button>
          <ThemeSwitcher />
          <ReminderCenter onViewTask={onViewTask} />
          <span className="divider" />
          <span className="avatar" role="img" aria-label="用户头像占位" />
        </div>
      </div>
    </header>
  )
}
