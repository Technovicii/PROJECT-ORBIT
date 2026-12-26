import './canvasSessionRecovery.css'
import { useLayoutEffect, useRef, useState } from 'react'
import type { RegisterLeaveGuard } from '../navigation'
import { useCanvasGuard } from './useCanvasGuard'
import { clearTextDraft } from './textDraft'

export type Recovery = {
  reason: string
  fields: { label: string; value: string }[]
  files: { name: string; blob: Blob }[]
}

// Only allocate an object URL when the person requests the original local file.
// The browser owns the download once started; the transient URL is then released.
function download(file: Recovery['files'][number]) {
  const url = URL.createObjectURL(file.blob)
  try {
    const link = document.createElement('a')
    link.href = url; link.download = file.name; link.click()
  } finally { window.setTimeout(() => URL.revokeObjectURL(url), 1000) }
}

export function CanvasSessionRecovery({ recovery, boardId, title, onExit, registerLeaveGuard }: {
  recovery: Recovery; boardId: string; title: string; onExit: () => void; registerLeaveGuard: RegisterLeaveGuard
}) {
  const dirty = !!(recovery.fields.length || recovery.files.length)
  const [confirm, setConfirm] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const discard = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => { heading.current?.focus() }, [])
  useLayoutEffect(() => { if (confirm) cancel.current?.focus() }, [confirm])
  useCanvasGuard(registerLeaveGuard, () => dirty, () => {
    if (dirty) heading.current?.focus()
    return !dirty
  })
  function leave() {
    // Explicit discard also retires any pre-deletion sessionStorage draft.
    // Generation checks still prevent recovery into a new lifetime if storage
    // was disabled or could not be cleared.
    try { clearTextDraft(boardId) } catch { /* Optional per-tab draft cache. */ }
    onExit()
  }
  function keep() { setConfirm(false); requestAnimationFrame(() => discard.current?.focus()) }
  return <section className="canvas-load canvas-session-recovery" data-canvas-invalid-session aria-labelledby="canvas-session-ended">
    <h2 id="canvas-session-ended" tabIndex={-1} ref={heading}>画布编辑已停止</h2>
    <p role="alert">「{title}」{recovery.reason}。旧会话不会继续保存，也不会自动恢复这张画布。</p>
    {dirty ? <>
      <p>未保存的内容仍在本页。请先复制需要的草稿或下载图片；这些内容不会写回画布。</p>
      {recovery.fields.map(({ label, value }, i) => <label key={i}>{label}<textarea aria-label={label} readOnly value={value}
        onFocus={e => e.currentTarget.select()} /></label>)}
      {recovery.files.map((file, i) => <button key={i} onClick={() => download(file)}>下载待导入图片：{file.name}</button>)}
      {!confirm ? <button ref={discard} onClick={() => setConfirm(true)}>放弃草稿并返回列表</button> :
        <div role="group" aria-label="确认放弃未保存内容" onKeyDown={e => { if (e.key === 'Escape') keep() }}>
          <p>放弃后，无法从这里找回未保存的内容。</p>
          <button ref={cancel} onClick={keep}>保留草稿</button>
          <button onClick={leave}>确认放弃并返回列表</button>
        </div>}
    </> : <button onClick={leave}>返回画布列表</button>}
  </section>
}
