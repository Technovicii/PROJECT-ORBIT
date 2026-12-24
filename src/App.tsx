import { useState } from 'react'
import { LibraryImportProvider } from './library/LibraryImport'
import { MainLayout } from './layouts/MainLayout'
import { dashboard, type Page } from './navigation'
import { PageContent } from './pages/PageContent'

export default function App() {
  const [page, setPage] = useState<Page>(dashboard)

  return (
    <LibraryImportProvider>
      <MainLayout page={page} onNavigate={setPage}>
        <PageContent page={page} onNavigate={setPage} />
      </MainLayout>
    </LibraryImportProvider>
  )
}
