import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { AlignLeft, Repeat2, Trash2, X } from 'lucide-react'
import { normalizeRecurringTaskDraft, normalizeTaskDraft, type Task, type TaskDraft } from './taskModel'
import { isTaskConflict, taskErrorMessage, taskService } from './taskService'
import { TaskFormFields } from './TaskFields'

import { RecurrenceFields } from './RecurrenceFields'
import { describeRule, previewOccurrences, recurrenceProblem } from './recurrenceDates'
import type { RecurrenceRule, RecurrenceSeries } from './recurrenceModel'
import { lastEvent, planned, stamp, type SeriesAction } from './recurringUi'

type Scope = 'this' | 'future'
type Edit = { base: Task; series?: RecurrenceSeries; scope: Scope; draft: TaskDraft; rule: RecurrenceRule | null }
type Props = {
  tasks: readonly Task[]
  now: Date
  series?: RecurrenceSeries
  onManage: (task: Task, series: RecurrenceSeries, action: SeriesAction) => void
  onSkip: (task: Task, series: RecurrenceSeries) => void
  onHistory: (task: Task, series: RecurrenceSeries) => void
  initial: Task
  live: Task | undefined
  guardRef: RefObject<() => boolean>
  suspendModal?: boolean
  busy: boolean
  actionError: string
  onClose: () => void
  onSaved: () => void
  onTrash: (task: Task, series?: RecurrenceSeries) => void
}
function toDraft({ title, notes, priority, dueDate, dueTime }: Task): TaskDraft {
  return { title, notes, priority, dueDate, dueTime }
}

function forScope(task: Task, series: RecurrenceSeries | undefined, scope: Scope): Edit {
  const future = scope === 'future' && series
  return { base: task, series, scope, rule: future ? series.rule : null,
    draft: future ? { ...series.template, dueDate: task.scheduledDate ?? series.cursorDate } : toDraft(task) }
}

