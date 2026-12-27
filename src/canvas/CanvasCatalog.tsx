import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArchiveRestore, ArrowUpRight, FileArchive, FolderOpen, Copy, Ellipsis, Frame, Pencil, Plus, Search, Trash2, X } from 'lucide-react'
import { canvasModule } from './canvasModule'
import type { RegisterLeaveGuard } from '../navigation'
import type { Board } from './model'
import { canvasErrorMessage, copyBoard, createBoard, purgeBoard, restoreBoard, subscribeBoards, trashBoard } from './storage'
import { useCanvasGuard } from './useCanvasGuard'
import { useCanvasName } from './useCanvasName'
import { CanvasNameInput } from './CanvasName'
import { CanvasThumbnail } from './CanvasThumbnail'
import { BoardMenu, BoardPurgeDialog, BoardTime, type MenuChoice } from './CanvasCatalogActions'
import { newCatalogView, sortBoards, sortOptions, trashSort, type Sort, type Tab } from './catalogView'
import './canvasCatalog.css'
import './canvasExport.css'
const loadTransferDialog=canvasModule(()=>import('./CanvasTransferDialog').then(m=>({default:m.CanvasTransferDialog})))

type Note = { text: string; board?: Board; copy?: boolean }
type Undo = { board: Board; expires: number }
type Intent = { type: 'trash' | 'restore' | 'copy'; board: Board } | { type: 'create' }
type Failure = { intent: Intent; text: string; expires?: number }
type Menu = { board: Board; anchor: HTMLButtonElement }
const folded = (s: string) => s.trim().toLocaleLowerCase('zh-CN')

