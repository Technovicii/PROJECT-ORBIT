import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowUpRight, ChevronRight, FileImage, FileText, HardDrive, Search } from 'lucide-react'
import { library } from '../navigation'
import { formatSize } from './filePolicy'
import { DEFAULT_SECTIONS, filterLibraryEntries, libraryService, storageMessage, trashToken, type TrashToken, type LibraryEntry, type LibrarySection } from './libraryService'
import { LibraryBackup } from './LibraryBackup'
import { LibraryImport } from './LibraryImport'
import { FileDetails } from './FileDetails'
import { FilePreviewDialog } from './preview/FilePreviewDialog'
import { SectionNav } from './SectionNav'
import { useQuota } from './useQuota'
import { StorageCenter, type StorageView } from './StorageCenter'
import { TrashView } from './TrashView'
import { summarizeStorage, formatStorageBytes } from './storageStats'
import './library.css'
import './storageManagement.css'

const date = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })
type Scope = string | null | undefined

export function LibraryPage({ children }: { children: ReactNode }) {
  const [catalog, setCatalog] = useState<LibraryEntry[]>()
  const files = useMemo(() => catalog?.filter(entry => entry.deletedAt === undefined), [catalog])
  const trash = useMemo(() => catalog?.filter(entry => entry.deletedAt !== undefined) ?? [], [catalog])
  const stats = useMemo(() => summarizeStorage(catalog ?? []), [catalog])
  const [view, setView] = useState<StorageView>('files')
  const [focus, setFocus] = useState<'largest'>()
  const [importBusy, setImportBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [undo, setUndo] = useState<TrashToken>()
  const [undoBusy, setUndoBusy] = useState(false)
  const page = useRef<HTMLElement>(null)
  const position = useRef(0)
  const previousView = useRef(view)
  const quota = useQuota(!!catalog && !importBusy, [view, stats.activeCount, stats.trashCount, stats.totalStoredBytes].join(':'))
  useEffect(() => {
    if (!undo) return
    const timer = window.setTimeout(() => setUndo(undefined), 8000)
    return () => clearTimeout(timer)
  }, [undo])
  const [sections, setSections] = useState<LibrarySection[]>()
  const [scope, setScope] = useState<Scope>()
  const [query, setQuery] = useState('')
  const [preview, setPreview] = useState<{ id: string, fromDetails?: boolean }>()
  const trigger = useRef<HTMLButtonElement | null>(null)
  const [returnToDetails, setReturnToDetails] = useState(false)
  const [selected, setSelected] = useState<string>()
  const [entryError, setEntryError] = useState('')
  const [sectionError, setSectionError] = useState('')
  const error = entryError || sectionError
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let alive = true
    const fail = (record: (msg: string) => void, reason: unknown) => {
      if (!alive) return
      record(storageMessage(reason))
      setPreview(undefined)
      setSelected(undefined)
    }
    const stopFiles = libraryService.watchAllEntries(next => {
      if (!alive) return
      setCatalog(next)
      setEntryError('')
      const active = new Set(next.filter(f=>f.deletedAt === undefined).map(f=>f.id))
      // Invalidate even the stored identity so an external restore cannot reopen a stale viewer.
      setPreview(prev => prev && active.has(prev.id) ? prev : undefined)
      setSelected(prev => prev && active.has(prev) ? prev : undefined)
    }, reason => fail(setEntryError, reason))
    const stopSections = libraryService.watchSections(list => {
      if (alive) { setSections(list); setSectionError('') }
    }, reason => fail(setSectionError, reason))
    return () => { alive = false; stopFiles(); stopSections() }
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

  const sectionName = (id: string | null) => id === null ? '未分类' : sectionNames.get(id) ?? '原板块已不存在'
  function changeView(next: StorageView, jump?: 'largest') {
    if (next === view) return
    if (view === 'files') position.current = page.current?.closest('main')?.scrollTop ?? 0
    setFocus(jump)
    setSelected(undefined); setPreview(undefined); setReturnToDetails(false)
    setView(next)
  }
  useLayoutEffect(() => {
    if (previousView.current === view) return
    previousView.current = view
    const main = page.current?.closest('main')
    if (!main) return
    main.scrollTop = view === 'files' ? position.current : 0
    const heading = view === 'files' ? '#results-heading' : view === 'trash' ? '#trash-heading' : '#storage-heading'
    main.querySelector<HTMLElement>(heading)?.focus({preventScroll:true})
  }, [view])
  function locate(id: string) {
    if (!files?.some(f => f.id === id)) { setNotice('这份资料已不在当前列表，请查看回收站或刷新。'); return }
    setPreview(undefined); setReturnToDetails(false); setSelected(id)
  }
  async function move(entry: LibraryEntry) {
    const token = await libraryService.moveToTrash(entry.id)
    setUndo(token)
    setNotice(`「${entry.displayName}」已移入回收站，仍占用空间。`)
  }
  async function restore(token: TrashToken, show: boolean) {
    try {
      const result = await libraryService.restoreFromTrash([token])
      setNotice(result.unclassified ? '资料已恢复。原板块已不存在，现放在未分类。' : '资料已恢复到原位置。')
      if (show) { setReturnToDetails(false); setSelected(token.id) }
      return true
    } catch (e) { setNotice(storageMessage(e)); return false }
  }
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
    <section ref={page} className="library" data-module={library.id} aria-label="个人资料库">
      <div hidden={view !== 'files'}>
      <LibraryImport sectionName={sectionName} onFile={locate} onBusy={setImportBusy} available={quota.sample?.remaining}
        onLargest={() => changeView('storage', 'largest')} onTrash={()=>changeView('trash')}
        onRestore={async entry => { try { return await restore(trashToken(entry),true) } catch(e) { setNotice(storageMessage(e)); return false } } }/>
      <div className="library-backup-entry">
        <p className="library-note local-note">
          <HardDrive aria-hidden="true" />资料仅保存在当前浏览器。清除站点数据会丢失副本，请保留原件和独立备份。
        </p>
        <LibraryBackup files={files} sections={sections?.filter(section=>!DEFAULT_SECTIONS.some(s=>s.id===section.id)).length}
          trashCount={stats.trashCount} trashBytes={stats.trashStoredBytes} onTrash={()=>changeView('trash')} />
      </div>
      {catalog && <button className="storage-summary" aria-label="打开存储管理" onClick={()=>changeView('storage')}>
        <HardDrive aria-hidden="true"/><span>资料库载荷 <b>{formatStorageBytes(stats.totalStoredBytes)}</b> · 压缩节省 <b>{formatStorageBytes(stats.savedBytes)}</b>{stats.unverifiedCount ? ' · 部分数据待核实' : ''}</span><ArrowUpRight aria-hidden="true"/></button>}
      </div>
      {notice && <div className="storage-notice" role="status"><span>{notice}</span>
        {undo && <button className="library-action" disabled={undoBusy} onClick={async () => {
          setUndoBusy(true)
          try { await restore(undo, false) } finally { setUndo(undefined); setUndoBusy(false) }
        }}>撤销</button>}
        <button className="storage-quiet" aria-label="关闭提示" onClick={()=>{setNotice('');setUndo(undefined)}}>关闭</button></div>}
      {error ? (
        <div role="alert">
          无法加载资料库。{error}
          <button className="library-action" onClick={() => { setEntryError(''); setSectionError(''); setAttempt(attempt + 1) }}>重新加载</button>
        </div>
      ) : !files || !sections ? <p role="status">正在读取资料…</p> : (
        <div className="library-browser">
          <SectionNav sections={sections} scope={scope} counts={counts} onSelect={value => { setScope(value); changeView('files') }}
            view={view} manage={changeView} trashCount={stats.trashCount}/>
          {view === 'storage' ? <StorageCenter stats={stats} quota={quota} sectionName={sectionName} focus={focus} onBack={()=>changeView('files')}
            onTrash={()=>changeView('trash')} onFile={locate} move={async entry => { try { await move(entry) } catch(e) { setNotice(storageMessage(e)) } }} />
            : view === 'trash' ? <TrashView trash={trash} sectionName={sectionName} onBack={()=>changeView('files')}/> : (
          <section className="library-files" aria-labelledby="results-heading">
            <header className="library-results-header">
              <div className="library-results-title">
                <h3 id="results-heading" tabIndex={-1}><bdi>{scopeName}</bdi></h3>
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
                  const imported = new Date(file.importedAt)
                  const Icon = typeof file.type === 'string' && file.type.startsWith('image/') ? FileImage : FileText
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
                        {Number.isFinite(imported.getTime()) ? <time dateTime={imported.toISOString()}>{date.format(imported)}</time> : <small>导入时间待核实</small>}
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
          </section>)}
        </div>
      )}
      {entry && sections && <FileDetails key={entry.id} entry={entry} sections={sections}
        focusPreview={returnToDetails} onMove={move}
        onPreview={() => { setSelected(undefined); setPreview({ id: entry.id, fromDetails: true }) }}
        onClose={() => setSelected(undefined)} />}
      {previewEntry && <FilePreviewDialog entry={previewEntry} onClose={closePreview} />}
    </section>
  )
}
