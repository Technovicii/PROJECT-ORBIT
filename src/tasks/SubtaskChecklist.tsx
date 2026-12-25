import { useId, useRef, useState } from 'react'
import { Check, ChevronDown, Plus } from 'lucide-react'
import type { Task } from './taskModel'
import type { RecurrenceSeries } from './recurrenceModel'
import { subtaskProgress } from './subtaskModel'
import { taskService, taskErrorMessage } from './taskService'

type Snapshot = { task:Task; series?:RecurrenceSeries }
type Operation = (s:Snapshot) => Promise<Snapshot>

/** Each row owns its serial queue. Only this queue's own committed receipts can
 * supply newer revisions. A conflicting tab aborts the batch instead of rebasing. */
export function SubtaskChecklist({task,series,open,toggle,busy,onComplete,onOrganize,appendDraft,rememberDraft,markPending}:Snapshot & {
  open:boolean; toggle:()=>void; busy:boolean; onComplete:()=>void; onOrganize:(trigger:HTMLElement)=>void; appendDraft:string; rememberDraft:(draft:string)=>void; markPending:(pending:boolean)=>void
}) {
  const {completed,total} = subtaskProgress(task.subtasks)
  const readOnly = task.deletedAt !== null || task.completedAt !== null || task.skippedAt != null ||
    (!!task.seriesId && (!series || series.activeTaskId !== task.id || series.status !== 'active'))
  const latestWrite = useRef<Snapshot | null>(null)
  const tail = useRef(Promise.resolve())
  const generation = useRef(0)
  const active = useRef(new Set<string>())
  const [working,setWorking] = useState<ReadonlySet<string>>(() => new Set())
  const [adding,setAdding] = useState(!!appendDraft)
  const [title,setLocalTitle] = useState(appendDraft)
  function setTitle(text:string) { setLocalTitle(text); rememberDraft(text) }
  function cancelAppend() {
    if (title.trim() && !window.confirm('放弃这条尚未添加的子任务？')) return
    setTitle(''); setAdding(false); requestAnimationFrame(()=>addButton.current?.focus())
  }
  const [error,setError] = useState('')
  const composing = useRef(false)
  const addButton = useRef<HTMLButtonElement>(null)
  const panel = useId()
  function enqueue(key:string, op:Operation, success?:()=>void) {
    if (readOnly || busy || active.current.has(key)) return
    const epoch = generation.current
    active.current.add(key); markPending(true); setWorking(new Set(active.current)); setError('')
    tail.current = tail.current.then(async () => {
      if (generation.current !== epoch) return
      const own = latestWrite.current
      const input = own && own.task.revision >= task.revision &&
        (own.series?.revision ?? 0) >= (series?.revision ?? 0) ? own : {task,series}
      try {
        latestWrite.current = await op(input)
        success?.()
      } catch (cause) {
        generation.current++; latestWrite.current = null
        setError(taskErrorMessage(cause) + ' 请核对清单后重试；排队中的其余操作未执行。')
      }
    }).finally(() => {
      active.current.delete(key); if (!active.current.size) markPending(false); setWorking(new Set(active.current))
    })
  }
  function append() {
    if (!title.trim() || composing.current) return
    enqueue('append', s => taskService.appendSubtask(s.task,title,s.series), () => {
      setTitle(''); setAdding(false); requestAnimationFrame(() => addButton.current?.focus())
    })
  }
  if (!total) return null
  return <div className="subtask-checklist">
    <div className="subtask-line"><button type="button" className="subtask-progress" aria-label={(open?'收起':'展开')+'子任务：'+task.title}
      aria-describedby={panel+'-progress'} aria-expanded={open} aria-controls={panel} disabled={working.size > 0}
      onClick={toggle}><ChevronDown className={open ? undefined : 'task-folded'} aria-hidden="true"/>
      <span id={panel+'-progress'}>{completed}/{total}<span className="task-visually-hidden"> 个子任务已完成</span></span>
      <span aria-hidden="true" className="subtask-meter"><i style={{width:completed / total * 100+'%'}}/></span></button>
      {completed === total && !readOnly && <button type="button" className="task-text-btn subtask-finish" disabled={busy || working.size > 0}
        onClick={onComplete}><Check aria-hidden="true"/>子任务已完成 · 完成任务</button>}</div>
    <div id={panel} hidden={!open}>{open && <div className="subtask-panel">
      <ul aria-label={'子任务清单：'+task.title}>{task.subtasks?.map(item =>
        <li key={item.id}><label className={item.completedAt !== null ? 'subtask-checked' : ''}>
          <input type="checkbox" aria-label={'子任务：'+item.title} checked={item.completedAt !== null}
            disabled={readOnly || busy || working.has(item.id)}
            onChange={e => { const target = e.currentTarget.checked
              enqueue(item.id,s=>taskService.setSubtaskCompleted(s.task,item.id,target,s.series)) }}/>
          <span>{item.title}</span></label></li>)}</ul>
      {!readOnly && (adding ? <div className="subtask-append">
        <input type="text" aria-label="新子任务标题" placeholder="输入本次子任务标题" value={title} disabled={busy || working.has('append')}
          ref={el=>{ if (el && !el.dataset.focused) { el.dataset.focused='1'; el.focus() } }}
          onChange={e=>setTitle(e.target.value)} onCompositionStart={()=>{composing.current=true}} onCompositionEnd={()=>{composing.current=false}}
          onKeyDown={e=>{ if (e.nativeEvent.isComposing || e.nativeEvent.keyCode===229 || composing.current) return
            if (e.key === 'Enter') {e.preventDefault(); if (!e.repeat) append()}
            if (e.key === 'Escape') {e.preventDefault(); cancelAppend()}
          }}/>
        <button type="button" className="task-text-btn" disabled={busy || working.has('append') || !title.trim()} onClick={append}>确认添加子任务</button>
        <button type="button" className="task-chip" disabled={working.has('append')} onClick={cancelAppend}>取消</button>
      </div> : <button type="button" ref={addButton} className="task-text-btn subtask-add" disabled={busy}
        onClick={()=>setAdding(true)}><Plus aria-hidden="true"/>追加子任务</button>)}
      {!readOnly && <button type="button" className="task-text-btn subtask-organize" disabled={busy || working.size > 0}
        onClick={e=>onOrganize(e.currentTarget)}>整理子任务</button>}
      {working.size > 0 && <small role="status">正在保存子任务…</small>}
      {error && <p className="task-field-error" role="alert">{error}</p>}
    </div>}</div>
  </div>
}