export function CanvasCatalog({ open, registerLeaveGuard, view, initialMessage }: {
  open: (id: string, edit: boolean) => void; registerLeaveGuard: RegisterLeaveGuard; view: ReturnType<typeof newCatalogView>; initialMessage: string
}) {
  const [CanvasTransferDialog] = useState(() => lazy(loadTransferDialog))
  const [transfer,setTransfer]=useState<Board|'import'|null>(null)
  const [boards, setBoards] = useState<Board[] | null>(null), [readError, setReadError] = useState(''), [attempt, reload] = useState(0)
  const [tab, setTab] = useState<Tab>(view.currentTab), [search, setSearch] = useState(() => view.filters(tab).search), [query, setQuery] = useState(search)
  const [sort, setSort] = useState<Sort>(() => view.filters(tab).sort), [menu, setMenu] = useState<Menu | null>(null)
  const [decision, setDecision] = useState<Board | null>(null), [decisionError, setDecisionError] = useState('')
  const [failure, setFailure] = useState<Failure | null>(null), [notice, setNotice] = useState<Note | null>(initialMessage ? { text: initialMessage } : null)
  const [undos, setUndos] = useState<Undo[]>([]), [busy, setBusy] = useState(false)
  const lock = useRef(false), composing = useRef(false), scroller = useRef<HTMLElement>(null)
  const segment = useRef<HTMLButtonElement>(null), focusAfter = useRef<string | null>(null)
  const nextAfter = useRef<string | null>(null), renameFocus = useRef<string | null>(null)
  const firstScroll = useRef(true), currentMenu = useRef<Menu | null>(null)
  useLayoutEffect(() => { currentMenu.current = menu }, [menu])
  useEffect(() => {
    let live = true
    const stop = subscribeBoards(rows => {
      if (!live) return
      const current = currentMenu.current
      if (current && !rows.some(b => b.id === current.board.id && b.revision === current.board.revision)) {
        focusAfter.current = current.board.id; setMenu(null)
      }
      setBoards(rows); setReadError('')
    },
      e => { if (live) setReadError(canvasErrorMessage(e)) })
    return () => { live = false; stop() }
  }, [attempt])
  useEffect(() => {
    if (!undos.length) return
    const delay = Math.max(0, Math.min(...undos.map(u => u.expires)) - Date.now())
    const id = window.setTimeout(() => setUndos(prev => prev.filter(u => u.expires > Date.now())), delay)
    return () => clearTimeout(id)
  }, [undos])
  // Subscribe once to the canonical list: a delayed mutation result must never
  // overwrite a newer cross-tab snapshot in the rendered rows.
  const transition = useRef<{ id: string; next: string | null; visible: boolean; reveal?: boolean } | null>(null)
  const name = useCanvasName(() => {}, copy => { setNotice({ text: '已按当前名称新建空白画布，原画布未被覆盖。', board: copy }) })
  function canLeave() {
    if(transfer)return false
    if (!lock.current && !decision && !name.blocked()) return true
    if (!decision) setNotice({ text: lock.current ? '正在保存，请稍候。' : '请先保存或取消名称编辑。' })
    return false
  }
  useCanvasGuard(registerLeaveGuard, () => lock.current || name.blocked(), canLeave)
  const { active, trashed } = useMemo(() => {
    const active: Board[] = [], trashed: Board[] = []
    for (const b of boards ?? []) (b.deletedAt === undefined ? active : trashed).push(b)
    return { active, trashed }
  }, [boards])
  const source = tab === 'active' ? active : trashed
  const items = useMemo(() => { const needle = folded(query); return sortBoards(source.filter(b => folded(b.title).includes(needle)), sort) }, [source, query, sort])
  const ready = boards !== null && !readError
  function menuButton(id: string | null) {
    return id ? scroller.current?.querySelector<HTMLButtonElement>('[data-board-id="' + CSS.escape(id) + '"] .cc-more') : null
  }
  function refocus(id: string | null) { const el = menuButton(id) ?? segment.current; el?.focus({ preventScroll: true }) }
  useLayoutEffect(() => {
    if (!ready) return
    const el = scroller.current
    if (el) el.scrollTop = view.filters(tab).scroll
    const prior = firstScroll.current ? view.takeFocus() : undefined
    if (prior) refocus(prior)
    firstScroll.current = false
  }, [tab, ready, view])
  useLayoutEffect(() => {
    const pending = transition.current
    if (pending && items.some(b => b.id === pending.id) === pending.visible) {
      refocus(pending.next)
      if (pending.reveal) menuButton(pending.next)?.scrollIntoView({ block: 'nearest' })
      transition.current = null
    }
    if (focusAfter.current !== null) {
      refocus(focusAfter.current); focusAfter.current = null
    }
    if (renameFocus.current && !name.editing) {
      refocus(renameFocus.current); renameFocus.current = null
    }
  })
  function recordNext(id: string) {
    const at = items.findIndex(b => b.id === id)
    nextAfter.current = at < 0 ? null : items[at + 1]?.id ?? items[at - 1]?.id ?? null
  }
  function switchTab(next: Tab) {
    if (tab === next || !canLeave()) return
    view.update(tab, { scroll: scroller.current?.scrollTop ?? 0 })
    setMenu(null); transition.current = null; name.cancel(); composing.current = false; view.select(next)
    setTab(next); setSearch(view.filters(next).search); setQuery(view.filters(next).search); setSort(view.filters(next).sort)
  }
  function changeSearch(value: string, commit: boolean) {
    setSearch(value)
    if (commit) { view.update(tab, { search: value }); setQuery(value); if (scroller.current) scroller.current.scrollTop = 0 }
  }
  function go(board: Board, edit: boolean) {
    if (!canLeave()) return
    view.remember(board.id); view.update(tab, { scroll: scroller.current?.scrollTop ?? 0 }); open(board.id, edit)
  }
  async function run(intent: Intent, expires?: number) {
    if (!ready || !canLeave() || lock.current) return
    if (expires !== undefined && Date.now() >= expires) {
      setFailure(null); setNotice({ text: '撤销时间已到，可以在回收站恢复画布。' }); return
    }
    lock.current = true; setBusy(true); setFailure(null); setNotice(null)
    try {
      if (intent.type === 'create') {
        const b = await createBoard(); view.remember(b.id); open(b.id, true)
      } else {
        const b = intent.board
        recordNext(b.id)
        if (intent.type === 'trash') {
          const deleted = await trashBoard(b.id, b.revision)
          setUndos(prev => [...prev.filter(u => u.board.id !== b.id), { board: deleted, expires: Date.now() + 8000 }])
          transition.current = { id: b.id, next: nextAfter.current, visible: false }
        } else if (intent.type === 'restore') {
          const restored = await restoreBoard(b.id, b.revision)
          setUndos(prev => prev.filter(u => !(u.board.id === b.id && u.board.revision === b.revision)))
          transition.current = { id: b.id, next: tab === 'trash' ? nextAfter.current : b.id, visible: tab !== 'trash' && folded(restored.title).includes(folded(query)) }; setNotice({ text: '已恢复「' + restored.title + '」。', board: restored })
        } else {
          const copy = await copyBoard(b.id, b.revision)
          // A long source title can be shortened to fit the suffix; its copy may no longer match a search.
          if (!folded(copy.title).includes(folded(query))) changeSearch('', true)
          transition.current = { id: copy.id, next: copy.id, visible: true, reveal: true }; setNotice({ text: '已创建独立副本「' + copy.title + '」。', board: copy, copy: true })
        }
      }
    } catch (e) { setFailure({ intent, text: canvasErrorMessage(e), expires }) }
    finally { lock.current = false; setBusy(false) }
  }
  function startRename(b: Board) {
    if (canLeave()) { setNotice(null); renameFocus.current = b.id; name.begin(b) }
  }
  function closeDecision(id: string | null) { setDecision(null); setDecisionError(''); focusAfter.current = id ?? '' }
  async function destroy() {
    const b = decision
    if (!ready || !b || lock.current) return
    lock.current = true; setBusy(true); setDecisionError('')
    try {
      await purgeBoard(b.id, b.revision); closeDecision(nextAfter.current)
      transition.current = { id: b.id, next: nextAfter.current, visible: false }
      setUndos(prev => prev.filter(u => u.board.id !== b.id)); setNotice({ text: '已永久删除「' + b.title + '」。' })
    } catch (e) { setDecisionError(canvasErrorMessage(e)); reload(n => n + 1) }
    finally { lock.current = false; setBusy(false) }
  }
  const detachedDraft = name.editing && (!items.some(b => b.id === name.editing!.id) || !!readError)
  const menuChoices: MenuChoice[] = menu ? menu.board.deletedAt !== undefined
    ? [{ text: '永久删除', icon: <Trash2 />, danger: true, action: () => {
      recordNext(menu.board.id); setDecisionError(''); setDecision(menu.board)
    } }]
    : [{ text: '重命名', icon: <Pencil />, action: () => startRename(menu.board) },
       { text: '创建副本', hint: '图片会独立存储，图多时会增加本地占用。', icon: <Copy />, action: () => void run({type:'copy', board:menu.board}) },
       { text:'保存可编辑副本', icon:<FileArchive/>,action:()=>setTransfer(menu.board) },
       { text: '移入回收站', icon: <Trash2 />, danger: true, action: () => void run({type:'trash', board:menu.board}) }] : []
  const liveNote = notice?.board && active.find(b => b.id === notice.board?.id)
  return <section className="canvas-catalog cc" aria-labelledby="canvas-catalog-title" ref={scroller}
    onScroll={e => { if (ready) view.update(tab, { scroll: e.currentTarget.scrollTop }) }}>
    <div className="canvas-catalog-inner">
      <header><div><div className="canvas-overline" aria-hidden="true">WORKSPACE / CANVAS</div>
        <h2 id="canvas-catalog-title">{tab === 'active' ? '我的画布' : '回收站'}</h2>
        <p className="cc-intro">{tab === 'active' ? '在本机整理想法、草图与方案。' : '移入回收站仍占用本地空间，永久删除后无法恢复。'}</p></div>
        {tab === 'active' && <div className="cx-catalog-actions"><button type="button" onClick={()=>{if(canLeave())setTransfer('import')}} disabled={!ready||busy}><FolderOpen/>导入</button><button type="button" className="canvas-primary" onClick={() => void run({type:'create'})} disabled={!ready || busy}><Plus />新建画布</button></div>}</header>
      <div className="cc-tabs" role="group" aria-label="画布列表">
        {(['active','trash'] as const).map(t => <button type="button" key={t} ref={t === tab ? segment : undefined} aria-pressed={t === tab} onClick={() => switchTab(t)}>
          {t === 'active' ? <Frame /> : <Trash2 />}{t === 'active' ? '我的画布' : '回收站'} <span>{ready ? (t === 'active' ? active.length : trashed.length) : '…'}</span></button>)}</div>
      <div className="cc-filters"><label className="cc-search"><Search aria-hidden="true" /><input type="search" aria-label="搜索画布" placeholder="按名称搜索画布"
        value={search} onCompositionStart={() => { composing.current = true }} onCompositionEnd={e => { composing.current = false; changeSearch(e.currentTarget.value, true) }}
        onChange={e => changeSearch(e.target.value, !composing.current)} />{search && <button aria-label="清除搜索" onClick={() => changeSearch('', true)}><X /></button>}</label>
        <select aria-label="画布排序" value={sort} onChange={e => { const s = e.target.value as Sort; view.update(tab, { sort: s }); setSort(s); if(scroller.current) scroller.current.scrollTop = 0 }}>
          {(tab === 'active' ? sortOptions : trashSort).map(([v,label]) => <option value={v} key={v}>{label}</option>)}</select></div>
      {detachedDraft && <aside className="canvas-list-message"><p>画布不在当前列表；名称草稿仍保留。</p><CanvasNameInput name={name} /></aside>}
      {readError ? <div className="canvas-empty" role="alert"><Frame /><strong>无法读取画布列表</strong><p>{readError}</p><button onClick={() => { setReadError(''); setBoards(null); reload(n => n + 1) }}>重试</button></div>
        : !boards ? <p role="status">正在读取本地画布…</p>
        : !items.length ? <div className="canvas-empty"><Frame aria-hidden="true" /><strong>{source.length ? '没有匹配的画布' : tab === 'trash' ? '回收站为空' : '还没有画布'}</strong>
            <p>{source.length ? '试试其他名称，或清除搜索。' : tab === 'trash' ? '移入回收站的画布会保留在这里，直到你永久删除。' : '新建一张画布，从一片可以自由移动和缩放的空白开始。'}</p>
            {source.length > 0 && <button onClick={() => changeSearch('', true)}>显示全部</button>}</div>
        : <div className="canvas-board-list">{items.map(board => <article className="canvas-card" data-board-id={board.id} key={board.id}>
          {tab === 'active' ? <button className="cc-preview" aria-label="打开" title={'打开「' + board.title + '」'} onClick={() => go(board, false)}><CanvasThumbnail board={board} /></button>
            : <div className="cc-preview"><CanvasThumbnail board={board} /></div>}
          <div className="cc-details"><div className="cc-card-heading">
            {name.editing?.id === board.id && tab === 'active' ? <CanvasNameInput name={name} /> : <h3>{tab === 'active'
              ? <button title={board.title} onClick={() => go(board, false)}>{board.title}</button> : board.title}</h3>}
            <button type="button" className="cc-more" aria-label="更多操作" title="更多操作" aria-haspopup="menu" aria-expanded={menu?.board.id === board.id}
              disabled={busy} onClick={e => { if (menu?.board.id === board.id) setMenu(null); else if (canLeave()) setMenu({ board, anchor: e.currentTarget }) }}><Ellipsis /></button>
          </div><div className="cc-meta"><p>{tab === 'active' ? '修改于 ' : '移入于 '}<BoardTime value={board.deletedAt ?? board.updatedAt} /></p>
            {tab === 'trash' && <button className="cc-restore" disabled={busy} onClick={() => void run({type:'restore',board})}><ArchiveRestore />恢复</button>}</div></div>
        </article>)}</div>}
      {(undos.length > 0 || failure || notice) && <div className="cc-feedback">
        {undos.map(({ board, expires }) => <div key={board.id + board.revision} className="cc-toast"><span role="status">「{board.title}」已移入回收站</span>
          <button disabled={busy || !ready} onClick={() => void run({type:'restore',board}, expires)}>撤销</button></div>)}
        {notice && <div className="cc-toast"><span role="status">{notice.text}</span>{liveNote && <button onClick={() => go(liveNote, false)}>查看画布<ArrowUpRight /></button>}
          {liveNote && notice.copy && tab === 'active' && <button onClick={() => startRename(liveNote)}>重命名</button>}
          <button className="cc-dismiss" aria-label="关闭提示" onClick={() => setNotice(null)}><X /></button></div>}
        {failure && <div className="cc-toast" role="alert"><span>{failure.text}</span><button disabled={!ready || busy} onClick={() => void run(failure.intent, failure.expires)}>重试</button>
          <button className="cc-dismiss" aria-label="关闭错误提示" onClick={() => setFailure(null)}><X /></button></div>}
      </div>}
    </div>
    {menu && <BoardMenu anchor={menu.anchor} choices={menuChoices} close={restore => { setMenu(null); if (restore) refocus(menu.board.id) }} />}
    {transfer&&<Suspense fallback={<p className="cx-pending" role="status">正在准备文件工具…</p>}><CanvasTransferDialog board={transfer==='import'?undefined:transfer}
      close={()=>{setTransfer(null);if(transfer!=='import')focusAfter.current=transfer.id}}
      openBoard={b=>{setTransfer(null);view.remember(b.id);view.update(tab,{scroll:scroller.current?.scrollTop??0});open(b.id,false)}}/></Suspense>}
    {decision && <BoardPurgeDialog board={decision} current={ready && trashed.some(b => b.id === decision.id && b.revision === decision.revision)}
      busy={busy} failure={decisionError} confirm={() => void destroy()} cancel={() => closeDecision(decision.id)} />}
  </section>
}
