import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { AlignLeft, Repeat2, Trash2, X } from 'lucide-react'
import { normalizeRecurringTaskDraft, normalizeTaskDraft, type Task, type TaskDraft } from './taskModel'
import { isTaskConflict, taskErrorMessage, taskService } from './taskService'
import { SubtaskFields, SubtaskReadOnly, type SubtaskEditor } from './SubtaskFields'
import { submittedRows } from './subtaskDraft'
import { previewTemplateChange, sameSubtaskTemplates, subtaskTemplates } from './subtaskModel'
import { confirmNewPastReminder, reminderProblem } from './reminderForm'
import { sameReminder } from './reminderModel'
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
  focusSubtasks: number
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
function equalDraft(a: TaskDraft, b: TaskDraft) {
  return a.title === b.title && a.notes === b.notes && a.priority === b.priority &&
    a.dueDate === b.dueDate && a.dueTime === b.dueTime &&
    sameReminder(a.reminder,b.reminder) && sameSubtaskTemplates(submittedRows(a.subtasks,b.subtasks), b.subtasks)
}
function toDraft({ title, notes, priority, dueDate, dueTime, subtasks, reminder }: Task): TaskDraft {
  return { title, notes, priority, dueDate, dueTime, reminder, subtasks: subtaskTemplates(subtasks) }
}

function forScope(task: Task, series: RecurrenceSeries | undefined, scope: Scope): Edit {
  const future = scope === 'future' && series
  return { base: task, series, scope, rule: future ? series.rule : null,
    draft: future ? { ...series.template, dueDate: task.scheduledDate ?? series.cursorDate } : toDraft(task) }
}

