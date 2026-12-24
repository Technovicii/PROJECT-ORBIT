import { useEffect, useRef, type ReactNode } from 'react'
import { Sidebar } from '../components/Sidebar'
import { Header } from '../components/Header'
import { pageLabel, type Navigate, type Page } from '../navigation'

type Props = { page: Page, onNavigate: Navigate, children: ReactNode }

export function MainLayout({ page, onNavigate, children }: Props) {
  const drawer = useRef<HTMLDialogElement>(null)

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
    <div className="shell">
      <aside><Sidebar page={page} onNavigate={navigate} /></aside>
      <dialog ref={drawer} aria-label="移动导航"
        onClick={event => { if (event.target === event.currentTarget) drawer.current?.close() }}>
        <Sidebar page={page} onNavigate={navigate} onClose={() => drawer.current?.close()} />
      </dialog>
      <div className="workspace">
        <Header name={pageLabel(page)} onMenu={() => drawer.current?.showModal()} />
        <main key={page.id}>{children}</main>
      </div>
    </div>
  )
}
