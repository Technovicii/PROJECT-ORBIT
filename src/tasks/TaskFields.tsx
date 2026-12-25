import { useId, useRef, useState, type Ref, type ReactNode } from 'react'
import { Check, Flag } from 'lucide-react'
import { addLocalDays, deadlineWarning, localDateKey } from './taskDates'
import type { TaskDraft, TaskPriority } from './taskModel'

import { ReminderFields } from './ReminderFields'

const priorityLabels: Record<TaskPriority, string> = { high: '高', medium: '中', low: '低' }

export function PriorityText({ priority }: { priority: TaskPriority }) {
  return <>{priorityLabels[priority]}优先级</>
}

export function PriorityOptions() {
  return <>{Object.entries(priorityLabels).map(([key, label]) =>
    <option key={key} value={key}>{label}优先级</option>)}</>
}

type FieldError = { field: keyof TaskDraft; message: string }
type FieldProps = {
  draft: TaskDraft
  change: (patch: Partial<TaskDraft>) => void
  now: Date
  reminderKey?: string | number
  reminderDisabled?: boolean
  create?: boolean
  readOnly?: boolean
  error?: FieldError
}
type ErrorProps = { error?: FieldError; field: keyof TaskDraft; id: string }

function errorAttrs({ error, field, id }: ErrorProps) {
  return error?.field === field ? { 'aria-invalid': true as const, 'aria-describedby': id } : {}
}

function FieldMessage({ error, field, id }: ErrorProps) {
  return error?.field === field ? <p className="task-field-error" role="alert" id={id}>{error.message}</p> : null
}

function ScheduleFields({ draft, change, create, readOnly, reminderDisabled, now, error }: FieldProps) {
  const id = useId()
  const date = { error, field: 'dueDate', id: id + '-date-error' } as const
  const time = { error, field: 'dueTime', id: id + '-time-error' } as const
  const prefix = create ? '新任务' : ''
  const dateInput = useRef<HTMLInputElement>(null)
  const timeInput = useRef<HTMLInputElement>(null)
  const [resetHint,setResetHint] = useState('')
  function clear(clearDateEditor: boolean) {
    // A partially typed native control may have value="" even while it displays
    // editable segments. Reset those too without interrupting manual date entry.
    if (clearDateEditor && dateInput.current) dateInput.current.value = ''
    if (timeInput.current) timeInput.current.value = ''
    setResetHint('')
    change({ dueDate: null, dueTime: null, reminder: null })
  }
  const warning = !create && deadlineWarning(draft)
  return <fieldset className="task-detail-schedule" disabled={readOnly}>
    <legend className={create ? 'task-visually-hidden' : undefined}>截止安排</legend>
    <div className="task-schedule">
      <div><label>截止日期<input ref={dateInput} name="dueDate" type="date" aria-label={prefix + '截止日期'} value={draft.dueDate ?? ''}
        {...errorAttrs(date)} onChange={e => e.target.value ? change({ dueDate: e.target.value }) : clear(false)} /></label>
        <FieldMessage {...date} /></div>
      <div><label>截止时间 <small>{create && !draft.dueTime ? '可选 · 全天' : '可选'}</small>
        <input ref={timeInput} name="dueTime" type="time" aria-label={prefix + '截止时间'} {...errorAttrs(time)}
          disabled={!draft.dueDate} value={draft.dueTime ?? ''} onChange={e => {
            const dueTime = e.target.value || null
            if (draft.reminder && !!dueTime !== !!draft.dueTime) {
              setResetHint(dueTime ? '已改为精确截止时间，请重新选择提醒方式。' : '已改为全天截止，请重新选择全天提醒方式。')
              change({dueTime,reminder:null})
            } else change({dueTime})
          }} /></label>
        <FieldMessage {...time} /></div>
    </div>
    {create && <div className="task-shortcuts" role="group" aria-label="快捷日期">
      <button type="button" onClick={() => change({ dueDate: localDateKey(new Date()) })}>今天</button>
      <button type="button" onClick={() => change({ dueDate: addLocalDays(new Date(), 1) })}>明天</button>
      <button type="button" onClick={() => clear(true)}>清除日期</button>
    </div>}
    <ReminderFields draft={draft} now={now} disabled={readOnly || reminderDisabled} focusDate={() => dateInput.current?.focus()}
      setRule={reminder => { setResetHint(''); change({reminder}) }} resetHint={resetHint}
      error={error?.field === 'reminder' ? error.message : undefined}/>
    {warning && <p className="task-time-warning">{warning}</p>}
  </fieldset>
}

function PriorityField({ draft, change, create, readOnly, error }: FieldProps) {
  const id = useId()
  const message = { error, field: 'priority', id: id + '-error' } as const
  if (!create) return <label><span className="task-field-label"><Flag aria-hidden="true" />任务优先级</span>
    <select name="priority" aria-label="任务优先级" value={draft.priority} disabled={readOnly}
      onChange={e => change({ priority: e.target.value as TaskPriority })}><PriorityOptions /></select></label>
  return <fieldset className="task-priority-field">
    <legend>优先级</legend>
    <div className="task-priority-segments">
      {(['low', 'medium', 'high'] as const).map(priority => <label key={priority}>
        <input type="radio" name="priority" value={priority} aria-label={priorityLabels[priority] + '优先级'}
          checked={draft.priority === priority}
          {...(draft.priority === priority ? errorAttrs(message) : {})}
          onChange={() => change({ priority })} />
        <span>{priorityLabels[priority]}<Check aria-hidden="true" /></span>
      </label>)}
    </div>
    <FieldMessage {...message} />
  </fieldset>
}

export function TaskFormFields({ titleRef, afterNotes, afterSchedule, ...props }: FieldProps & { titleRef: Ref<HTMLInputElement>; afterNotes?: ReactNode; afterSchedule?: ReactNode }) {
  const { draft, change, create, readOnly, error } = props
  const id = useId()
  const title = { error, field: 'title', id: id + '-title-error' } as const
  const notes = { error, field: 'notes', id: id + '-notes-error' } as const
  return <>
    <div><label><span>任务标题{create && <span className="task-required" aria-hidden="true"> *</span>}</span>
      <input name="title" aria-label={create ? '新任务标题' : '任务标题'} ref={titleRef} value={draft.title}
        placeholder={create ? '例如：提交机械设计报告' : undefined} required={create} readOnly={readOnly}
        {...errorAttrs(title)} onChange={e => change({ title: e.target.value })} /></label>
      <FieldMessage {...title} /></div>
    <div><label>备注<textarea name="notes" aria-label={create ? '新任务备注' : '备注'} value={draft.notes}
      readOnly={readOnly} rows={create ? 3 : 5} placeholder="补充提交要求、地点或下一步…"
      {...errorAttrs(notes)} onChange={e => change({ notes: e.target.value })} /></label>
      <FieldMessage {...notes} /></div>
    {afterNotes}
    {/* Scope/reset keys must not collide with the adjacent recurrence editor. */}
    <ScheduleFields key={`reminder-schedule:${props.reminderKey ?? 'default'}`} {...props} />
    {afterSchedule}
    <PriorityField {...props} />
  </>
}
