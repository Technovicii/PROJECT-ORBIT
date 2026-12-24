import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, RotateCcw, Search, Trash2 } from 'lucide-react'
import { catalogKey } from './libraryCatalog'
import { libraryService, storageMessage, trashToken, type LibraryEntry, type TrashToken } from './libraryService'
import { formatStorageBytes as size, measureEntry } from './storageStats'

type Request = { scope: 'all' | 'selected', tokens: TrashToken[], name?: string, bytes: number, unknown: number }
type Props = { trash: LibraryEntry[], sectionName: (id: string | null) => string, onBack: () => void }
const revision = (file: LibraryEntry) => JSON.stringify([file.id, file.deletedAt, file.trashRevision])
function restorable(entry: LibraryEntry) {
  try { trashToken(entry); return true } catch { return false }
}
const date = new Intl.DateTimeFormat('zh-CN', {dateStyle:'medium', timeStyle:'short'})

function PurgeConfirm({ request, close, confirm }: {request: Request, close: () => void, confirm: () => Promise<void>}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const lock = useRef(false)
  const [busy, setBusy] = useState(false)
  const n = request.tokens.length
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    cancel.current?.focus()
    return () => element.close()
  }, [])
  async function submit() {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    await confirm()
  }
  return <dialog ref={dialog} className="library-details purge-dialog" aria-labelledby="purge-title" aria-describedby="purge-warning"
    onCancel={e => {e.preventDefault(); if (!lock.current) close()}}>
    <span className="storage-kicker">回收站 / 不可逆操作</span>
    <h2 id="purge-title">确认永久删除</h2>
    <div id="purge-warning"><p>{request.scope === 'all' ? '清空整个回收站（包括未显示的文件）' : '删除所选资料'}：</p>
      <p>将永久删除 {n} 份资料{request.name && <>「<bdi>{request.name}</bdi>」</>}，预计释放 {size(request.bytes)} 文件内容{request.unknown > 0 ? `（另有 ${request.unknown} 份大小待核实）` : ''}。此操作无法撤销。</p></div>
    <p className="library-note">浏览器可能稍后才更新空间估算。若资料发生变动，操作将停止。</p>
    <div className="library-buttons"><button className="library-action" ref={cancel} disabled={busy} onClick={close}>取消</button>
      <button className="library-action danger" disabled={busy} onClick={submit}>永久删除 {n} 份</button></div>
  </dialog>
}

