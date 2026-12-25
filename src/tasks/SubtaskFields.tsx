import { useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react'
import { ArrowDown, ArrowUp, Check, ListChecks, Minus, Plus, X } from 'lucide-react'
import { maxSubtasks, maxSubtaskTitle, subtaskProgress, type Subtask, type SubtaskTemplate } from './subtaskModel'
import { submittedRows } from './subtaskDraft'
import { moveSubtaskById } from './subtaskBatch'
import { useSubtaskBatch } from './useSubtaskBatch'
import { useSubtaskReorder } from './useSubtaskReorder'
import { newId } from './taskWorkspace'

const noItems: readonly SubtaskTemplate[] = []

export type SubtaskEditor = { guard: () => boolean; dismiss: () => boolean; focus: () => void }

export function SubtaskFields({ ref, rows = noItems, saved = noItems, current = [], change, error, setPending, disabled = false }: {
  ref: Ref<SubtaskEditor>; setPending: (pending: boolean) => void
  rows?: readonly SubtaskTemplate[]; saved?: readonly SubtaskTemplate[]; current?: readonly Subtask[]
  change: (items: SubtaskTemplate[]) => void; error?: string; disabled?: boolean
}) {
  const inputs = useRef(new Map<string, HTMLTextAreaElement>())
  const addBtn = useRef<HTMLButtonElement>(null)
  const nextFocus = useRef<string | null>(null)
  const composing = useRef(false)
  const [message, setMessage] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  const bulk = useSubtaskBatch({rows, saved, change, disabled, setPending, focusRow: id => inputs.current.get(id)})
  useImperativeHandle(ref, () => ({ guard: bulk.guard, dismiss: bulk.dismiss, focus: () => heading.current?.focus() }))
  const reorder = useSubtaskReorder({rows, disabled, onMove: (id, anchor, side) => change(moveSubtaskById(rows, id, anchor, side))})
  const present = submittedRows(rows, saved)
  const completed = new Set(current.filter(item => item.completedAt !== null).map(item => item.id))
  const count = present.filter(item => completed.has(item.id)).length
  const invalid = rows.find(item => Array.from(item.title.trim()).length > maxSubtaskTitle ||
    (!item.title.trim() && saved.some(s => s.id === item.id)))
  useLayoutEffect(() => {
    if (nextFocus.current !== null) {
      ;(inputs.current.get(nextFocus.current) ?? addBtn.current)?.focus()
      nextFocus.current = null
    }
  }, [rows])
  function add() {
    setMessage('')
    const blank = rows.find(item => !item.title.trim())
    if (blank) { inputs.current.get(blank.id)?.focus(); return }
    if (rows.length >= maxSubtasks) { setMessage('每条任务最多可有 ' + maxSubtasks + ' 个子任务。'); return }
    const id = newId()
    nextFocus.current = id
    change([...rows, { id, title: '' }])
  }
  function remove(index: number) {
    const item = rows[index]
    if (saved.some(x => x.id === item.id) && !window.confirm('从本次编辑中移除「' + item.title + '」？保存后才生效。')) return
    nextFocus.current = rows[index + 1]?.id ?? rows[index - 1]?.id ?? ''
    change(rows.filter(i => i.id !== item.id))
    setMessage('')
  }
  return <section className="subtask-fields" aria-label="编辑子任务">
    <div className="subtask-header"><h3 ref={heading} tabIndex={-1}><ListChecks aria-hidden="true"/>子任务 <small>{count}/{present.length}</small></h3>
      {bulk.controls}</div>
    {bulk.body}
    {!rows.length && <input type="text" className="subtask-empty-input" aria-label="快速输入首个子任务"
      placeholder="输入第一个子任务…" disabled={disabled} onFocus={add} />}
    {rows.length > 0 && <ol {...reorder.listProps} className="subtask-edit-list">{rows.map((item,i) => <li
      {...reorder.rowProps(item.id)} key={item.id} className={'subtask-edit-row' + (rows.length > 1 ? ' subtask-sortable' : '')}>
      {rows.length > 1 && <button {...reorder.handleProps(item.id)}><span aria-hidden="true">⠿</span></button>}
      <span className={'subtask-index' + (completed.has(item.id) ? ' is-done' : '')} aria-label={completed.has(item.id) ? '本次已完成' : undefined}>
        {completed.has(item.id) ? <Check aria-hidden="true"/> : String(i+1).padStart(2,'0')}</span>
      <textarea rows={1} className="subtask-title-entry" value={item.title} disabled={disabled} readOnly={bulk.sourceId === item.id}
        aria-label={'子任务标题 '+(i+1)} placeholder="输入子任务，回车继续"
        onPaste={e => bulk.paste(e, item)}
        aria-invalid={error && invalid?.id === item.id ? true : undefined}
        ref={el => { if (el) inputs.current.set(item.id,el); else inputs.current.delete(item.id) }}
        onChange={e => { setMessage(''); change(rows.map(x => x.id === item.id ? {...x,title:e.target.value.replace(/[\r\n]/gu,' ')} : x)) }}
        onCompositionStart={() => { composing.current = true }} onCompositionEnd={() => { composing.current = false }}
        onKeyDown={e => {
          if (e.key !== 'Enter') return
          if (composing.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) { e.stopPropagation(); return }
          e.preventDefault(); e.stopPropagation()
          if (e.repeat || bulk.sourceId === item.id || !item.title.trim()) return
          if (Array.from(item.title.trim()).length > maxSubtaskTitle) {
            setMessage('子任务标题不能超过 ' + maxSubtaskTitle + ' 个字符。'); return
          }
          const following = rows[i+1]
          if (following) inputs.current.get(following.id)?.focus()
          else add()
        }} />
      <span className="subtask-row-actions">{rows.length > 1 && <>
        <button type="button" className="task-square" aria-label={'上移子任务 '+(i+1)} disabled={disabled || i === 0}
          onClick={() => reorder.step(item.id,-1)}><ArrowUp aria-hidden="true"/></button>
        <button type="button" className="task-square" aria-label={'下移子任务 '+(i+1)} disabled={disabled || i === rows.length-1}
          onClick={() => reorder.step(item.id,1)}><ArrowDown aria-hidden="true"/></button></>}
        <button type="button" disabled={disabled || bulk.sourceId === item.id} className="task-square" aria-label={'删除子任务 '+(i+1)} onClick={() => remove(i)}>
          <X aria-hidden="true"/></button></span>
    </li>)}</ol>}
    <button type="button" className="task-text-btn" ref={addBtn} disabled={disabled} onClick={add}><Plus aria-hidden="true"/>添加子任务</button>
    <span className="task-visually-hidden" role="status" aria-live="polite" aria-atomic="true">{reorder.announcement}</span>
    {(error || message) && <p className="task-field-error" role="alert" tabIndex={-1}>{error || message}</p>}
  </section>
}

/** Closed summaries never mount all history/trash checkbox rows. */
export function SubtaskReadOnly({ items = [] }: { items?: readonly Subtask[] }) {
  const [open,setOpen] = useState(false)
  const {completed,total} = subtaskProgress(items)
  if (!total) return null
  return <details className="subtask-readonly" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary aria-label="查看子任务明细"><ListChecks aria-hidden="true"/>子任务 {completed}/{total} · 只读</summary>
    {open && <ul>{items.map(item => <li key={item.id}>
      {item.completedAt !== null ? <Check aria-label="已完成"/> : <Minus aria-label="未完成"/>}<span>{item.title}</span>
    </li>)}</ul>}
  </details>
}
