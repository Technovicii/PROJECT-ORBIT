import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Frame, Pencil, Plus } from 'lucide-react'
import { useCanvasGuard } from './useCanvasGuard'
import type { RegisterLeaveGuard } from '../navigation'
import type { Board } from './model'
import { canvasErrorMessage, createBoard, listBoards, loadBoard } from './storage'
import { CanvasWorkspace, type CanvasSession } from './CanvasWorkspace'
import { CanvasNameInput } from './CanvasName'
import { useCanvasName } from './useCanvasName'
import './canvas.css'

const lastBoardKey = 'orbit.canvas.lastBoard'
function lastBoard() { try { return sessionStorage.getItem(lastBoardKey) } catch { return null } }
function rememberBoard(id: string | null) {
  try { if (id === null) sessionStorage.removeItem(lastBoardKey); else sessionStorage.setItem(lastBoardKey, id) }
  catch { /* Board selection in this page works without session storage. */ }
}
type Target = { id: string; edit: boolean }

function CanvasCatalog({ open, registerLeaveGuard }: {
  open: (id: string, edit: boolean) => void; registerLeaveGuard: RegisterLeaveGuard
}) {
  const [boards, setBoards] = useState<Board[] | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [attempt, retry] = useState(0)
  const [creating, setCreating] = useState(false)
  const mutation = useRef(false)
  const [readFailed, setReadFailed] = useState(false)
  useEffect(() => {
    let live = true
    listBoards().then(rows => {
      if (live) { setBoards(rows); setError(''); setReadFailed(false) }
    }, e => { if (live) { setError(canvasErrorMessage(e)); setReadFailed(true) } })
    return () => { live = false }
  }, [attempt])
  const refreshRow = (board: Board) => setBoards(previous => {
    const rows = [...(previous ?? []).filter(b => b.id !== board.id), board]
    return rows.sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id))
  })
  const name = useCanvasName(refreshRow, copy => { refreshRow(copy); setNotice('已另存为新画布，原画布未被覆盖。') })
  function canLeave() {
    if (mutation.current || name.blocked()) { setNotice('请先完成或取消名称编辑，等本地保存结束后再继续。'); return false }
    return true
  }
  useCanvasGuard(registerLeaveGuard, () => mutation.current || name.blocked(), canLeave)
  async function create() {
    if (!canLeave() || mutation.current) return
    mutation.current = true; setCreating(true); setError('')
    try {
      const board = await createBoard()
      open(board.id, true)
    } catch (e) { setError(canvasErrorMessage(e)); setReadFailed(false) }
    finally { mutation.current = false; setCreating(false) }
  }
  return <section className="canvas-catalog" aria-labelledby="canvas-catalog-title">
    <div className="canvas-catalog-inner">
      <header><div><div className="canvas-overline" aria-hidden="true">WORKSPACE / CANVAS</div>
        <h2 id="canvas-catalog-title">我的画布</h2></div>
        <button className="canvas-primary" onClick={() => void create()} disabled={creating || boards === null || readFailed}><Plus />{creating ? '正在新建…' : '新建画布'}</button></header>
      {error && <div role="alert" className="canvas-list-message">{error} <button onClick={() => readFailed ? retry(n => n + 1) : void create()}>重试</button></div>}
      {notice && <p role="status" className="canvas-list-message">{notice}</p>}
      {boards === null ? !error && <p role="status">正在读取本地画布…</p> : boards.length === 0
        ? <div className="canvas-empty"><Frame aria-hidden="true" /><p>新建一张画布，从一片可以自由移动和缩放的空白开始。</p></div>
        : <div className="canvas-board-list">{boards.map(board => <article key={board.id} data-board-id={board.id} className="canvas-card">
          <div className="canvas-miniature" aria-hidden="true"><Frame /></div>
          <div className="canvas-card-text">{name.editing?.id === board.id ? <CanvasNameInput name={name} /> : <h3>{board.title}</h3>}
            <p>内容更新于 <time dateTime={new Date(board.updatedAt).toISOString()}>{new Date(board.updatedAt).toLocaleString('zh-CN', { hour12: false })}</time></p>
          </div>
          <div className="canvas-card-actions">
            <button disabled={creating} onClick={() => { if (canLeave()) open(board.id, false) }}>打开<ArrowUpRight /></button>
            <button disabled={creating} onClick={() => { if (canLeave()) { setNotice(''); name.begin(board) } }}><Pencil />重命名</button>
          </div>
        </article>)}</div>}
    </div>
  </section>
}

export default function CanvasPage({ registerLeaveGuard }: { registerLeaveGuard: RegisterLeaveGuard }) {
  const [target, setTarget] = useState<Target | null>(() => { const id = lastBoard(); return id ? { id, edit: false } : null })
  const [session, setSession] = useState<CanvasSession | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!target) return
    let live = true
    loadBoard(target.id).then(loaded => {
      if (live) { rememberBoard(target.id); setSession(loaded) }
    }, e => { if (live) setError(canvasErrorMessage(e)) })
    return () => { live = false }
  }, [target, attempt])
  const back = useCallback(() => { rememberBoard(null); setTarget(null); setSession(null); setError('') }, [])
  const open = useCallback((id: string, edit: boolean) => { setError(''); setSession(null); setTarget({ id, edit }) }, [])
  if (!target) return <CanvasCatalog open={open} registerLeaveGuard={registerLeaveGuard} />
  if (session?.board.id === target.id) return <CanvasWorkspace key={target.id} session={session}
      editOnOpen={target.edit} onExit={back} registerLeaveGuard={registerLeaveGuard} />
  return <section className="canvas-load"><button onClick={back}>返回画布列表</button>
    {error ? <div role="alert">{error} <button onClick={() => { setError(''); setAttempt(n => n + 1) }}>重试</button></div> : <p role="status">正在打开画布…</p>}
  </section>
}
