import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { CheckCheck, CircleCheck, ListTodo, Plus, Repeat2, Search, ShieldCheck, Trash2 } from 'lucide-react'
import type { TaskRevealRequest } from './taskReveal'
import { dueGroup, dueLabels } from './taskDates'
import type { Task, TaskPriority } from './taskModel'
import { selectTaskGroups, taskView, type TaskView } from './taskSelectors'
import { subtaskProgress } from './subtaskModel'
import { taskErrorMessage, taskService, type CompleteReceipt } from './taskService'
import { useTaskNow } from './useTaskNow'
import { useTasks } from './useTasks'
import { TaskCreateDialog, type CreateMode } from './QuickAdd'
import { TaskDetails } from './TaskDetails'
import { PriorityOptions } from './TaskFields'
import { TaskList } from './TaskList'
import { TaskDecisionDialog, type Decision, type DecisionAction } from './TaskDecisionDialog'
import { RecurringSeriesView, type SeriesExpansion } from './RecurringSeriesView'
import { selectSeries } from './recurrenceSelectors'
import type { AdvanceReceipt, RecurrenceSeries } from './recurrenceModel'
import { nextOccurrence } from './recurrenceDates'
import { planned, type SeriesAction } from './recurringUi'
import './tasks.css'
import './subtasks.css'

type Alert = { text: string; action?: { label: string; run: () => void; afterSeen?: string } }
type View = TaskView | 'series'
type Change = 'completeRemaining' | 'complete' | 'skip' | 'reopen' | 'trash' | 'restore' | 'purge' | 'pause' | 'resumeKeep' | 'resumeSkip' | 'detach' | 'cancelCurrent' | 'copy' | 'copyAllDay' | 'copyUndated'
const views = [
  { id: 'pending', label: '待办', icon: ListTodo },
  { id: 'completed', label: '已完成', icon: CheckCheck },
  { id: 'series', label: '周期任务', icon: Repeat2 },
  { id: 'trash', label: '回收站', icon: Trash2 },
] as const

