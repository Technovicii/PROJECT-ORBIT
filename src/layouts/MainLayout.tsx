import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Sidebar } from '../components/Sidebar'
import { Header } from '../components/Header'
import { pageLabel, type Navigate, type Page } from '../navigation'

const sidebarPreferenceKey = 'orbit.shell.desktopSidebar'
function initialSidebarExpanded() {
  try { return localStorage.getItem(sidebarPreferenceKey) !== 'hidden' }
  catch { return true }
}

type Props = { page: Page, onNavigate: Navigate, onViewTask: (taskId: string) => Promise<boolean>, children: ReactNode }

export function MainLayout({ page, onNavigate, onViewTask, children }: Props) {
  const drawer = useRef<HTMLDialogElement>(null)
  const [sidebarExpanded, setSidebarExpanded] = useState(initialSidebarExpanded)
  const [drawerOpen, setDrawerOpen] = useState(false)

  function toggleSidebar() {
    // This control is desktop-only; mobile drawer never mutates the preference.
    if (!matchMedia('(min-width: 900px)').matches) return
    const expanded = !sidebarExpanded
    setSidebarExpanded(expanded)
    try { localStorage.setItem(sidebarPreferenceKey, expanded ? 'expanded' : 'hidden') }
    catch { /* The in-memory session preference still works. */ }
  }
  function openDrawer() {
    if (matchMedia('(min-width: 900px)').matches || !drawer.current || drawer.current.open) return
    drawer.current.showModal()
    setDrawerOpen(true)
  }

  useEffect(() => {
    const desktop = matchMedia('(min-width: 900px)')
    const closeDrawer = () => { if (desktop.matches) drawer.current?.close() }
    desktop.addEventListener('change', closeDrawer)
    return () => desktop.removeEventListener('change', closeDrawer)
  }, [])

  function navigate(next: Page) {
    drawer.current?.close()
    onNavigate(next)
  }

  return (
    <div className="shell" data-sidebar-expanded={sidebarExpanded}>
      <aside id="desktop-sidebar" inert={!sidebarExpanded}><Sidebar page={page} onNavigate={navigate} /></aside>
      <dialog id="mobile-navigation" ref={drawer} aria-label="移动导航" onClose={() => setDrawerOpen(false)}
        onClick={event => { if (event.target === event.currentTarget) drawer.current?.close() }}>
        <Sidebar page={page} onNavigate={navigate} onClose={() => drawer.current?.close()} />
      </dialog>
      <div className="workspace">
        <Header name={pageLabel(page)} onMenu={openDrawer} drawerOpen={drawerOpen}
          sidebarExpanded={sidebarExpanded} onToggleSidebar={toggleSidebar} onViewTask={onViewTask} />
        <main key={page.id} className={page.id === 'canvas' ? 'canvas-main' : undefined}>{children}</main>
      </div>
    </div>
  )
}
