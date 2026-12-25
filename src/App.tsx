import { useCallback, useRef, useState } from 'react'
import { LibraryImportProvider } from './library/LibraryImport'
import { MainLayout } from './layouts/MainLayout'
import { dashboard, type Page, type RegisterLeaveGuard } from './navigation'
import { PageContent } from './pages/PageContent'

export default function App() {
  const [page, setPage] = useState<Page>(dashboard)

  const leaveGuard = useRef<(() => boolean) | null>(null)
  const registerLeaveGuard: RegisterLeaveGuard = useCallback(guard => { leaveGuard.current = guard }, [])
  function navigate(next: Page) {
    if (next.id !== page.id && (!leaveGuard.current || leaveGuard.current())) setPage(next)
  }

  return (
    <LibraryImportProvider>
      <MainLayout page={page} onNavigate={navigate}>
        <PageContent page={page} onNavigate={navigate} registerLeaveGuard={registerLeaveGuard} />
      </MainLayout>
    </LibraryImportProvider>
  )
}
