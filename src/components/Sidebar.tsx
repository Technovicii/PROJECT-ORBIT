import { X } from 'lucide-react'
import { version } from '../../package.json'
import { dashboard, pageLabel, settings, tools, workspace, type Navigate, type Page } from '../navigation'

type Props = { page: Page, onNavigate: Navigate, onClose?: () => void }

export function Sidebar({ page, onNavigate, onClose }: Props) {
  function navLink(item: Page) {
    return (
      <button key={item.id} className="nav-link"
        aria-label={item.id === 'bookmarks' ? pageLabel(item) : undefined}
        aria-current={item.id === page.id ? 'page' : undefined}
        onClick={() => onNavigate(item)}>
        <item.icon />{item.id === 'bookmarks'
          ? <span className="bookmarks-nav-label">{item.name} <span>{item.title}</span></span>
          : pageLabel(item)}
      </button>
    )
  }

  return (
    <nav className="sidebar" aria-label="主导航">
      <div className="brand">
        <svg viewBox="0 0 44 44" fill="none" stroke="currentColor" aria-hidden="true">
          <circle cx="22" cy="22" r="13.5" strokeWidth="2.8" />
          <ellipse cx="22" cy="22" rx="23" ry="6" transform="rotate(-34 22 22)" strokeWidth="2" />
          <circle cx="39" cy="8.3" r="2.6" fill="currentColor" stroke="none" />
        </svg>
        ORBIT
        {onClose && <button className="icon-button" aria-label="关闭导航" onClick={onClose}><X /></button>}
      </div>
      <div className="nav-group">
        <span className="nav-caption">Overview</span>
        {navLink(dashboard)}
      </div>
      <div className="nav-group">
        <span className="nav-caption">Workspace</span>
        {[...workspace, ...tools].map(navLink)}
      </div>
      <div className="nav-footer">
        {navLink(settings)}
        <span className="version">v{version}</span>
      </div>
    </nav>
  )
}
