import { useRef, useLayoutEffect, type FormEvent } from 'react'
import { Check, Pencil, X } from 'lucide-react'
import type { Board } from './model'
import type { CanvasNameController } from './useCanvasName'

export function CanvasNameInput({ name }: { name: CanvasNameController }) {
  const input = useRef<HTMLInputElement>(null)
  const composingEnter = useRef(false)
  useLayoutEffect(() => { input.current?.focus(); input.current?.select() }, [name.editing?.id])
  function submit(e: FormEvent) { e.preventDefault(); if (!name.conflict && !composingEnter.current) void name.act() }
  return <div className="canvas-name-box">
    <form className="canvas-name-form" onSubmit={submit}>
      <input ref={input} aria-label="画布名称" aria-invalid={!!name.error} readOnly={name.busy}
        value={name.draft} onChange={e => name.setDraft(e.target.value)}
        onKeyUp={() => { composingEnter.current = false }}
        onKeyDown={e => {
          composingEnter.current = e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229
          if (composingEnter.current) return
          if (e.key === 'Escape') { e.preventDefault(); name.cancel() }
        }} />
      {!name.conflict && <button type="submit" disabled={name.busy} aria-label="确认名称" title="确认名称"><Check /></button>}
      <button type="button" aria-label="取消名称" title="取消名称" disabled={name.busy} onClick={name.cancel}><X /></button>
    </form>
    {name.error && <div className="canvas-name-error" role="alert">
      {name.conflict ? <>另一标签页已修改名称。你的输入仍在；可以重新加载，或用此名称新建空白画布。</> : name.error}
      {name.conflict && <div><button disabled={name.busy} onClick={() => void name.act('reload')}>重新加载名称</button>
        <button disabled={name.busy} onClick={() => void name.act('copy')}>另存为新画布</button></div>}
    </div>}
  </div>
}

export function CanvasTitleButton({ board, onClick }: { board: Board; onClick: () => void }) {
  return <button className="canvas-current-title" aria-label="重命名画布" title={board.title + ' · 重命名'} onClick={onClick}>
    <span>{board.title}</span><Pencil aria-hidden="true" />
  </button>
}
