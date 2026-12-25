import { useId, useMemo, useRef, useState, type ClipboardEvent } from 'react'
import { ListPlus, Undo2 } from 'lucide-react'
import { appendSubtaskBatch, batchWasEdited, previewSubtaskBatch, removeSubtaskBatch } from './subtaskBatch'
import { maxSubtasks, type SubtaskTemplate } from './subtaskModel'
import { newId } from './taskWorkspace'

type Row = SubtaskTemplate
type Source = { row: Row; start: number; end: number; direction: 'forward' | 'backward' | 'none' }
type Batch = { text: string; source?: Source; open: boolean }
type Receipt = { additions: Row[]; source?: { before: Row; after: Row } }
const empty: Batch = { text: '', open: false }
const previewLimit = 12

/** All state here is local to one editor, scope and successful create-and-continue cycle. */
export function useSubtaskBatch({ rows, saved, change, disabled, setPending, focusRow }: {
  rows: readonly Row[]; saved: readonly Row[]; change: (rows: Row[]) => void; disabled: boolean
  setPending: (pending: boolean) => void
  focusRow: (id: string) => HTMLTextAreaElement | undefined
}) {
  const [draft, setDraft] = useState<Batch>(empty)
  const [pageIndex, setPageIndex] = useState(0)
  const [strip, setStrip] = useState(true)
  const [receipt, setReceipt] = useState<Receipt | null>(null)
  const [warning, setWarning] = useState('')
  const textBox = useRef<HTMLTextAreaElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const composing = useRef(false)
  const consumed = useRef(false)
  const panel = useId()
  const source = draft.source
  const others = useMemo(() => source ? rows.filter(x => x.id !== source.row.id) : rows, [rows, source])
  const preview = useMemo(() => previewSubtaskBatch(draft.text, strip, others, saved), [draft.text, strip, others, saved])
  const n = preview.entries.length
  const errors = preview.entries.filter(item => item.error)
  const pages = Math.max(1, Math.ceil(n / previewLimit))
  const page = Math.min(pageIndex, pages - 1)
  const pageEntries = preview.entries.slice(page * previewLimit, (page + 1) * previewLimit)
  const pending = !!draft.text
  function update(next: Batch) {
    setDraft(next); setPending(!!next.text); setPageIndex(0); setWarning('')
  }
  function focusText() {
    requestAnimationFrame(() => textBox.current?.focus())
  }
  function show() {
    setDraft(d => ({ ...d, open: true })); focusText()
  }
  function restoreFocus() {
    if (source) {
      const el = focusRow(source.row.id)
      if (el) {
        el.focus()
        el.setSelectionRange(source.start, source.end, source.direction)
        return
      }
    }
    trigger.current?.focus()
  }
  function dismiss(discard = false) {
    if (!draft.open) return false
    update(discard || !pending ? empty : { ...draft, open: false })
    requestAnimationFrame(restoreFocus)
    return true
  }
  function guard() {
    if (!pending) return false
    show()
    setWarning('还有未加入清单的批量输入。请先加入，或明确放弃这段输入。')
    return true
  }
  function paste(event: ClipboardEvent<HTMLTextAreaElement>, row: Row) {
    if (disabled) return
    const plain = event.clipboardData.getData('text/plain')
    if (!/[\r\n]/u.test(plain)) return
    event.preventDefault()
    if (guard()) return
    const el = event.currentTarget
    const { selectionStart: start, selectionEnd: end, selectionDirection: direction } = el
    consumed.current = false
    update({ text: row.title.slice(0, start) + plain + row.title.slice(end), open: true,
      source: { row: { ...row }, start, end, direction } })
    focusText()
  }
  function append() {
    if (consumed.current || disabled || composing.current || !preview.valid) return
    if (source && !rows.some(r => r.id === source.row.id && r.title === source.row.title)) {
      setWarning('来源子任务已更改。请核对原文，放弃后重新粘贴。'); return
    }
    let first = true
    const result = appendSubtaskBatch(others, preview, () => {
      if (source && first) { first = false; return source.row.id }
      return newId()
    })
    if (!result) { setWarning('清单已改变，无法整批加入。请核对后重试。'); return }
    consumed.current = true
    if (source) {
      const [replacement, ...additions] = result.receipt
      change([...rows.map(x => x.id === replacement.id ? { ...x, title: replacement.title } : x), ...additions])
      setReceipt({ source: { before: source.row, after: { ...source.row, title: replacement.title } }, additions })
    } else {
      change(result.rows); setReceipt({ additions: result.receipt })
    }
    update(empty)
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }))
  }
  function undo() {
    if (!receipt || disabled) return
    const snapshots = receipt.source ? [receipt.source.after, ...receipt.additions] : receipt.additions
    if (batchWasEdited(rows, snapshots) && !window.confirm('本批子任务已有修改，仍撤销本次添加吗？仅撤销本批内容，不会还原已删除的行。')) return
    let next = removeSubtaskBatch(rows, receipt.additions)
    const original = receipt.source?.before
    if (original) next = next.map(r => r.id === original.id ? { ...r, title: original.title } : r)
    change(next); setReceipt(null)
    requestAnimationFrame(() => trigger.current?.focus())
  }
  const controls = <button type="button" className="task-text-btn" ref={trigger} disabled={disabled}
    aria-expanded={draft.open} aria-controls={panel} onClick={show}><ListPlus aria-hidden="true"/>批量添加</button>
  const body = <>
    {!draft.open && pending && <p className="subtask-batch-resume">已保留未加入的批量输入。<button type="button"
      className="task-text-btn" onClick={show}>恢复批量输入</button></p>}
    {draft.open && <div className="subtask-batch" id={panel} role="group" aria-label="批量添加子任务">
      <label htmlFor={panel+'-text'}>每行一个子任务</label>
      <textarea id={panel+'-text'} rows={4} ref={textBox} readOnly={disabled} value={draft.text}
        aria-describedby={panel+'-help'} aria-invalid={errors.length > 0 || undefined}
        onChange={e => { consumed.current = false; update({ ...draft, text: e.target.value }) }}
        onCompositionStart={() => { composing.current = true }} onCompositionEnd={() => { composing.current = false }}
        onKeyDown={e => {
          if (e.key !== 'Enter') return
          e.stopPropagation()
          if (!e.ctrlKey && !e.metaKey) return
          if (composing.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
          e.preventDefault()
          if (!e.repeat) append()
        }} />
      <p id={panel+'-help'}>每项单独一行；新项均未完成。按 Ctrl / ⌘ + Enter 加入，再保存任务。</p>
      {source && <p>首项替换粘贴来源行，保留其位置和勾选；其余项追加到末尾。</p>}
      <label className="subtask-batch-strip"><input type="checkbox" checked={strip} disabled={disabled}
        onChange={e => { setStrip(e.target.checked); setPageIndex(0) }}/>去除列表标记</label>
      <p className="subtask-batch-count" role="status">{source && n ? '将替换 1 项 · 追加 '+(n-1)+' 项' : '将添加 '+n+' 项'} · 加入后 {preview.total}/{maxSubtasks}</p>
      {!!n && <ol className="subtask-batch-preview" aria-label="批量预览">{pageEntries.map(item =>
        <li key={item.line}><span>第 {item.line} 行</span> {item.title || '（空标题）'}
          {item.duplicate && <small> · 同名，仍保留</small>}{item.error && <strong>{item.error}</strong>}</li>)}</ol>}
      {pages > 1 && <div className="subtask-batch-actions" aria-label="预览分页">
        <button type="button" className="task-chip" disabled={!page} onClick={() => setPageIndex(page-1)}>上一页</button>
        <small>预览 {page+1}/{pages} 页 · 全部 {n} 项均已校验</small>
        <button type="button" className="task-chip" disabled={page+1 === pages} onClick={() => setPageIndex(page+1)}>下一页</button>
      </div>}
      {!!errors.length && <p className="task-field-error" role="alert">
        有 {errors.length} 行需修正。第 {errors[0].line} 行：{errors[0].error}
        {pages > 1 && <button type="button" className="task-text-btn" onClick={() =>
          setPageIndex(Math.floor(preview.entries.indexOf(errors[0]) / previewLimit))}>查看首个错误</button>}
      </p>}
      {warning && <p className="task-field-error" role="alert">{warning}</p>}
      <div className="subtask-batch-actions">
        <button type="button" className="task-btn" disabled={disabled || !preview.valid} onClick={append}>加入 {n} 项</button>
        <button type="button" className="task-text-btn" onClick={() => dismiss()}>取消批量输入</button>
        {pending && <button type="button" className="task-text-btn" onClick={() => dismiss(true)}>放弃批量输入</button>}
      </div>
    </div>}
    {receipt && <button type="button" className="task-text-btn" disabled={disabled || pending} onClick={undo}>
      <Undo2 aria-hidden="true"/>撤销本次添加</button>}
  </>
  return { controls, body, paste, guard, dismiss: () => dismiss(), sourceId: pending ? source?.row.id : undefined }
}
