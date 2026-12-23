import { Bell, Menu, Search } from 'lucide-react'
import { ThemeSwitcher } from './ThemeSwitcher'

export function Header({ name, onMenu }: { name: string, onMenu: () => void }) {
  return (
    <header className="topbar">
      <div className="topbar-inner">
        <button className="icon-button menu-toggle" aria-label="打开导航" onClick={onMenu}>
          <Menu />
        </button>
        <h1>{name}</h1>
        <div className="toolbar">
          <button className="search" disabled aria-label="搜索（暂未开放）">
            <Search /><span>搜索工作台</span>
          </button>
          <ThemeSwitcher />
          <button className="icon-button" disabled aria-label="通知（暂未开放）"><Bell /></button>
          <span className="divider" />
          <span className="avatar" role="img" aria-label="用户头像占位" />
        </div>
      </div>
    </header>
  )
}
