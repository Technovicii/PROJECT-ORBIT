import { useId, useLayoutEffect, useRef, useState, useEffect, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, Trash2 } from 'lucide-react'
import { boardDeleteInfo, canvasErrorMessage } from './storage'
import type { Board } from './model'
import { CanvasThumbnail } from './CanvasThumbnail'

export function BoardTime({ value }: { value: number }) {
  return <time dateTime={new Date(value).toISOString()}>{new Date(value).toLocaleString('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  })}</time>
}

export interface MenuChoice { text: string; icon: ReactNode; action(): void; danger?: boolean; hint?: string }
export function BoardMenu({ anchor, choices, close }: {
  anchor: HTMLButtonElement; choices: MenuChoice[]; close(restore: boolean): void
}) {
  const hintId = useId()
  const ref = useRef<HTMLDivElement>(null)
  const latest = useRef(close)
  useLayoutEffect(() => { latest.current = close })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    function position() {
      if (!el || !anchor.isConnected) { latest.current(false); return }
      const r = anchor.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight
      el.style.left = Math.max(6, Math.min(innerWidth - w - 6, r.right - w)) + 'px'
      el.style.top = Math.max(6, Math.min(innerHeight - h - 6, r.bottom + h + 10 <= innerHeight ? r.bottom + 4 : r.top - h - 4)) + 'px'
    }
    position(); el.querySelector('button')?.focus({ preventScroll: true })
    const outside = (e: PointerEvent) => { const path = e.composedPath(); if (!path.includes(el) && !path.includes(anchor)) latest.current(false) }
    const focusOutside = (e: FocusEvent) => { if (!el.contains(e.target as Node) && e.target !== anchor) latest.current(false) }
    window.addEventListener('pointerdown', outside, true); window.addEventListener('focusin', focusOutside)
    window.addEventListener('resize', position); window.addEventListener('scroll', position, true)
    return () => { window.removeEventListener('pointerdown', outside, true); window.removeEventListener('focusin', focusOutside)
      window.removeEventListener('resize', position); window.removeEventListener('scroll', position, true) }
  }, [anchor])
  return createPortal(<div role="menu" aria-label="画布操作" className="cc-menu" ref={ref} onKeyDown={e => {
    if (e.key === 'Escape' || e.key === 'Tab') {
      if (e.key === 'Escape') e.preventDefault()
      e.stopPropagation(); close(true); return
    }
    const buttons = [...e.currentTarget.querySelectorAll('button')], i = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const next = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 : null
    if (next !== null) { e.preventDefault(); buttons[(next + buttons.length) % buttons.length]?.focus() }
  }}>{choices.map(({ text, icon, action, danger, hint }, i) => <div key={text} role="none">
    {danger && i > 0 && <div role="separator" />}
    <button type="button" role="menuitem" aria-describedby={hint ? hintId : undefined} className={danger ? 'cc-danger' : undefined} onClick={() => { close(true); action() }}>
      {icon}{text}</button>{hint && <small className="cc-menu-hint" id={hintId}>{hint}</small>}</div>)}</div>, document.body)
}

export function BoardPurgeDialog({ board, current, busy, failure, cancel, confirm }: {
  board: Board; current: boolean; busy: boolean; failure: string; cancel(): void; confirm(): void
}) {
  const ref = useRef<HTMLDialogElement>(null), safe = useRef<HTMLButtonElement>(null)
  const titleId = useId(), descId = useId()
  const [info, setInfo] = useState<{ nodeCount: number; imageCount: number } | null>(null)
  const [error, setError] = useState(''), [attempt, setAttempt] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current; el?.showModal(); safe.current?.focus()
    return () => el?.close()
  }, [])
  useEffect(() => {
    if (!current) return
    let live = true
    boardDeleteInfo(board.id, board.revision).then(value => { if (live) setInfo(value) }, reason => { if (live) setError(canvasErrorMessage(reason)) })
    return () => { live = false }
  }, [board, current, attempt])
  return <dialog className="cc-dialog" ref={ref} aria-labelledby={titleId} aria-describedby={descId}
    onCancel={e => { e.preventDefault(); if (!busy) cancel() }}>
    <div className="cc-dialog-label"><AlertTriangle aria-hidden="true" /> 不可撤销的操作</div>
    <h2 id={titleId}>永久删除画布</h2>
    <div className="cc-dialog-board"><span className="cc-dialog-preview"><CanvasThumbnail board={board} /></span>
      <div><strong>{board.title}</strong><small>移入于 <BoardTime value={board.deletedAt!} /></small>
      {info ? <small>节点 {info.nodeCount} 个 · 图片 {info.imageCount} 个</small> : current && !error && <small>正在核对节点和图片…</small>}</div></div>
    <p id={descId}>此画布及其节点、连线、图片和视角将从本机删除。永久删除后无法恢复。</p>
    {!current ? <p role="alert">画布状态已变化，未执行删除。请取消并在刷新后的列表重新核对。</p>
      : error && <p role="alert">{error} <button onClick={() => { setError(''); setAttempt(n => n + 1) }}>重试读取</button></p>}
    {failure && <p role="alert">{failure}</p>}
    <div className="cc-dialog-actions"><button type="button" ref={safe} disabled={busy} onClick={cancel}>取消</button>
      <button type="button" className="cc-danger" disabled={busy || !current || !info || !!error} onClick={confirm}>
        <Trash2 aria-hidden="true" />{busy ? '正在删除…' : '永久删除'}</button></div>
  </dialog>
}