export function TasksPage({ registerLeaveGuard, revealRequest }: { revealRequest?: TaskRevealRequest | null; registerLeaveGuard: (guard: (() => boolean) | null) => void }) {
  const { tasks, series, loading, error, retry } = useTasks()
  const now = useTaskNow()
  const [view, setView] = useState<View>('pending')
  const [query, setQuery] = useState('')
  const [priority, setPriority] = useState<TaskPriority | 'all'>('all')
  const [kind, setKind] = useState<'all'|'ordinary'|'recurring'>('all')
  const [seriesQuery, setSeriesQuery] = useState('')
  const [status, setStatus] = useState<'all'|RecurrenceSeries['status']>('all')
  const [opened, setOpened] = useState<Task | null>(null)
  const [focusSubtasks,setFocusSubtasks] = useState(0)
  const editorScroll = useRef<{ list: number; main: number } | null>(null)
  const [decision, setDecision] = useState<Decision | null>(null)
  const [createMode, setCreateMode] = useState<CreateMode | null>(null)
  const createOpen = createMode !== null
  const [expandedSeries, setExpandedSeries] = useState<SeriesExpansion>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Alert | null>(null)
  const [actionError, setActionError] = useState('')
  const addButton = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const createOrigin = useRef<{ trigger: HTMLElement; listTop: number; mainTop: number; created: boolean } | null>(null)
  const origin = useRef<HTMLElement | null>(null)
  const decisionOrigin = useRef<HTMLElement | null>(null)
  const editorGuard = useRef(() => true)
  const createGuard = useRef(() => true)
  // Keep row drafts by task ID even if search, group, or view hides the row.
  const pendingChecklists = useRef(new Set<string>())
  const [writingChecklist,setWritingChecklist] = useState(false)
  function markChecklist(id:string,pending:boolean) {
    if (pending) pendingChecklists.current.add(id)
    else pendingChecklists.current.delete(id)
    setWritingChecklist(pendingChecklists.current.size !== 0)
  }
  const inlineDrafts = useRef(new Map<string,string>())
  function rememberInline(id:string,text:string) {
    if (text) inlineDrafts.current.set(id,text)
    else inlineDrafts.current.delete(id)
  }
  const lock = useRef(false)
  const currentTasks = useRef(tasks)
  const currentSeries = useRef(series)
  const currentOpened = useRef(opened)
  useLayoutEffect(() => { currentTasks.current = tasks; currentSeries.current = series; currentOpened.current = opened }, [tasks, series, opened])
  useLayoutEffect(() => {
    registerLeaveGuard(() => !lock.current && pendingChecklists.current.size === 0 && createGuard.current() && editorGuard.current() &&
      (!Array.from(inlineDrafts.current.values()).some(text=>text.trim()) || window.confirm('有尚未添加的子任务，确定放弃并离开吗？')))
    return () => registerLeaveGuard(null)
  }, [registerLeaveGuard])
  useEffect(() => {
    // Behind the modal (e.g. after “创建并继续”) the notice action is inert.
    // Start its reading time when the creator returns to the list.
    if (!notice || createOpen) return
    const timer = window.setTimeout(() => setNotice(null), 12000)
    return () => window.clearTimeout(timer)
  }, [notice, createOpen])

  const seriesById = useMemo(() => new Map(series.map(s => [s.id, s])), [series])
  const groups = useMemo(() => view === 'series' ? [] : selectTaskGroups(tasks, view, query, priority, now, series, kind),
    [tasks, view, query, priority, now, series, kind])
  const counts = useMemo(() => {
    const result = { pending: 0, completed: 0, trash: 0 }
    for (const t of tasks) {
      const group = taskView(t, t.seriesId ? seriesById.get(t.seriesId) : undefined)
      if (group) result[group]++
    }
    return result
  }, [tasks, seriesById])
  const filtered = !!query.trim() || priority !== 'all' || kind !== 'all'
  function clear() { setQuery(''); setPriority('all'); setKind('all') }
  function clearSeries() { setSeriesQuery(''); setStatus('all') }
  const closeEditor = useCallback((restoreFocus = true) => {
    const scroll = editorScroll.current
    editorScroll.current = null
    setFocusSubtasks(0)
    setOpened(null)
    if (restoreFocus) requestAnimationFrame(() => {
      const main = list.current?.closest('main')
      if (scroll && list.current) list.current.scrollTop = scroll.list
      if (scroll && main) main.scrollTop = scroll.main
      const target = origin.current
      if (target?.isConnected && target.getClientRects().length) target.focus({ preventScroll: true })
      else addButton.current?.focus({ preventScroll: true })
    })
  }, [])
  const requestClose = useCallback(() => {
    if (!lock.current && editorGuard.current()) closeEditor()
  }, [closeEditor])
  function openCreateDialog(trigger: HTMLElement) {
    if (loading || error || lock.current || pendingChecklists.current.size || decision || createOrigin.current) return
    // 窄屏详情已是模态窗口，不绕过它的草稿保护；桌面则保留侧栏及其独立草稿。
    if (currentOpened.current && window.matchMedia('(max-width: 1199px)').matches) {
      if (!editorGuard.current()) return
      closeEditor(false)
    }
    createOrigin.current = { trigger, listTop: list.current?.scrollTop ?? 0,
      mainTop: list.current?.closest('main')?.scrollTop ?? 0, created: false }
    setCreateMode(view === 'series' ? 'series' : 'task')
  }
  useLayoutEffect(() => {
    const previous = createOrigin.current
    if (createOpen || !previous) return
    createOrigin.current = null
    const main = list.current?.closest('main')
    if (list.current) list.current.scrollTop = previous.listTop
    if (main) main.scrollTop = previous.mainTop
    // 跨断点回来后，原侧栏可能已经恢复为窄屏模态；此时应让焦点留在详情内。
    if (document.querySelector('dialog:modal')) return
    const trigger = previous.trigger
    // 从首次空态创建成功后，订阅可能稍后才移除该入口，直接回退到常驻主按钮。
    const stillPresent = trigger.isConnected && trigger.getClientRects().length && !previous.created
    ;(stillPresent ? trigger : addButton.current)?.focus({ preventScroll: true })
  }, [createOpen])
  function select(t: Task, trigger?: HTMLElement, organize = false) {
    if (lock.current || (currentOpened.current?.id !== t.id && !editorGuard.current())) return
    origin.current = trigger ?? addButton.current
    editorScroll.current = organize ? { list: list.current?.scrollTop ?? 0, main: list.current?.closest('main')?.scrollTop ?? 0 } : null
    setFocusSubtasks(n => organize ? n + 1 : 0)
    setActionError('')
    setOpened(t)
  }
  const [revealed, setRevealed] = useState<{ id: string; group: string; request: TaskRevealRequest } | null>(null)
  const handledRequest = useRef<TaskRevealRequest | null>(null)
  useLayoutEffect(() => {
    if (!revealRequest || handledRequest.current === revealRequest || loading) return
    handledRequest.current = revealRequest
    const t = tasks.find(row => row.id === revealRequest.taskId)
    if (error || !t || taskView(t, seriesById) !== 'pending') {
      setNotice({text: error ? '无法读取任务，请重试。' : '这条提醒对应的任务已不存在或不再待办。'})
      revealRequest.resolve(false); return
    }
    // Never jump through an active dialog or interrupt a pending write. A dirty
    // detail editor is only discarded after its *own* guard allows the switch.
    const modal = document.querySelector('dialog:modal')
    if (lock.current || pendingChecklists.current.size || createOpen || decision ||
      (modal && !modal.matches('.task-detail')) ||
      (currentOpened.current?.id !== t.id && !editorGuard.current())) {
      revealRequest.resolve(false); return
    }
    setView('pending')
    if (query && !selectTaskGroups([t], 'pending', query, 'all', now, series).length) setQuery('')
    if (priority !== 'all' && priority !== t.priority) setPriority('all')
    if (kind !== 'all' && (kind === 'recurring') !== !!t.seriesId) setKind('all')
    setFocusSubtasks(0); setActionError('')
    editorScroll.current = null
    origin.current = addButton.current
    setOpened(t)
    setRevealed({id:t.id, group:dueGroup(t,now), request:revealRequest})
  }, [revealRequest, loading, error, tasks, seriesById, createOpen, decision, query, priority, kind, now, series])
  useEffect(() => {
    if (!revealed) return
    const timer = window.setTimeout(() => setRevealed(null), 2300)
    return () => window.clearTimeout(timer)
  }, [revealed])
  useLayoutEffect(() => {
    if (!revealed || revealRequest !== revealed.request || opened?.id !== revealed.id) return
    const frame = requestAnimationFrame(() => {
      const row = list.current?.querySelector<HTMLButtonElement>('[data-task-id="'+CSS.escape(revealed.id)+'"]')
      const detail = list.current?.parentElement?.querySelector<HTMLDialogElement>('dialog.task-detail[open]')
      const title = detail?.querySelector<HTMLInputElement>('input[name=title]')
      const target = currentTasks.current.find(t => t.id === revealed.id)
      if (!row || !title || detail?.dataset.detailTaskId !== revealed.id || !target ||
        taskView(target, currentSeries.current) !== 'pending') { revealed.request.resolve(false); return }
      origin.current = row
      if (!detail.matches(':modal')) row.scrollIntoView({block:'nearest'})
      title.focus()
      revealed.request.resolve(document.activeElement === title)
    })
    return () => cancelAnimationFrame(frame)
  }, [revealed, revealRequest, opened?.id])
  function switchView(next: View) {
    if (next === view || lock.current || pendingChecklists.current.size || !editorGuard.current()) return
    closeEditor(false)
    setView(next)
    setExpandedSeries(null)
    setActionError('')
  }
  function created(row: Task) {
    if (createOrigin.current) createOrigin.current.created = true
    const seriesId = row.seriesId
    if (createMode === 'series' && seriesId) {
      setNotice({ text: '已创建周期任务：' + row.title, action: { label: '查看系列', afterSeen: row.id, run: () => {
        const target = currentSeries.current.find(s => s.id === seriesId)
        if (!target) { setNotice({ text: '这个系列已不在清单中。' }); return }
        if (lock.current || pendingChecklists.current.size || !editorGuard.current()) return
        closeEditor(false)
        // Only the explicit reveal action changes filters, and only those hiding this series.
        setStatus(previous => previous === 'all' || previous === target.status ? previous : 'all')
        setSeriesQuery(previous => selectSeries([target], previous, 'all').length ? previous : '')
        setView('series')
        setExpandedSeries({ id: seriesId, focus: true })
        setNotice(null)
      } } })
      setActionError('')
      return
    }
    const section = dueLabels[dueGroup(row, new Date())]
    setNotice({ text: '已添加到' + section, action: { label: '查看', afterSeen: row.id, run: () => {
      const current = currentTasks.current.find(t => t.id === row.id)
      if (!current) { setNotice({ text: '这条任务已不在当前清单。' }); return }
      if (lock.current || (currentOpened.current?.id !== current.id && !editorGuard.current())) return
      clear()
      setView(taskView(current, currentSeries.current) ?? 'series')
      origin.current = addButton.current
      setOpened(current)
      setNotice(null)
    } } })
    setActionError('')
  }
  async function undoSeries(receipt: AdvanceReceipt) {
    if (lock.current || (currentOpened.current?.id === receipt.nextTaskId && !editorGuard.current())) return
    lock.current = true; setBusy(true); setActionError('')
    try {
      await taskService.undoAdvance(receipt)
      if (currentOpened.current?.id === receipt.nextTaskId || currentOpened.current?.id === receipt.previousTaskId) closeEditor()
      setNotice({ text: '已撤销，本次实例与原系列状态已恢复。' })
    } catch (cause) { setActionError(taskErrorMessage(cause)); setNotice(null) }
    finally { lock.current = false; setBusy(false) }
  }
  async function undoOrdinary(receipt: CompleteReceipt) {
    if (lock.current || (currentOpened.current?.id === receipt.taskId && !editorGuard.current())) return
    lock.current = true; setBusy(true); setActionError('')
    try {
      await taskService.undoComplete(receipt)
      if (currentOpened.current?.id === receipt.taskId) closeEditor()
      setNotice({text:'已撤销完成，恢复先前的子任务状态。'})
    } catch (cause) { setActionError(taskErrorMessage(cause)); setNotice(null) }
    finally { lock.current = false; setBusy(false) }
  }
  function toggleParent(t:Task) {
    if (pendingChecklists.current.has(t.id)) return
    const s = t.seriesId ? seriesById.get(t.seriesId) : undefined
    if (inlineDrafts.current.get(t.id)?.trim()) {
      setActionError('这条任务有尚未添加的子任务。请先在展开的清单中确认添加，或取消输入。'); return
    }
    const {completed,total} = subtaskProgress(t.subtasks)
    if (t.completedAt === null && completed < total) { decide({kind:'complete',task:t,series:s}); return }
    if (s && t.completedAt !== null) history(t,s)
    else void mutate(t,t.completedAt === null ? 'complete' : 'reopen',s)
  }
  function decide(value: Decision) {
    if (lock.current) return
    if (!decision) decisionOrigin.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setActionError(''); setDecision(value)
  }
  function cancelDecision() {
    if (lock.current) return
    const trigger = decisionOrigin.current
    setDecision(null); setActionError('')
    requestAnimationFrame(() => {
      const modal = document.querySelector('dialog:modal')
      if (trigger?.isConnected && trigger.getClientRects().length && (!modal || modal.contains(trigger))) {
        trigger.focus({ preventScroll: true })
      }
    })
  }
  function manage(task: Task, s: RecurrenceSeries, action: SeriesAction) {
    if (action === 'pause') void mutate(task, 'pause', s)
    else decide({ task, series: s, kind: action })
  }
  function history(task: Task, s: RecurrenceSeries) {
    if (s.undo && taskService.canReopen(task, s, tasks)) void undoSeries(s.undo)
    else decide({ kind: 'copy', task, series: s })
  }
  function trash(task: Task, s?: RecurrenceSeries) {
    if (s && s.activeTaskId === task.id) decide({ kind: 'trash', task, series: s })
    else void mutate(task, 'trash', s)
  }
  function confirmAction(action: DecisionAction) {
    if (!decision) return
    if (action === 'end') decide({ ...decision, kind: 'end' })
    else void mutate(decision.task, action, decision.series)
  }
  async function mutate(task: Task, change: Change, s?: RecurrenceSeries) {
    if (lock.current || pendingChecklists.current.has(task.id) || (task.id === currentOpened.current?.id && !editorGuard.current())) return
    if (inlineDrafts.current.get(task.id)?.trim()) {
      setActionError('这条任务有尚未添加的子任务。请先确认添加，或取消输入。'); return
    }
    lock.current = true; setBusy(true); setActionError('')
    // A hard reload can destroy a queued IndexedDB write before it commits.
    // Only guard the in-flight trash operation; the success notice is the receipt.
    const trashWrite = change === 'trash' || change === 'restore' || change === 'purge'
    const protectPending = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true }
    if (trashWrite) window.addEventListener('beforeunload', protectPending)
    try {
      if (change === 'purge') {
        await taskService.purge(task.id, task.revision, s)
        setNotice({ text: '任务已永久删除。' })
        requestAnimationFrame(() => addButton.current?.focus({ preventScroll: true }))
      } else if (change === 'copy' || change === 'copyAllDay' || change === 'copyUndated') {
        await taskService.create({ ...task, reminder:null, dueDate: change === 'copyUndated' ? null : task.dueDate,
          dueTime: change === 'copy' ? task.dueTime : null })
        setNotice({ text: '已另建一条单次待办，系列历史未改变。' })
      } else if (s && (change === 'complete' || change === 'completeRemaining' || change === 'skip')) {
        const result = await taskService.advance(task, s, change === 'skip' ? 'skip' : 'complete', undefined, change === 'completeRemaining')
        setNotice({ text: (change === 'skip' ? '已跳过' : '已完成') + ' · ' +
          (result.next ? '下一次：' + planned(result.next.dueDate, result.next.dueTime) : '系列已结束') +
          (result.bypassed ? ' · 跨过 ' + result.bypassed + ' 个已过周期（未补建）' : ''),
          action: { label: '撤销', run: () => void undoSeries(result.undo) } })
      } else if (s && change === 'pause') {
        await taskService.pause(task, s)
        setNotice({ text: '系列已暂停，保留当前实例和历史。' })
      } else if (s && (change === 'resumeKeep' || change === 'resumeSkip')) {
        const at = new Date()
        const schedule = change === 'resumeSkip' ? nextOccurrence(s.rule, s.anchorDate, s.cursorDate, s.template.dueTime, at) : null
        const result = await taskService.resume(task, s, change === 'resumeKeep' ? 'keep' : 'skip', at)
        const receipt = result.undo
        setNotice({ text: (change === 'resumeKeep' ? '已恢复，保留原日期：' + planned(task.dueDate, task.dueTime) :
          '已跳过本次 · ' + (result.status === 'ended' ? '系列已结束' : '下一次：' + planned(result.cursorDate, result.template.dueTime))) +
          (schedule?.bypassed ? ' · 跨过 ' + schedule.bypassed + ' 个已过周期（未补建）' : ''),
          action: change === 'resumeSkip' && receipt ? { label: '撤销', run: () => void undoSeries(receipt) } : undefined })
      } else if (s && (change === 'detach' || change === 'cancelCurrent')) {
        await taskService.end(task, s, change === 'detach' ? 'detach' : 'cancel')
        setNotice({ text: '系列已结束。' + (change === 'detach' ? '本次已保留为单次待办。' : '本次已作为单次任务移入回收站。') })
      } else if (s && change === 'trash') {
        const result = await taskService.moveToTrashWithReceipt(task, s)
        setNotice({ text: s.activeTaskId === task.id ? '已移入回收站，系列已暂停。' : '已将这条历史移入回收站。',
          action: { label: '撤销', run: () => void mutate(result.task, 'restore', result.series) } })
      } else if (change === 'complete' || change === 'completeRemaining') {
        const {undo} = await taskService.completeTask(task,change === 'completeRemaining')
        setNotice({text:'任务已完成。',action:{label:'撤销',run:()=>void undoOrdinary(undo)}})
      } else if (change === 'trash' || change === 'restore' || change === 'reopen') {
        const row = change === 'trash' ? await taskService.moveToTrash(task.id, task.revision) :
          change === 'restore' ? await taskService.restore(task.id, task.revision, s) :
          await taskService.setCompleted(task.id, task.revision, false)
        if (change === 'trash') {
          setNotice({ text: '已移入回收站。',
            action: { label: '撤销', run: () => { void mutate(row, 'restore') } } })
        } else setNotice({ text: change === 'restore' ? (s ? '已恢复原实例，保留系列原有状态。' :
          row.completedAt === null ? '已恢复到待办。' : '已恢复到已完成。') : '已重新打开任务。' })
      }
      setDecision(null)
      if (task.id === currentOpened.current?.id) closeEditor()
    } catch (cause) { setActionError(taskErrorMessage(cause)); setNotice(null) }
    finally {
      if (trashWrite) window.removeEventListener('beforeunload', protectPending)
      lock.current = false; setBusy(false)
    }
  }

  return <div className="task-center">
    <header className="task-heading"><div><p className="task-kicker"><span />WORKSPACE / TASKS</p><h2>任务中心</h2></div>
      <div className="task-heading-actions">
        {!loading && !error && <span className="task-total"><strong>{counts.pending}</strong> 项待办</span>}
        <button type="button" ref={addButton} aria-haspopup="dialog" className="task-btn task-primary task-create-trigger"
          disabled={loading || !!error || busy || writingChecklist} onClick={e => openCreateDialog(e.currentTarget)}
          onKeyDown={e => { if (e.key === 'Enter' && e.repeat) e.preventDefault() }}>
          <Plus aria-hidden="true" />{view === 'series' ? '添加周期任务' : '添加任务'}</button>
      </div></header>
    <div className="task-toolbar">
      <div className="task-views" role="group" aria-label="任务视图">{views.map(({ id, label, icon: Icon }) =>
        <button key={id} disabled={writingChecklist} aria-pressed={id === view} aria-label={label} onClick={() => switchView(id)}>
          <Icon aria-hidden="true" />{label}</button>)}</div>
      {view === 'series' ? <div className="task-filters">
        <label className="task-search"><Search aria-hidden="true" /><input type="search" aria-label="搜索系列" placeholder="搜索系列名称或备注"
          value={seriesQuery} onChange={e => setSeriesQuery(e.target.value)} /></label>
        <select aria-label="筛选系列状态" value={status} onChange={e => setStatus(e.target.value as typeof status)}>
          <option value="all">全部状态</option><option value="active">进行中</option><option value="paused">已暂停</option><option value="ended">已结束</option></select>
        {(seriesQuery.trim() || status !== 'all') && <button className="task-text-btn" onClick={clearSeries}>清除筛选</button>}
      </div> : <div className="task-filters"><label className="task-search"><Search aria-hidden="true" /><input type="search" aria-label="搜索任务" disabled={writingChecklist}
        placeholder="搜索标题、备注或子任务" value={query} onChange={e => setQuery(e.target.value)} /></label>
        <select aria-label="筛选优先级" disabled={writingChecklist} value={priority} onChange={e => setPriority(e.target.value as typeof priority)}>
          <option value="all">全部优先级</option><PriorityOptions /></select>
        <select aria-label="筛选任务类型" disabled={writingChecklist} value={kind} onChange={e => setKind(e.target.value as typeof kind)}>
          <option value="all">全部类型</option><option value="ordinary">单次</option><option value="recurring">重复</option></select>
        {filtered && <button className="task-text-btn" disabled={writingChecklist} onClick={clear}>清除筛选</button>}
      </div>}
    </div>
    <div className="task-announcements">
      <div role="status" aria-live="polite" aria-atomic="true">{notice && <div className="task-notice"><CircleCheck aria-hidden="true" />
        {notice.text}{notice.action && (!notice.action.afterSeen || tasks.some(t => t.id === notice.action!.afterSeen)) && <button className="task-text-btn" onClick={notice.action.run} disabled={busy || writingChecklist}>{notice.action.label}</button>}</div>}</div>
      {actionError && !decision && !opened && <p className="task-error" role="alert">{actionError}</p>}
    </div>
    <div data-reminder-reveal={revealed && opened?.id === revealed.id ? 'true' : undefined} className={'task-workarea' + (opened ? ' task-with-detail' : '')}>
      <div ref={list} className="task-scroll" aria-label="任务清单">
        {error ? <div className="task-empty" role="alert"><h3>读取任务失败</h3><p>{error}</p>
          <button className="task-btn" onClick={retry}>重新读取</button></div> :
          loading ? <p role="status" className="task-loading">正在读取任务…</p> :
            view === 'series' ? <RecurringSeriesView tasks={tasks} series={series} query={seriesQuery} status={status} busy={busy}
              onSelect={select} onManage={manage} onClear={clearSeries} onAdd={openCreateDialog}
              expanded={expandedSeries} onExpand={setExpandedSeries} /> :
            <TaskList key={view} revealed={revealed} query={query} tasks={tasks} appendDrafts={inlineDrafts.current} rememberDraft={rememberInline} writingChecklist={writingChecklist} markPending={markChecklist} seriesById={seriesById} groups={groups} view={view} hasAny={tasks.length > 0} hasCompleted={counts.completed > 0}
              filtered={filtered} selectedId={opened?.id} busy={busy} onSelect={select} onClear={clear}
              onAdd={openCreateDialog} onToggle={toggleParent}
              onRestore={t => void mutate(t, 'restore', t.seriesId ? seriesById.get(t.seriesId) : undefined)}
              onPurge={t => decide({ kind: 'purge', task: t, series: t.seriesId ? seriesById.get(t.seriesId) : undefined })} />}
      </div>
      {opened && <TaskDetails key={opened.id} initial={opened} live={(error || loading) ? opened : tasks.find(t => t.id === opened.id)}
        series={seriesById.get((tasks.find(t => t.id === opened.id) ?? opened).seriesId ?? '')} tasks={tasks} now={now}
        focusSubtasks={focusSubtasks} onManage={manage} onHistory={history} onSkip={(t,s) => void mutate(t,'skip',s)}
        guardRef={editorGuard} suspendModal={createOpen || !!decision} busy={busy || writingChecklist || !!error || loading} actionError={actionError}
        onClose={requestClose} onSaved={() => { closeEditor(); setActionError(''); setNotice({ text: '任务已保存。' }) }}
        onTrash={trash} />}
    </div>
    <p className="task-privacy"><ShieldCheck aria-hidden="true" />任务仅保存在当前站点与浏览器配置；当前资料库备份不包含任务、子任务或周期历史，清除站点数据可能丢失任务。</p>
    {createMode && <TaskCreateDialog mode={createMode} now={now} leaveGuardRef={createGuard} unavailable={loading || !!error}
      storageError={error ?? undefined} onRetryStorage={retry} onCreated={created} onClose={() => setCreateMode(null)} />}
    {decision && <TaskDecisionDialog value={decision} busy={busy} error={actionError}
      cancel={cancelDecision} confirm={confirmAction} />}
  </div>
}
