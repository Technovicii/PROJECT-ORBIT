import { useCallback, useEffect, useRef, useState } from 'react'
import type { RegisterLeaveGuard } from '../navigation'
import { CanvasUnavailableError, canvasErrorMessage, loadBoard } from './storage'
import { CanvasWorkspace, type CanvasSession } from './CanvasWorkspace'
import { CanvasCatalog } from './CanvasCatalog'
import { newCatalogView } from './catalogView'
import './canvas.css'

const lastBoardKey = 'orbit.canvas.lastBoard'
const lastGenerationKey = 'orbit.canvas.lastBoardGeneration'
function rememberedGeneration() { try { return sessionStorage.getItem(lastGenerationKey) ?? undefined } catch { return undefined } }
function lastBoard() { try { return sessionStorage.getItem(lastBoardKey) } catch { return null } }
function rememberBoard(id: string | null, generation?: string) {
  try {
    if (id === null) { sessionStorage.removeItem(lastBoardKey); sessionStorage.removeItem(lastGenerationKey) }
    else { sessionStorage.setItem(lastBoardKey, id); sessionStorage.setItem(lastGenerationKey, generation ?? '') }
  }
  catch { /* Board selection in this page works without session storage. */ }
}
type Target = { id: string; edit: boolean; remembered?: boolean }

export default function CanvasPage({ registerLeaveGuard }: { registerLeaveGuard: RegisterLeaveGuard }) {
  const [catalogView] = useState(newCatalogView)
  const [catalogMessage, setCatalogMessage] = useState('')
  const currentTarget = useRef<Target | null>(null)
  const [target, setTarget] = useState<Target | null>(() => { const id = lastBoard(); return id ? { id, edit: false, remembered: true } : null })
  const [session, setSession] = useState<CanvasSession | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    currentTarget.current = target
    if (!target) return
    let live = true
    loadBoard(target.id).then(loaded => {
      if (!live || currentTarget.current !== target) return
      // A suspended tab may miss the remove/restore pair entirely. Do not resume
      // its obsolete session (legacy boards have no lifecycle until first removal).
      if (target.remembered && (rememberedGeneration() ?? '') !== (loaded.board.lifecycle ?? '')) {
        if (lastBoard() === target.id) rememberBoard(null)
        setTarget(null); setSession(null); setCatalogMessage('上次打开的画布状态已变化，请从列表重新打开。'); return
      }
      rememberBoard(target.id, loaded.board.lifecycle); setSession(loaded)
    }, e => {
      if (!live || currentTarget.current !== target) return
      if (e instanceof CanvasUnavailableError) {
        if (lastBoard() === target.id) rememberBoard(null)
        setTarget(null); setSession(null); setError(''); setCatalogMessage(canvasErrorMessage(e))
      } else setError(canvasErrorMessage(e))
    })
    return () => { live = false }
  }, [target, attempt])
  const back = useCallback(() => { currentTarget.current = null; rememberBoard(null); setCatalogMessage(''); setTarget(null); setSession(null); setError('') }, [])
  const open = useCallback((id: string, edit: boolean) => { currentTarget.current = null; setCatalogMessage(''); setError(''); setSession(null); setTarget({ id, edit }) }, [])
  if (!target) return <CanvasCatalog view={catalogView} initialMessage={catalogMessage} open={open} registerLeaveGuard={registerLeaveGuard} />
  if (session?.board.id === target.id) return <CanvasWorkspace key={target.id} session={session}
      editOnOpen={target.edit} onExit={back} registerLeaveGuard={registerLeaveGuard} />
  return <section className="canvas-load"><button onClick={back}>返回画布列表</button>
    {error ? <div role="alert">{error} <button onClick={() => { setError(''); setAttempt(n => n + 1) }}>重试</button></div> : <p role="status">正在打开画布…</p>}
  </section>
}