export function TrashView({trash, sectionName, onBack}: Props) {
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<'date'|'size'>('date')
  const [marks, setMarks] = useState<Set<string>>(() => new Set())
  const [request, setRequest] = useState<Request>()
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const title = useRef<HTMLHeadingElement>(null)
  const restoreFocus = useRef<HTMLElement | null>(null)
  const visible = useMemo(() => trash.filter(f => !catalogKey(query) || [f.displayName,f.name,...f.tags].some(s=>catalogKey(s).includes(catalogKey(query)))).sort((a,b) => sort === 'size'
    ? (measureEntry(b)?.storedBytes ?? -1) - (measureEntry(a)?.storedBytes ?? -1) || (b.deletedAt! - a.deletedAt!)
    : b.deletedAt! - a.deletedAt!), [trash, query, sort])
  // Selection follows the exact deletion occurrence, not the filename or even just the id.
  const eligible = visible.filter(restorable)
  const selected = eligible.filter(f => marks.has(revision(f)))
  const invalid = trash.reduce((n,f)=>n + Number(!restorable(f)),0)
  function mark(file: LibraryEntry) {
    setMarks(prev => {
      const next = new Set(prev), key = revision(file)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }
  function openConfirm(entries: LibraryEntry[], scope: Request['scope']) {
    if (!entries.length || lock.current) return
    restoreFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    let bytes = 0, unknown = 0
    for (const e of entries) { const m = measureEntry(e); if (m) bytes += m.storedBytes; else unknown++ }
    setError('')
    try { setRequest({scope, tokens: entries.map(trashToken), name:entries.length === 1 ? entries[0].displayName : undefined, bytes, unknown}) }
    catch (e) { setError(storageMessage(e)) }
  }
  function dismissRequest() {
    setRequest(undefined)
    requestAnimationFrame(() => {
      if (restoreFocus.current?.isConnected && restoreFocus.current.getClientRects().length) restoreFocus.current.focus({preventScroll:true})
      else title.current?.focus({preventScroll:true})
    })
  }
  async function restore(files: LibraryEntry[]) {
    if (lock.current || !files.length) return
    lock.current = true
    setBusy(true); setError(''); setNotice('')
    try {
      const {restored, unclassified} = await libraryService.restoreFromTrash(files.map(trashToken))
      setNotice(`已恢复 ${restored} 份资料。` + (unclassified ? `${unclassified} 份因原板块不存在，已放入未分类。` : ''))
      setMarks(new Set())
    } catch (e) { setError(storageMessage(e)) }
    finally { lock.current = false; setBusy(false) }
  }
  async function confirm() {
    if (!request || lock.current) return
    lock.current = true
    setBusy(true); setError(''); setNotice('')
    try {
      const count = await libraryService.purgeTrash(request.tokens, request.scope)
      setNotice(`已永久删除 ${count} 份资料。站点用量以浏览器估算为准。`)
      setMarks(new Set())
    } catch (e) { setError(storageMessage(e)) }
    finally { lock.current = false; setBusy(false); dismissRequest() }
  }
  return <section className="storage-view" aria-labelledby="trash-heading">
    <header className="storage-header"><div><span className="storage-kicker">个人资料库 / 恢复与清理</span>
      <h2 id="trash-heading" ref={title} tabIndex={-1}>回收站</h2></div>
      <button className="library-action" onClick={onBack}><ArrowLeft aria-hidden="true"/>返回资料列表</button></header>
    <div className="storage-card">
      <div className="storage-card-heading"><h3><Trash2 aria-hidden="true"/>待恢复资料 · {trash.length} 份</h3>
        <button className="library-action" disabled={!trash.length || busy || invalid > 0} onClick={() => openConfirm(trash,'all')}>清空回收站</button></div>
      <p className="library-note">移入回收站仍占用空间，不会自动清空，也不包含在常规备份中。清除浏览器站点数据也会清除回收站，请保留独立备份。</p>
      {invalid > 0 && <p className="storage-caution">{invalid} 份删除状态待核实。已禁用这些资料的恢复、永久删除及清空回收站；其他资料仍可单独处理。</p>}
      <div className="trash-tools">
        <label className="library-search"><Search aria-hidden="true"/><input aria-label="搜索回收站" type="search" placeholder="搜索名称或标签"
          value={query} onChange={e => {setQuery(e.target.value); setMarks(new Set())}}/></label>
        <label className="storage-select">排序<select value={sort} onChange={e => setSort(e.target.value as typeof sort)}>
          <option value="date">最近删除优先</option><option value="size">占用最大优先</option></select></label>
      </div>
      {visible.length > 0 && <div className="trash-batch">
        <label><input type="checkbox" aria-label="选择当前结果" disabled={!eligible.length} checked={eligible.length > 0 && selected.length === eligible.length}
          onChange={e => setMarks(new Set(e.target.checked ? eligible.map(revision) : []))}/> 选择当前结果</label>
        <small>已选 {selected.length} / {visible.length}</small>
        <button className="library-action" disabled={busy || !selected.length} onClick={() => void restore(selected)}>恢复所选</button>
        <button className="library-action" disabled={busy || !selected.length} onClick={() => openConfirm(selected,'selected')}>删除所选</button>
      </div>}
      {visible.length ? <ul className="storage-items trash-list" aria-label="回收站资料">{visible.map(entry => {
        const m = measureEntry(entry), when = new Date(entry.deletedAt!), valid = restorable(entry)
        return <li key={entry.id}><input type="checkbox" aria-label={`选择：${entry.displayName}`} disabled={!valid} checked={valid && marks.has(revision(entry))} onChange={() => mark(entry)}/>
          <div className="storage-item-main"><strong><bdi title={entry.displayName}>{entry.displayName}</bdi></strong>
            <small>原位置：{sectionName(entry.sectionId)} · 占用 {m ? size(m.storedBytes) : '待核实'}</small>
            <small>删除于 {valid ? <time dateTime={when.toISOString()}>{date.format(when)}</time> : '日期待核实'}</small></div>
          <div className="trash-actions"><button className="library-action" disabled={busy || !valid} onClick={() => void restore([entry])}><RotateCcw aria-hidden="true"/>恢复</button>
            <details><summary>更多操作</summary><button className="library-action danger" disabled={busy || !valid} onClick={()=>openConfirm([entry],'selected')}>永久删除</button></details>
          </div></li>
      })}</ul> : <p className="trash-empty">{trash.length ? '没有符合搜索条件的资料。' : '回收站为空。移入这里的资料可以原样恢复。'}</p>}
      {notice && <p role="status">{notice}</p>}{error && <p role="alert">{error}</p>}
    </div>
    {request && <PurgeConfirm request={request} close={dismissRequest} confirm={confirm}/>}
  </section>
}