export function TaskDetails({ initial, focusSubtasks, live, tasks, series: liveSeries, now, guardRef, suspendModal = false, busy,
  actionError, onClose, onSaved, onTrash, onManage, onSkip, onHistory }: Props) {
  // 未编辑时直接呈现订阅的最新记录。首次改动冻结基础版本，用于冲突检测及重试。
  const [edit, setEdit] = useState<Edit | null>(null)
  const { base, series, scope, rule, draft } = edit ?? forScope(live ?? initial, liveSeries, 'this')
  const [confirmRule, setConfirmRule] = useState(false)
  const [impact,setImpact] = useState<ReturnType<typeof previewTemplateChange> | null>(null)
  const editor = useRef<SubtaskEditor>(null)
  const [bulkPending, setBulkPending] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  const [subtaskError,setSubtaskError] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState(false)
  const updating = useRef(false)
  const composing = useRef(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useRef<HTMLInputElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const original = forScope(base, series, scope)
  const dirty = bulkPending || !equalDraft(draft,original.draft)
    || JSON.stringify(rule) !== JSON.stringify(original.rule)
  const stale = conflict || !live || live.revision !== base.revision
    || (!!base.seriesId && (!liveSeries || liveSeries.revision !== series?.revision))
  const historical = !!base.seriesId && (base.completedAt !== null || base.skippedAt != null)
  const readOnly = base.deletedAt !== null || historical
  const current = !!series && series.activeTaskId === base.id && !readOnly
  const checklistReadOnly = readOnly || base.completedAt !== null || series?.status === 'paused'
  const locked = saving || busy || stale
  const activeTask = tasks.find(t => t.id === series?.activeTaskId)
  const next = series?.status === 'active'
    ? previewOccurrences(series.rule, series.anchorDate, series.cursorDate, series.template.dueTime, now, 1)[0] : undefined
  const canReopen = !!series?.undo && series.undo.previousTaskId === base.id && taskService.canReopen(base, series, tasks)

  useLayoutEffect(() => {
    guardRef.current = () => !updating.current && !composing.current && !editor.current?.guard() && (!dirty || window.confirm('任务有未保存的修改，确定放弃吗？'))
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
    if (focusSubtasks) editor.current?.focus()
  }, [focusSubtasks])

  useLayoutEffect(() => {
    const node = dialog.current
    return () => node?.close()
  }, [])

  useLayoutEffect(() => {
    function escapePanel(e: KeyboardEvent) {
      if (e.key === 'Escape' && !e.isComposing && !composing.current && !e.defaultPrevented && !document.querySelector('dialog:modal')) {
        e.preventDefault()
        if (!editor.current?.dismiss()) onClose()
      }
    }
    document.addEventListener('keydown', escapePanel)
    return () => document.removeEventListener('keydown', escapePanel)
  }, [onClose])

  function updateEdit(patch: Partial<Edit>) {
    const next: Edit = { base, series, scope, rule, draft, ...patch }
    // Keep even a newly opened empty input visible; it isn't a meaningful draft for leave guards.
    const clean = !bulkPending && next.scope === 'this' && !next.rule && equalDraft(next.draft,toDraft(next.base)) &&
      !next.draft.subtasks?.some(item => !item.title.trim())
    setEdit(clean ? null : next)
    setConfirmRule(false); setImpact(null); setSubtaskError('')
    setError('')
  }
  function change(patch: Partial<TaskDraft>) { updateEdit({ draft: { ...draft, ...patch } }) }
  function changeScope(target: Scope) {
    if (target === scope || !guardRef.current()) return
    updateEdit(forScope(base, series, target))
  }
  function reload() {
    if (!live || !guardRef.current()) return
    setReloadKey(i=>i+1); setEdit(null); setConfirmRule(false); setConflict(false); setImpact(null); setSubtaskError(''); setError('')
  }
  async function save() {
    if (updating.current || composing.current || locked || readOnly || editor.current?.guard() || !dirty) return
    setError('')
    try {
      const validate = rule || series ? normalizeRecurringTaskDraft : normalizeTaskDraft
      const { subtasks, reminder, ...fields } = draft
      const scalar = sameReminder(reminder, original.draft.reminder) ? fields : {...fields, reminder:reminder ?? null}
      const invalidReminder = reminderProblem(reminder)
      if (invalidReminder) { setError(invalidReminder); return }
      const rows = submittedRows(subtasks,original.draft.subtasks)
      // Omission is intentional: a scalar-only change must preserve current-only edits.
      const input = !checklistReadOnly && !sameSubtaskTemplates(rows,original.draft.subtasks) ? {...scalar,subtasks:rows} : scalar
      validate(input)
      if (dialog.current?.querySelector('input:invalid:not(:disabled)')) {
        setError('请填写完整、有效的日期和时间。'); return
      }
      if (rule) {
        const problem = recurrenceProblem(rule, draft.dueDate)
        if (problem) { setError(problem); return }
        if (scope === 'future' && series?.consumedThrough && draft.dueDate! <= series.consumedThrough) {
          setError('新首日必须晚于已完成或跳过的最后计划日期：' + series.consumedThrough + '。'); return
        }
        if (!confirmRule) {
          setImpact(series && scope === 'future' && 'subtasks' in input ?
            previewTemplateChange(base.subtasks,series.template.subtasks,rows) : null)
          setConfirmRule(true); return
        }
      }
      if (!confirmNewPastReminder(draft, original.draft)) return
      updating.current = true
      setSaving(true)
      if (series && current) {
        if (scope === 'future' && rule) await taskService.updateSeries(base, series, input, rule, confirmRule)
        else await taskService.updateOccurrence(base, series, input)
      } else if (rule) await taskService.convertToRecurring(base, input, rule)
      else await taskService.update(base.id, base.revision, input)
      onSaved()
    } catch (cause) {
      if (cause && typeof cause === 'object' && 'field' in cause && cause.field === 'subtasks') {
        setSubtaskError(taskErrorMessage(cause))
        requestAnimationFrame(() => dialog.current?.querySelector<HTMLElement>('.subtask-fields [aria-invalid=true],.subtask-fields [role=alert]')?.focus())
      } else setError(taskErrorMessage(cause))
      if (isTaskConflict(cause)) setConflict(true)
    } finally { updating.current = false; setSaving(false) }
  }
  return <dialog data-detail-task-id={base.id} className="task-detail" ref={dialog} aria-label="任务详情"
    onCancel={e => { e.preventDefault(); if (!composing.current && !editor.current?.dismiss()) onClose() }}
    onKeyDown={e => {
      if (e.key === 'Escape' && !e.defaultPrevented && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229 &&
        !composing.current && editor.current?.dismiss()) { e.preventDefault(); e.stopPropagation() }
    }}>
    <header><span><AlignLeft aria-hidden="true" />任务详情</span>
      <button className="task-square" aria-label="关闭任务详情" ref={closeButton} onClick={onClose}><X aria-hidden="true" /></button></header>
    <form noValidate onCompositionStart={()=>{composing.current=true}} onCompositionEnd={()=>{composing.current=false}}
      onSubmit={e => { e.preventDefault(); if (!composing.current) void save() }}>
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
          <TaskFormFields now={now} reminderKey={scope+':'+reloadKey} reminderDisabled={checklistReadOnly || locked} draft={draft} change={change} titleRef={title} readOnly={readOnly}
            afterNotes={checklistReadOnly ? <SubtaskReadOnly items={base.subtasks} /> :
              <SubtaskFields key={scope+':'+reloadKey} ref={editor} setPending={pending => {
                setBulkPending(pending)
                // A pending paste already owns a revision, even before it changes any rows.
                if (pending) setEdit(previous => previous ?? { base, series, scope, rule, draft })
              }} rows={draft.subtasks} saved={original.draft.subtasks} current={base.subtasks}
                disabled={locked} error={subtaskError} change={subtasks => change({subtasks})}/>}
            afterSchedule={!readOnly && (scope === 'future' || (!series && base.completedAt === null)) ?
              <RecurrenceFields value={rule} onChange={value => updateEdit({ rule: value })} dueDate={draft.dueDate} dueTime={draft.dueTime}
                onSuggestDate={dueDate => change({ dueDate })} disabled={locked} allowNone={!series} now={now} /> : undefined} />
        </fieldset>
        {confirmRule && <p className="task-warning" role="status">确认以 {planned(draft.dueDate, draft.dueTime)} 为新首日？
          {series ? '本次及以后使用以上设置，已完成或跳过的记录不变。' : '这条任务将成为系列首个实例，保留原任务编号。'}</p>}
        {confirmRule && scope === 'future' && <section className="subtask-impact" aria-label="子任务模板变更预览">
          <strong>本次清单会怎样变化？</strong>
          {!impact?.changed ? <p>子任务模板未改变，本次的临时子任务和勾选状态全部保留。</p> : <>
            <p>相同编号的子任务保留本次勾选。新增项和未来实例均从未完成开始。</p>
            {!!impact.removed.length && <p>从本次移除：{impact.removed.map(x=>x.title).join('、')}</p>}
            {!!impact.added.length && <p>加入本次：{impact.added.map(x=>x.title).join('、')}</p>}
            {!!impact.renamed.length && <p>替换本次标题：{impact.renamed.map(x=>x.from+' → '+x.to).join('；')}</p>}
            {impact.reordered && <p>本次清单顺序将调整为上方模板顺序。</p>}
          </>}
        </section>}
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
