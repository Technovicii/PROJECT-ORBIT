import { useCallback, useEffect, useRef, useState } from 'react'
import { LibraryImportProvider } from './library/LibraryImport'
import { MainLayout } from './layouts/MainLayout'
import { canvas, dashboard, tasks, type Page, type RegisterLeaveGuard } from './navigation'
import { PageContent } from './pages/PageContent'
import type { TaskRevealRequest } from './tasks/taskReveal'

const currentCanvasKey = 'orbit.shell.canvasActive'
function initialPage(): Page {
  try { return sessionStorage.getItem(currentCanvasKey) === '1' ? canvas : dashboard }
  catch { return dashboard }
}

export default function App() {
  const [page, setPage] = useState<Page>(initialPage)
  useEffect(() => {
    try {
      if (page.id === canvas.id) sessionStorage.setItem(currentCanvasKey, '1')
      else sessionStorage.removeItem(currentCanvasKey)
    } catch { /* Session storage unavailable: navigation still works. */ }
  }, [page.id])
  const [revealRequest, setRevealRequest] = useState<TaskRevealRequest | null>(null)
  const pendingReveal = useRef<TaskRevealRequest | null>(null)
  useEffect(() => () => { pendingReveal.current?.resolve(false) }, [])

  const leaveGuard = useRef<(() => boolean) | null>(null)
  const registerLeaveGuard: RegisterLeaveGuard = useCallback(guard => { leaveGuard.current = guard }, [])
  function navigate(next: Page) {
    if (next.id !== page.id && (!leaveGuard.current || leaveGuard.current())) {
      pendingReveal.current?.resolve(false)
      setPage(next)
    }
  }

  function viewTask(taskId: string): Promise<boolean> {
    // A notification action is settled by Tasks only after stable-ID focus.
    // Do not replace an in-flight action or bypass either module's leave guard.
    if (pendingReveal.current) return Promise.resolve(false)
    if (page.id !== tasks.id && leaveGuard.current && !leaveGuard.current()) return Promise.resolve(false)
    return new Promise<boolean>(resolve => {
      const request: TaskRevealRequest = { taskId, resolve: ok => {
        if (pendingReveal.current !== request) return
        pendingReveal.current = null
        setRevealRequest(null)
        resolve(ok)
      } }
      pendingReveal.current = request
      setRevealRequest(request)
      if (page.id !== tasks.id) setPage(tasks)
    })
  }

  return (
    <LibraryImportProvider>
      <MainLayout page={page} onNavigate={navigate} onViewTask={viewTask}>
        <PageContent page={page} onNavigate={navigate} registerLeaveGuard={registerLeaveGuard} revealRequest={revealRequest} />
      </MainLayout>
    </LibraryImportProvider>
  )
}