export function TaskDetails({ initial, live, tasks, series: liveSeries, now, guardRef, suspendModal = false, busy,
  actionError, onClose, onSaved, onTrash, onManage, onSkip, onHistory }: Props) {
  // 未编辑时直接呈现订阅的最新记录。首次改动冻结基础版本，用于冲突检测及重试。
  const [edit, setEdit] = useState<Edit | null>(null)
  const { base, series, scope, rule, draft } = edit ?? forScope(live ?? initial, liveSeries, 'this')
  const [confirmRule, setConfirmRule] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState(false)
  const updating = useRef(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useRef<HTMLInputElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const original = forScope(base, series, scope)
  const dirty = (Object.keys(draft) as (keyof TaskDraft)[]).some(key => draft[key] !== original.draft[key])
    || JSON.stringify(rule) !== JSON.stringify(original.rule)
  const stale = conflict || !live || live.revision !== base.revision
    || (!!base.seriesId && (!liveSeries || liveSeries.revision !== series?.revision))
  const historical = !!base.seriesId && (base.completedAt !== null || base.skippedAt != null)
  const readOnly = base.deletedAt !== null || historical
  const current = !!series && series.activeTaskId === base.id && !readOnly
  const locked = saving || busy || stale
  const activeTask = tasks.find(t => t.id === series?.activeTaskId)
  const next = series?.status === 'active'
    ? previewOccurrences(series.rule, series.anchorDate, series.cursorDate, series.template.dueTime, now, 1)[0] : undefined
  const canReopen = !!series?.undo && series.undo.previousTaskId === base.id && taskService.canReopen(base, series, tasks)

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
      const modal = node.matches(':modal')
      if (suspendModal) {
        // 新建打开时，即使断点变化也不把详情提升为第二个模态或争抢焦点。
        if (node.open && (narrow.matches || modal)) node.close()
        return
      }
      if (node.open && modal === narrow.matches) return
      if (node.open) node.close()
      if (narrow.matches) node.showModal()
      else node.show()
      ;(title.current ?? closeButton.current)?.focus({ preventScroll: true })
    }
    present()
    narrow.addEventListener('change', present)
    return () => narrow.removeEventListener('change', present)
  }, [suspendModal])

  useLayoutEffect(() => {
    const node = dialog.current
    return () => node?.close()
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

  function updateEdit(patch: Partial<Edit>) {
    const next: Edit = { base, series, scope, rule, draft, ...patch }
    const clean = next.scope === 'this' && !next.rule &&
      (Object.keys(next.draft) as (keyof TaskDraft)[]).every(key => next.draft[key] === next.base[key])
    setEdit(clean ? null : next)
    setConfirmRule(false)
    setError('')
  }
  function change(patch: Partial<TaskDraft>) { updateEdit({ draft: { ...draft, ...patch } }) }
  function changeScope(target: Scope) {
    if (target === scope || !guardRef.current()) return
    updateEdit(forScope(base, series, target))
  }
  function reload() {
    if (!live || !guardRef.current()) return
    setEdit(null); setConfirmRule(false); setConflict(false); setError('')
  }
  async function save() {
    if (updating.current || locked || readOnly || !dirty) return
    setError('')
    try {
      const validate = rule || series ? normalizeRecurringTaskDraft : normalizeTaskDraft
      validate(draft)
      if (dialog.current?.querySelector('input:invalid:not(:disabled)')) {
        setError('请填写完整、有效的日期和时间。'); return
      }
      if (rule) {
        const problem = recurrenceProblem(rule, draft.dueDate)
        if (problem) { setError(problem); return }
        if (scope === 'future' && series?.consumedThrough && draft.dueDate! <= series.consumedThrough) {
          setError('新首日必须晚于已完成或跳过的最后计划日期：' + series.consumedThrough + '。'); return
        }
        if (!confirmRule) { setConfirmRule(true); return }
      }
      updating.current = true
      setSaving(true)
      if (series && current) {
        if (scope === 'future' && rule) await taskService.updateSeries(base, series, draft, rule)
        else await taskService.updateOccurrence(base, series, draft)
      } else if (rule) await taskService.convertToRecurring(base, draft, rule)
      else await taskService.update(base.id, base.revision, draft)
      onSaved()
    } catch (cause) {
      setError(taskErrorMessage(cause))
      if (isTaskConflict(cause)) setConflict(true)
    } finally { updating.current = false; setSaving(false) }
  }
  return <dialog className="task-detail" ref={dialog} aria-label="任务详情"
    onCancel={e => { e.preventDefault(); onClose() }}>
    <header><span><AlignLeft aria-hidden="true" />任务详情</span>
      <button className="task-square" aria-label="关闭任务详情" ref={closeButton} onClick={onClose}><X aria-hidden="true" /></button></header>
    <form noValidate onSubmit={e => { e.preventDefault(); void save() }}>
      <div className="task-detail-body">
        <p className="task-state"><span />{base.deletedAt !== null ? '回收站 · 只读' : base.completedAt !== null ? '已完成' :
          base.skippedAt != null ? '已跳过 · 历史' : series?.status === 'paused' ? '已暂停' : '待办'}</p>
        {stale && <div className="task-warning" role="alert">
          <p>{live ? '任务已在其他位置更改。当前草稿已保留，不会覆盖新版本。' :
            '这条任务已不存在。当前草稿仍可复制，不会重新创建任务。'}</p>
          {live && <button type="button" className="task-text-btn" onClick={reload}>重新加载最新版本</button>}
        </div>}
        {series && <section className="task-repeat-info" aria-label="重复信息">
          <h3><Repeat2 aria-hidden="true" />重复信息</h3>
          <p>当前系列规则：{describeRule(series.rule)} · {series.template.dueTime ?? '全天'}</p>
          {base.scheduledDate && <p>本次原计划：{planned(base.scheduledDate, base.scheduledTime)}
            {(base.dueDate !== base.scheduledDate || base.dueTime !== (base.scheduledTime ?? null)) &&
              <><br />本次已调整：{planned(base.dueDate, base.dueTime)}；系列仍按原计划推进。</>}</p>}
          {historical && <p>此记录使用规则版本 {base.ruleRevision}，更改当前系列不会改写其原计划。</p>}
          {base.deletedAt !== null && series.activeTaskId === base.id && <p>本次已移入回收站。请先恢复，再管理系列。</p>}
          <dl><div><dt>下一次</dt><dd>{series.status === 'ended' ? '已结束' : series.status === 'paused' ? '已暂停' :
            current ? (next ? planned(next, series.template.dueTime) : '完成或跳过后结束') :
              planned(activeTask?.dueDate, activeTask?.dueTime)}</dd></div>
            <div><dt>最近完成</dt><dd>{stamp(lastEvent(tasks, series, 'completedAt'))}</dd></div>
            <div><dt>最近跳过</dt><dd>{stamp(lastEvent(tasks, series, 'skippedAt'))}</dd></div></dl>
          {current && <div className="task-repeat-actions">
            {series.status === 'active' && <button type="button" className="task-chip" disabled={locked} onClick={() => onSkip(base, series)}>跳过本次</button>}
            <button type="button" className="task-chip" disabled={locked} onClick={() => onManage(base, series, 'end')}>结束重复</button>
          </div>}
          {historical && base.deletedAt === null && <div className="task-repeat-actions">
            {!canReopen && <p>系列已推进或更改；这条历史不能安全回退。</p>}
            <button type="button" className="task-chip" disabled={locked} onClick={() => onHistory(base, series)}>{canReopen ? '重新打开本次' : '另建单次任务'}</button>
          </div>}
        </section>}
        <fieldset disabled={saving || busy}>
          {current && <label>编辑范围<select aria-label="编辑范围" value={scope} disabled={locked}
            onChange={e => changeScope(e.target.value as Scope)}><option value="this">仅本次</option>
            <option value="future">本次及以后</option></select><small>{scope === 'this' ? '仅修改本次，不会更改重复日期和系列模板。' :
              '以下是系列默认值。请核对新首日和预览；确认后生效，旧历史不变。'}</small></label>}
          <TaskFormFields draft={draft} change={change} titleRef={title} readOnly={readOnly}
            afterSchedule={!readOnly && (scope === 'future' || (!series && base.completedAt === null)) ?
              <RecurrenceFields value={rule} onChange={value => updateEdit({ rule: value })} dueDate={draft.dueDate} dueTime={draft.dueTime}
                onSuggestDate={dueDate => change({ dueDate })} disabled={locked} allowNone={!series} now={now} /> : undefined} />
        </fieldset>
        {confirmRule && <p className="task-warning" role="status">确认以 {planned(draft.dueDate, draft.dueTime)} 为新首日？
          {series ? '本次及以后使用以上设置，已完成或跳过的记录不变。' : '这条任务将成为系列首个实例，保留原任务编号。'}</p>}
        {(error || actionError) && <p className="task-error" role="alert">{error || actionError}</p>}
      </div>
      <footer>
        {base.deletedAt === null && <button type="button" className="task-chip task-danger" disabled={saving || busy || stale}
          onClick={() => onTrash(base, series)}><Trash2 aria-hidden="true" />移入回收站</button>}
        <div className="task-footer-actions">
          <button type="button" className="task-btn" disabled={saving || busy} onClick={onClose}>{readOnly ? '关闭' : '取消'}</button>
          {!readOnly && <button className="task-btn task-primary" disabled={saving || busy || stale || !dirty} type="submit">{saving ? '保存中…' : confirmRule ? '确认应用新规则' : '保存'}</button>}
        </div>
      </footer>
    </form>
  </dialog>
}
