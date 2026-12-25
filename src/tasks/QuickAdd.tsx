import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { CalendarDays, Flag, Plus } from 'lucide-react'
import { emptyTaskDraft, type Task, type TaskDraft, type TaskPriority } from './taskModel'
import { addLocalDays, localDateKey } from './taskDates'
import { taskErrorMessage, taskService } from './taskService'
import { PriorityOptions, PriorityText, ScheduleFields } from './TaskFields'

type Props = {
  input: RefObject<HTMLInputElement | null>
  leaveGuardRef: RefObject<() => boolean>
  unavailable: boolean
  onCreated: (row: Task) => void
}

export function QuickAdd({ input, leaveGuardRef, unavailable, onCreated }: Props) {
  const [draft, setDraft] = useState(emptyTaskDraft)
  const [tool, setTool] = useState<'date' | 'priority' | null>(null)
  const [custom, setCustom] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const locked = useRef(false)
  const composing = useRef(false)
  const dateBox = useRef<HTMLDivElement>(null)
  const focusTitle = () => requestAnimationFrame(() => input.current?.focus({ preventScroll: true }))
  useLayoutEffect(() => {
    leaveGuardRef.current = () => !locked.current && (
      (!draft.title && !draft.dueDate && draft.priority === 'medium') ||
      window.confirm('快速添加的任务尚未保存。放弃这条草稿并离开吗？'))
    return () => { leaveGuardRef.current = () => true }
  }, [draft, leaveGuardRef])

  function change(patch: Partial<TaskDraft>) {
    setDraft(current => ({ ...current, ...patch }))
    setError('')
  }
  async function submit() {
    if (locked.current || unavailable || composing.current) return
    locked.current = true
    setBusy(true)
    setError('')
    try {
      const row = await taskService.create(draft)
      setDraft(emptyTaskDraft())
      setCustom(false)
      setTool(null)
      onCreated(row)
    } catch (cause) {
      setError(taskErrorMessage(cause))
    } finally {
      locked.current = false
      setBusy(false)
      focusTitle()
    }
  }

  return <section className="task-composer" aria-label="快速添加">
    <fieldset disabled={busy}>
      <div className="task-quickline">
        <Plus className="task-quick-icon" size={21} aria-hidden="true" />
        <input ref={input} className="task-quick-title" aria-label="快速添加任务" placeholder="添加任务，按 Enter 保存"
          value={draft.title} onChange={e => change({ title: e.target.value })}
          onCompositionStart={() => { composing.current = true }}
          onCompositionEnd={() => { composing.current = false }}
          onKeyDown={e => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229 || composing.current) return
            e.preventDefault()
            if (!e.repeat) void submit()
          }} />
        <div className="task-quick-actions">
          <button className="task-chip" aria-label="日期" aria-expanded={tool === 'date'} aria-controls="task-date-tools"
            onClick={() => setTool(tool === 'date' ? null : 'date')}><CalendarDays aria-hidden="true" />
            {draft.dueDate ? [draft.dueDate, draft.dueTime].filter(Boolean).join(' ') : '日期'}</button>
          <button className="task-chip" aria-label="优先级" aria-expanded={tool === 'priority'} aria-controls="task-priority-tools"
            onClick={() => setTool(tool === 'priority' ? null : 'priority')}><Flag aria-hidden="true" />
            {draft.priority === 'medium' ? '优先级' : <PriorityText priority={draft.priority} />}</button>
          <button className="task-btn task-primary" disabled={unavailable || busy} onClick={e => { if (e.detail <= 1) void submit() }}>{busy ? '添加中…' : '添加'}</button>
        </div>
      </div>
      {tool === 'date' && <div id="task-date-tools" className="task-tools" ref={dateBox}>
        <div className="task-shortcuts">
          <button onClick={() => change({ dueDate: localDateKey(new Date()) })}>今天</button>
          <button onClick={() => change({ dueDate: addLocalDays(new Date(), 1) })}>明天</button>
          <button onClick={() => { setCustom(true); requestAnimationFrame(() => dateBox.current?.querySelector('input')?.focus()) }}>自定义日期</button>
          <button onClick={() => { change({ dueDate: null, dueTime: null }); setCustom(false) }}>清除日期</button>
        </div>
        {(custom || draft.dueDate) && <ScheduleFields quick draft={draft} change={change} />}
      </div>}
      {tool === 'priority' && <div id="task-priority-tools" className="task-tools">
        <label>新任务优先级<select aria-label="新任务优先级" value={draft.priority} onChange={e => change({ priority: e.target.value as TaskPriority })}>
          <PriorityOptions /></select></label>
      </div>}
    </fieldset>
    {error && <p className="task-error" role="alert">{error}</p>}
  </section>
}
