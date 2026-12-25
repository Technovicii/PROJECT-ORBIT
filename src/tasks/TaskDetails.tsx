import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { AlignLeft, Flag, Trash2, X } from 'lucide-react'
import type { Task, TaskDraft, TaskPriority } from './taskModel'
import { deadlineWarning } from './taskDates'
import { isTaskConflict, taskErrorMessage, taskService } from './taskService'
import { PriorityOptions, ScheduleFields } from './TaskFields'

type Props = {
  initial: Task
  live: Task | undefined
  guardRef: RefObject<() => boolean>
  busy: boolean
  actionError: string
  onClose: () => void
  onSaved: () => void
  onTrash: (task: Task) => void
}
function toDraft({ title, notes, priority, dueDate, dueTime }: Task): TaskDraft {
  return { title, notes, priority, dueDate, dueTime }
}

export function TaskDetails({ initial, live, guardRef, busy, actionError, onClose, onSaved, onTrash }: Props) {
  // 未编辑时直接呈现订阅的最新记录。首次改动冻结基础版本，用于冲突检测及重试。
  const [edit, setEdit] = useState<{ base: Task; draft: TaskDraft } | null>(null)
  const base = edit?.base ?? live ?? initial
  const draft = edit?.draft ?? toDraft(base)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState(false)
  const updating = useRef(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useRef<HTMLInputElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const dirty = (Object.keys(draft) as (keyof TaskDraft)[]).some(key => draft[key] !== base[key])
  const stale = conflict || !live || live.revision > base.revision
  const readOnly = base.deletedAt !== null
  const warning = deadlineWarning(draft)

  useLayoutEffect(() => {
    guardRef.current = () => !updating.current && (!dirty || window.confirm('任务有未保存的修改，确定放弃吗？'))
    return () => { guardRef.current = () => true }
  }, [dirty, guardRef])

  // 用同一份表单在窄屏原生模态抽屉和桌面侧栏切换，改变窗口尺寸不会丢草稿。
  useLayoutEffect(() => {
    const node = dialog.current
    if (!node) return
    const narrow = window.matchMedia('(max-width: 1199px)')
    function present() {
      if (!node) return
      if (node.open) node.close()
      if (narrow.matches) node.showModal()
      else node.show()
      ;(title.current ?? closeButton.current)?.focus({ preventScroll: true })
    }
    present()
    narrow.addEventListener('change', present)
    return () => { narrow.removeEventListener('change', present); node.close() }
  }, [])

  useLayoutEffect(() => {
    function escapePanel(e: KeyboardEvent) {
      if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('dialog:modal')) {
        e.preventDefault()
        onClose()
      }
    }
    document.addEventListener('keydown', escapePanel)
    return () => document.removeEventListener('keydown', escapePanel)
  }, [onClose])

  function change(patch: Partial<TaskDraft>) {
    const next = { ...draft, ...patch }
    setEdit((Object.keys(next) as (keyof TaskDraft)[]).some(key => next[key] !== base[key]) ? { base, draft: next } : null)
    setError('')
  }
  function reload() {
    if (!live || !guardRef.current()) return
    setEdit(null)
    setConflict(false)
    setError('')
  }
  async function save() {
    if (updating.current || busy || readOnly || stale) return
    updating.current = true
    setSaving(true)
    setError('')
    try {
      await taskService.update(base.id, base.revision, draft)
      onSaved()
    } catch (cause) {
      setError(taskErrorMessage(cause))
      if (isTaskConflict(cause)) setConflict(true)
    } finally {
      updating.current = false
      setSaving(false)
    }
  }
  return <dialog className="task-detail" ref={dialog} aria-label="任务详情"
    onCancel={e => { e.preventDefault(); onClose() }}>
    <header><span><AlignLeft aria-hidden="true" />任务详情</span>
      <button className="task-square" aria-label="关闭任务详情" ref={closeButton} onClick={onClose}><X aria-hidden="true" /></button></header>
    <form noValidate onSubmit={e => { e.preventDefault(); void save() }}>
      <div className="task-detail-body">
        <p className="task-state"><span />{readOnly ? '回收站 · 只读' : base.completedAt !== null ? '已完成' : '待办'}</p>
        {stale && <div className="task-warning" role="alert">
          <p>{live ? '任务已在其他位置更改。当前草稿已保留，不会覆盖新版本。' :
            '这条任务已不存在。当前草稿仍可复制，不会重新创建任务。'}</p>
          {live && <button type="button" className="task-text-btn" onClick={reload}>重新加载最新版本</button>}
        </div>}
        <fieldset disabled={saving || busy}>
          <label>任务标题<input aria-label="任务标题" ref={title} value={draft.title} readOnly={readOnly} onChange={e => change({ title: e.target.value })} /></label>
          <label>备注<textarea aria-label="备注" value={draft.notes} rows={5} readOnly={readOnly} placeholder="补充提交要求、地点或下一步…"
            onChange={e => change({ notes: e.target.value })} /></label>
          <fieldset className="task-detail-schedule" disabled={readOnly}><legend>截止安排</legend>
            <ScheduleFields draft={draft} change={change} />
            {warning && <p className="task-time-warning">{warning}</p>}
          </fieldset>
          <label><span className="task-field-label"><Flag aria-hidden="true" />任务优先级</span><select aria-label="任务优先级" value={draft.priority}
            disabled={readOnly} onChange={e => change({ priority: e.target.value as TaskPriority })}><PriorityOptions /></select></label>
        </fieldset>
        {(error || actionError) && <p className="task-error" role="alert">{error || actionError}</p>}
      </div>
      <footer>
        {!readOnly && <button type="button" className="task-chip task-danger" disabled={saving || busy || stale}
          onClick={() => onTrash(base)}><Trash2 aria-hidden="true" />移入回收站</button>}
        <div className="task-footer-actions">
          <button type="button" className="task-btn" disabled={saving || busy} onClick={onClose}>{readOnly ? '关闭' : '取消'}</button>
          {!readOnly && <button className="task-btn task-primary" disabled={saving || busy || stale || !dirty} type="submit">{saving ? '保存中…' : '保存'}</button>}
        </div>
      </footer>
    </form>
  </dialog>
}
