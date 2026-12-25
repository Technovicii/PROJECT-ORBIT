import { useCallback, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { Check, ListPlus, X } from 'lucide-react'
import { emptyTaskDraft, normalizeRecurringTaskDraft, normalizeTaskDraft, TaskInputError, type Task, type TaskDraft } from './taskModel'
import { taskErrorMessage, taskService } from './taskService'
import { SubtaskFields, type SubtaskEditor } from './SubtaskFields'
import { submittedRows } from './subtaskDraft'
import { TaskFormFields } from './TaskFields'

import type { RecurrenceRule } from './recurrenceModel'
import { recurrenceProblem } from './recurrenceDates'
import { RecurrenceFields } from './RecurrenceFields'
import { confirmNewPastReminder, reminderProblem } from './reminderForm'
import { localDateKey } from './taskDates'

export type CreateMode = 'task' | 'series'

type Props = {
  mode: CreateMode
  now: Date
  leaveGuardRef: RefObject<() => boolean>
  unavailable: boolean
  storageError?: string
  onRetryStorage?: () => void
  onCreated: (row: Task) => void
  onClose: () => void
}

type Failure = { field?: keyof TaskDraft; nativeField?: 'recurrenceEndDate'; message: string }

function defaultDraft(mode: CreateMode, now: Date): TaskDraft {
  return { ...emptyTaskDraft(), dueDate: mode === 'series' ? localDateKey(now) : null }
}
function defaultRule(mode: CreateMode): RecurrenceRule | null {
  return mode === 'series' ? { kind: 'daily', interval: 1, endDate: null } : null
}

// A partially entered native date or time may have no serializable value yet.
function incompleteSchedule(node: HTMLDialogElement | null) {
  return Array.from(node?.querySelectorAll<HTMLInputElement>('input[type=date],input[type=time]') ?? [])
    .find(input => !input.disabled && input.validity.badInput)
}

function isBackdrop(node: HTMLDialogElement, target: EventTarget, x: number, y: number) {
  if (target !== node) return false
  const r = node.getBoundingClientRect()
  return x < r.left || x >= r.right || y < r.top || y >= r.bottom
}

// 每次从 TasksPage 打开时新建独立草稿，不与详情编辑器共享生命周期。
export function TaskCreateDialog({ mode, now, leaveGuardRef, unavailable, storageError, onRetryStorage, onCreated, onClose }: Props) {
  const seriesOnly = mode === 'series'
  const headingText = seriesOnly ? '添加周期任务' : '添加任务'
  // The first date is an editable snapshot, not a value that moves under the user at midnight.
  const [defaults, setDefaults] = useState(() => defaultDraft(mode, now))
  const [draft, setDraft] = useState(defaults)
  const [rule, setRule] = useState(() => defaultRule(mode))
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<Failure | null>(null)
  const editor = useRef<SubtaskEditor>(null)
  const [bulkPending, setBulkPending] = useState(false)
  const [continued, setContinued] = useState(0)
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useRef<HTMLInputElement>(null)
  const keep = useRef<HTMLButtonElement>(null)
  const errorBox = useRef<HTMLParagraphElement>(null)
  const returnTo = useRef<HTMLElement | null>(null)
  const backdropDown = useRef(false)
  const focusedAfterContinue = useRef(0)
  const locked = useRef(false)
  const composing = useRef(false)
  const heading = useId()
  const description = useId()
  const ruleDirty = seriesOnly ? !(rule?.kind === 'daily' && rule.interval === 1 && rule.endDate === null) : rule !== null
  const dirty = !!draft.reminder || bulkPending || !!submittedRows(draft.subtasks).length || ruleDirty || (Object.keys(defaults) as (keyof TaskDraft)[]).some(key => draft[key] !== defaults[key])

  useLayoutEffect(() => {
    const node = dialog.current
    node?.showModal()
    title.current?.focus({ preventScroll: true })
    return () => node?.close()
  }, [])

  // Guard is also used by module navigation; it never writes or discards a draft.
  const mayClose = useCallback(() => {
    if (locked.current || composing.current || confirming) return false
    if (editor.current?.guard()) return false
    if (!dirty && !incompleteSchedule(dialog.current)) return true
    const active = document.activeElement
    returnTo.current = active instanceof HTMLElement && dialog.current?.contains(active) ? active : title.current
    setConfirming(true)
    return false
  }, [confirming, dirty])
  useLayoutEffect(() => {
    leaveGuardRef.current = mayClose
    return () => { leaveGuardRef.current = () => true }
  }, [leaveGuardRef, mayClose])

  useLayoutEffect(() => {
    if (confirming) keep.current?.focus({ preventScroll: true })
    else if (returnTo.current) {
      const previous = returnTo.current
      returnTo.current = null
      ;(previous.isConnected && previous.getClientRects().length ? previous : title.current)?.focus()
    }
  }, [confirming])

  useLayoutEffect(() => {
    if (busy) return
    // Release only AFTER publishing the error/reset, never against the previous draft.
    locked.current = false
    if (failure) {
      const field = failure.nativeField ? dialog.current?.querySelector<HTMLElement>('input[name="recurrenceEndDate"]') :
        dialog.current?.querySelector<HTMLElement>('[aria-invalid="true"], [data-recurrence-error]')
      ;(field || errorBox.current)?.focus()
    } else if (continued > focusedAfterContinue.current) {
      focusedAfterContinue.current = continued
      title.current?.focus()
    }
  }, [busy, continued, failure])

  function close() {
    if (locked.current) return
    if (confirming) setConfirming(false)
    else if (mayClose()) onClose()
  }

  function change(patch: Partial<TaskDraft>) {
    if (locked.current) return
    setDraft(current => ({ ...current, ...patch }))
    setFailure(null)
  }

  // Both buttons and title Enter opt into the same write path. Prevent *implicit*
  // form submit (date/time inputs, IME selection); note fields keep native Enter.
  async function submit(behavior: 'close' | 'continue') {
    if (locked.current || unavailable || confirming || composing.current || (seriesOnly && !rule)) return
    if (editor.current?.guard()) return
    locked.current = true
    setBusy(true)
    setFailure(null)
    let row: Task
    try {
      const rows = submittedRows(draft.subtasks)
      const input = { ...draft, subtasks: rows.length ? rows : undefined }
      const validate = rule ? normalizeRecurringTaskDraft : normalizeTaskDraft
      const problem = reminderProblem(input.reminder)
      if (problem) throw new TaskInputError('reminder', problem)
      const incomplete = incompleteSchedule(dialog.current)
      if (incomplete) {
        // Preserve normal first-error order (title, notes, etc.) before native
        // controls that would otherwise turn a partial value into null.
        validate(input)
        if (incomplete.name === 'reminderTime') throw new TaskInputError('reminder','请填写完整的全天提醒时刻。')
        if (incomplete.name !== 'dueDate' && incomplete.name !== 'dueTime') {
          setFailure({ nativeField: 'recurrenceEndDate', message: '请填写完整的重复结束日期。' }); setBusy(false); return
        }
        throw incomplete.name === 'dueDate'
          ? new TaskInputError('dueDate', '请填写完整的截止日期，或清除日期。')
          : new TaskInputError('dueTime', '请填写完整的截止时间，或留空表示全天。')
      }
      validate(input)
      if (rule) {
        const problem = recurrenceProblem(rule, draft.dueDate)
        if (problem) {
          setFailure({ message: problem })
          setBusy(false)
          return
        }
      }
      if (!confirmNewPastReminder(input)) { locked.current = false; setBusy(false); return }
      row = rule ? await taskService.createRecurring(input, rule) : await taskService.create(input)
    } catch (cause) {
      setFailure({ field: cause instanceof TaskInputError ? cause.field : undefined, message: taskErrorMessage(cause) })
      setBusy(false)
      return
    }
    onCreated(row)
    if (behavior === 'close') {
      onClose() // The parent owns both the invoker and its focus fallback.
    } else {
      const next = defaultDraft(mode, new Date())
      setDefaults(next)
      setDraft(next)
      setRule(defaultRule(mode))
      setContinued(n => n + 1)
      setBusy(false)
    }
  }

  return <dialog ref={dialog} className="task-create" aria-labelledby={heading}
    aria-describedby={confirming ? description : undefined}
    onCancel={e => { e.preventDefault(); if (!composing.current && (confirming || !editor.current?.dismiss())) close() }}
    onPointerDown={e => { backdropDown.current = e.button === 0 && isBackdrop(e.currentTarget, e.target, e.clientX, e.clientY) }}
    onPointerCancel={() => { backdropDown.current = false }}
    onClick={e => {
      const outside = backdropDown.current && isBackdrop(e.currentTarget, e.target, e.clientX, e.clientY)
      backdropDown.current = false
      if (outside) close()
    }}
    onKeyDown={e => {
      if (e.defaultPrevented || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229 || composing.current) return
      if (e.key === 'Escape' && !confirming && editor.current?.dismiss()) {
        e.preventDefault(); e.stopPropagation(); return
      }
      if (e.key === 'Tab') {
        // Native showModal makes the app inert. Wrap the two edges as well so
        // keyboard navigation stays in this window instead of moving to browser chrome.
        const focusables = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(
          'button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled)',
        )).filter(node => node.getClientRects().length)
        const first = focusables[0]
        const last = focusables.at(-1)
        if (!first || (e.shiftKey ? e.target === first : e.target === last)) {
          e.preventDefault()
          ;(e.shiftKey ? last : first)?.focus()
        }
      } else if (e.key === 'Enter' && e.target === title.current) {
        e.preventDefault()
        if (!e.repeat) void submit('close')
      } else if (e.key === 'Enter' && e.repeat && e.target instanceof HTMLButtonElement) {
        e.preventDefault()
      }
    }}>
    <header className="task-create-header"><h2 id={heading}><ListPlus aria-hidden="true" />
      {confirming ? '放弃未保存的草稿？' : headingText}</h2>
      {!confirming && <button type="button" className="task-square" aria-label={'关闭' + headingText} disabled={busy} onClick={close}>
        <X aria-hidden="true" /></button>}</header>
    <form className="task-create-form" noValidate hidden={confirming} aria-busy={busy}
      onSubmit={e => e.preventDefault()}
      onCompositionStart={() => { composing.current = true }} onCompositionEnd={() => { composing.current = false }}>
      <div className="task-create-body">
        <fieldset disabled={busy}>
          <TaskFormFields create now={now} reminderKey={continued} titleRef={title} draft={draft} change={change}
            afterNotes={<><SubtaskFields key={continued} ref={editor} setPending={setBulkPending} rows={draft.subtasks} change={subtasks => change({subtasks})}
              disabled={busy} error={failure?.field === 'subtasks' ? failure.message : undefined} />
              {seriesOnly && <p className="task-recur-help">截止日期是这个系列的首次日期，可在下方修改。</p>}</>}
            afterSchedule={<RecurrenceFields key={continued} allowNone={!seriesOnly} value={rule} dueDate={draft.dueDate} dueTime={draft.dueTime} now={now}
              onChange={value => { if (!locked.current && (!seriesOnly || value)) { setRule(value); setFailure(null) } }}
              onSuggestDate={dueDate => change({ dueDate })} disabled={busy} />}
            error={failure?.field ? { field: failure.field, message: failure.message } : undefined} />
        </fieldset>
        {failure && !failure.field && <p ref={errorBox} className="task-error" role="alert" tabIndex={-1}>{failure.message}</p>}
        {unavailable && storageError && <div className="task-warning" role="alert">
          <p>{storageError}</p>
          {onRetryStorage && <button type="button" className="task-text-btn" onClick={onRetryStorage}>重新读取</button>}
        </div>}
        {continued > 0 && !dirty && !failure && <p className="task-notice" role="status"><Check aria-hidden="true" />上一条已创建，可以继续添加。</p>}
      </div>
      <footer className="task-create-footer"><button type="button" className="task-btn" disabled={busy} onClick={close}>取消</button>
        <div className="task-create-actions">
          <button type="button" className="task-btn" disabled={busy || unavailable}
            onClick={e => { if (e.detail <= 1) void submit('continue') }}>创建并继续</button>
          <button type="button" className="task-btn task-primary" disabled={busy || unavailable}
            onClick={e => { if (e.detail <= 1) void submit('close') }}>{busy ? '创建中…' : seriesOnly ? '创建周期任务' : '创建任务'}</button>
        </div>
      </footer>
    </form>
    {confirming && <>
      <div className="task-create-discard"><p id={description}>这条任务尚未创建。放弃后，已填写的内容不会保留。</p></div>
      <footer className="task-create-footer">
        <button type="button" className="task-btn" ref={keep} onClick={() => setConfirming(false)}>继续编辑</button>
        <button type="button" className="task-btn task-danger" onClick={onClose}>放弃草稿</button>
      </footer>
    </>}
  </dialog>
}
