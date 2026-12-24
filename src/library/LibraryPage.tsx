import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronRight, FileImage, FileText, HardDrive, Search } from 'lucide-react'
import { library } from '../navigation'
import { formatSize } from './filePolicy'
import { filterLibraryEntries, libraryService, storageMessage, type LibraryEntry, type LibrarySection } from './libraryService'
import { LibraryBackup } from './LibraryBackup'
import { LibraryImport } from './LibraryImport'
import { FileDetails } from './FileDetails'
import { FilePreviewDialog } from './preview/FilePreviewDialog'
import { SectionNav } from './SectionNav'
import './library.css'

const date = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })
type Scope = string | null | undefined

export function LibraryPage({ children }: { children: ReactNode }) {
  const [files, setFiles] = useState<LibraryEntry[]>()
  const [sections, setSections] = useState<LibrarySection[]>()
  const [scope, setScope] = useState<Scope>()
  const [query, setQuery] = useState('')
  const [preview, setPreview] = useState<{ id: string, fromDetails?: boolean }>()
  const trigger = useRef<HTMLButtonElement | null>(null)
  const [returnToDetails, setReturnToDetails] = useState(false)
  const [selected, setSelected] = useState<string>()
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const fail = (reason: unknown) => setError(storageMessage(reason))
    const stopFiles = libraryService.watchEntries(setFiles, fail)
    const stopSections = libraryService.watchSections(setSections, fail)
    return () => { stopFiles(); stopSections() }
  }, [attempt])

  const sectionNames = useMemo(() => new Map(sections?.map(({ id, name }) => [id, name])), [sections])
  const counts = useMemo(() => {
    const counts = new Map<Scope, number>([[undefined, files?.length ?? 0]])
    for (const { sectionId } of files ?? []) counts.set(sectionId, (counts.get(sectionId) ?? 0) + 1)
    return counts
  }, [files])
  const visible = useMemo(() => filterLibraryEntries(files ?? [], scope, query), [files, scope, query])
  const scopeName = scope === undefined ? '全部资料' : scope === null ? '未分类' : sectionNames.get(scope) ?? '当前板块'
  const entry = files?.find(file => file.id === selected)
  const previewEntry = files?.find(file => file.id === preview?.id)
  const filtered = scope !== undefined || !!query

  function closePreview() {
    setPreview(undefined)
    if (preview?.fromDetails) {
      setReturnToDetails(true)
      setSelected(preview.id)
    } else {
      const target = trigger.current
      if (target?.isConnected) target.focus({ preventScroll: true })
      else document.querySelector<HTMLInputElement>('.library-search input')?.focus({ preventScroll: true })
    }
  }

  function resetFilters() {
    setScope(undefined)
    setQuery('')
  }

  return (
    <section className="library" data-module={library.id} aria-labelledby="library-heading">
      <LibraryImport />
      <div className="library-backup-entry">
        <p className="library-note local-note">
          <HardDrive aria-hidden="true" />资料仅保存在当前浏览器。清除站点数据会丢失副本，请保留原件和独立备份。
        </p>
        <LibraryBackup files={files} sections={sections?.length} />
      </div>
      {error ? (
        <div role="alert">
          无法加载资料库。{error}
          <button className="library-action" onClick={() => { setError(''); setAttempt(attempt + 1) }}>重新加载</button>
        </div>
      ) : !files || !sections ? <p role="status">正在读取资料…</p> : (
        <div className="library-browser">
          <SectionNav sections={sections} scope={scope} counts={counts} onSelect={setScope} />
          <section className="library-files" aria-labelledby="results-heading">
            <header className="library-results-header">
              <div className="library-results-title">
                <h3 id="results-heading"><bdi>{scopeName}</bdi></h3>
                <small aria-live="polite">{visible.length} 份资料</small>
              </div>
              <div className="library-search-tools">
                <label className="library-search">
                  <Search aria-hidden="true" />
                  <input type="search" aria-label="搜索资料" placeholder="搜索显示名、原文件名或标签"
                    value={query} onChange={event => setQuery(event.target.value)} />
                </label>
                {filtered && <button className="library-action" onClick={resetFilters}>清除筛选</button>}
              </div>
              <small className="library-note">搜索范围：<bdi>{scopeName}</bdi></small>
            </header>
            {visible.length ? (
              <ul aria-label="已保存文件">
                {visible.map(file => {
                  const Icon = file.type.startsWith('image/') ? FileImage : FileText
                  const section = file.sectionId ? sectionNames.get(file.sectionId) ?? '未知板块' : '未分类'
                  return (
                    <li className="library-file-row" key={file.id}>
                      <button className="library-row" onClick={() => { setReturnToDetails(false); setSelected(file.id) }} aria-haspopup="dialog">
                        <span className="module-icon"><Icon aria-hidden="true" /></span>
                        <span className="library-name">
                          <strong><bdi>{file.displayName}</bdi></strong>
                          <small>{file.displayName === file.name ? '显示名同原文件名' : <>原文件：<bdi>{file.name}</bdi></>}</small>
                          <small><bdi>{section}</bdi> · {formatSize(file.size)} · 编号 {file.id.slice(0, 8)}</small>
                          {file.tags.length > 0 && <span className="library-tags">{file.tags.map(tag => <bdi key={tag}>{tag}</bdi>)}</span>}
                        </span>
                        <time dateTime={new Date(file.importedAt).toISOString()}>{date.format(file.importedAt)}</time>
                        <ChevronRight aria-hidden="true" />
                      </button>
                      <button type="button" className="library-row-preview" aria-haspopup="dialog"
                        aria-label={`预览：${file.displayName}`} aria-expanded={previewEntry?.id === file.id}
                        onClick={event => { trigger.current = event.currentTarget; setPreview({ id: file.id }) }}>预览</button>
                    </li>
                  )
                })}
              </ul>
            ) : (
              <div className="placeholder library-empty">
                {children}
                <h3>{query.trim() ? '没有匹配的资料' : files.length ? '这个板块还是空的' : '还没有文件'}</h3>
                <p>{query.trim() ? '试试原文件名或标签，或清除筛选返回全部资料。' : files.length
                  ? '从「全部资料」打开文件详情，选择「编辑资料」即可更换主板块。'
                  : '点击「添加资料」导入第一份文件。新资料先放入「未分类」，可在详情中整理。'}</p>
              </div>
            )}
          </section>
        </div>
      )}
      {entry && sections && <FileDetails key={entry.id} entry={entry} sections={sections}
        focusPreview={returnToDetails}
        onPreview={() => { setSelected(undefined); setPreview({ id: entry.id, fromDetails: true }) }}
        onClose={() => setSelected(undefined)} />}
      {previewEntry && <FilePreviewDialog entry={previewEntry} onClose={closePreview} />}
    </section>
  )
}
