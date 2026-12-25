import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { CheckCheck, CircleCheck, ListTodo, Plus, Search, ShieldCheck, Trash2 } from 'lucide-react'
import { dueGroup, dueLabels } from './taskDates'
import type { Task, TaskPriority } from './taskModel'
import { selectTaskGroups, type TaskView } from './taskSelectors'
import { taskErrorMessage, taskService } from './taskService'
import { useTaskNow } from './useTaskNow'
import { useTasks } from './useTasks'
import { TaskCreateDialog } from './QuickAdd'
import { TaskDetails } from './TaskDetails'
import { PriorityOptions } from './TaskFields'
import { TaskList } from './TaskList'
import './tasks.css'

type Alert = { text: string; action?: { label: string; run: () => void } }
type Change = 'complete' | 'reopen' | 'trash' | 'restore' | 'purge'
const views = [
  { id: 'pending', label: '待办', icon: ListTodo },
  { id: 'completed', label: '已完成', icon: CheckCheck },
  { id: 'trash', label: '回收站', icon: Trash2 },
] as const

function PurgeConfirm({ task, busy, error, cancel, confirm }: {
  task: Task; busy: boolean; error: string; cancel: () => void; confirm: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const cancelButton = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const el = dialog.current
    el?.showModal()
    cancelButton.current?.focus()
    return () => el?.close()
  }, [])
  return <dialog ref={dialog} className="task-confirm" aria-labelledby="task-confirm-title" aria-describedby="task-confirm-copy"
    onCancel={e => { e.preventDefault(); if (!busy) cancel() }}>
    <h2 id="task-confirm-title">永久删除任务</h2>
    <p id="task-confirm-copy">确定永久删除「{task.title}」吗？删除后无法恢复。</p>
    {error && <p role="alert" className="task-error">{error}</p>}
    <div className="task-footer-actions"><button ref={cancelButton} className="task-btn" onClick={cancel} disabled={busy}>取消</button>
      <button className="task-btn task-danger" onClick={confirm} disabled={busy}>确认永久删除</button></div>
  </dialog>
}

export function TasksPage({ registerLeaveGuard }: { registerLeaveGuard: (guard: (() => boolean) | null) => void }) {
  const { tasks, loading, error, retry } = useTasks()
  const now = useTaskNow()
  const [view, setView] = useState<TaskView>('pending')
  const [query, setQuery] = useState('')
  const [priority, setPriority] = useState<TaskPriority | 'all'>('all')
  const [opened, setOpened] = useState<Task | null>(null)
  const [purging, setPurging] = useState<Task | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Alert | null>(null)
  const [actionError, setActionError] = useState('')
  const addButton = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const createOrigin = useRef<{ trigger: HTMLElement; listTop: number; mainTop: number; created: boolean } | null>(null)
  const origin = useRef<HTMLElement | null>(null)
  const editorGuard = useRef(() => true)
  const createGuard = useRef(() => true)
  const lock = useRef(false)
  const currentTasks = useRef(tasks)
  const currentOpened = useRef(opened)
  useLayoutEffect(() => { currentTasks.current = tasks; currentOpened.current = opened }, [tasks, opened])
  useLayoutEffect(() => {
    registerLeaveGuard(() => !lock.current && createGuard.current() && editorGuard.current())
    return () => registerLeaveGuard(null)
  }, [registerLeaveGuard])
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(null), 12000)
    return () => window.clearTimeout(timer)
  }, [notice])

  const groups = useMemo(() => selectTaskGroups(tasks, view, query, priority, now), [tasks, view, query, priority, now])
  const counts = useMemo(() => {
    const result = { pending: 0, completed: 0, trash: 0 }
    for (const t of tasks) result[t.deletedAt !== null ? 'trash' : t.completedAt !== null ? 'completed' : 'pending']++
    return result
  }, [tasks])
  const filtered = !!query.trim() || priority !== 'all'
  function clear() { setQuery(''); setPriority('all') }
  const closeEditor = useCallback((restoreFocus = true) => {
    setOpened(null)
    if (restoreFocus) requestAnimationFrame(() => {
      const target = origin.current
      if (target?.isConnected && target.getClientRects().length) target.focus({ preventScroll: true })
      else addButton.current?.focus({ preventScroll: true })
    })
  }, [])
  const requestClose = useCallback(() => {
    if (!lock.current && editorGuard.current()) closeEditor()
  }, [closeEditor])
  function openCreateDialog(trigger: HTMLElement) {
    if (loading || error || lock.current || purging || createOrigin.current) return
    // 窄屏详情已是模态窗口，不绕过它的草稿保护；桌面则保留侧栏及其独立草稿。
    if (currentOpened.current && window.matchMedia('(max-width: 1199px)').matches) {
      if (!editorGuard.current()) return
      closeEditor(false)
    }
    createOrigin.current = { trigger, listTop: list.current?.scrollTop ?? 0,
      mainTop: list.current?.closest('main')?.scrollTop ?? 0, created: false }
    setCreateOpen(true)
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
  function select(t: Task, trigger?: HTMLElement) {
    if (lock.current || (currentOpened.current?.id !== t.id && !editorGuard.current())) return
    origin.current = trigger ?? addButton.current
    setActionError('')
    setOpened(t)
  }
  function switchView(next: TaskView) {
    if (next === view || lock.current || !editorGuard.current()) return
    closeEditor(false)
    setView(next)
    setActionError('')
  }
  function created(row: Task) {
    if (createOrigin.current) createOrigin.current.created = true
    const section = dueLabels[dueGroup(row, new Date())]
    setNotice({ text: '已添加到' + section, action: { label: '查看', run: () => {
      const current = currentTasks.current.find(t => t.id === row.id) ?? row
      if (lock.current || (currentOpened.current?.id !== current.id && !editorGuard.current())) return
      clear()
      setView(current.deletedAt !== null ? 'trash' : current.completedAt !== null ? 'completed' : 'pending')
      origin.current = addButton.current
      setOpened(current)
      setNotice(null)
    } } })
    setActionError('')
  }
  async function mutate(task: Task, change: Change) {
    if (lock.current || (task.id === currentOpened.current?.id && !editorGuard.current())) return
    lock.current = true
    setBusy(true)
    setActionError('')
    try {
      if (change === 'purge') {
        await taskService.purge(task.id, task.revision)
        setPurging(null)
        setNotice({ text: '任务已永久删除。' })
        requestAnimationFrame(() => addButton.current?.focus({ preventScroll: true }))
      } else {
        const row = change === 'trash' ? await taskService.moveToTrash(task.id, task.revision) :
          change === 'restore' ? await taskService.restore(task.id, task.revision) :
          await taskService.setCompleted(task.id, task.revision, change === 'complete')
        if (change === 'complete' || change === 'trash') {
          // 使用写入返回的版本作为撤销凭证，绝不以实时订阅的新版本覆盖较晚的编辑。
          setNotice({ text: change === 'complete' ? '任务已完成。' : '已移入回收站。',
            action: { label: '撤销', run: () => { void mutate(row, change === 'complete' ? 'reopen' : 'restore') } } })
        } else setNotice({ text: change === 'restore' ? (row.completedAt === null ? '已恢复到待办。' : '已恢复到已完成。') : '已重新打开任务。' })
      }
      if (task.id === currentOpened.current?.id) closeEditor()
    } catch (cause) {
      setActionError(taskErrorMessage(cause))
      setNotice(null)
    } finally { lock.current = false; setBusy(false) }
  }

  return <div className="task-center">
    <header className="task-heading"><div><p className="task-kicker"><span />WORKSPACE / TASKS</p><h2>任务中心</h2></div>
      <div className="task-heading-actions">
        {!loading && !error && <span className="task-total"><strong>{counts.pending}</strong> 项待办</span>}
        <button type="button" ref={addButton} aria-haspopup="dialog" className="task-btn task-primary task-create-trigger"
          disabled={loading || !!error || busy} onClick={e => openCreateDialog(e.currentTarget)}
          onKeyDown={e => { if (e.key === 'Enter' && e.repeat) e.preventDefault() }}>
          <Plus aria-hidden="true" />添加任务</button>
      </div></header>
    <div className="task-toolbar">
      <div className="task-views" role="group" aria-label="任务视图">{views.map(({ id, label, icon: Icon }) =>
        <button key={id} aria-pressed={id === view} aria-label={label} onClick={() => switchView(id)}>
          <Icon aria-hidden="true" />{label}</button>)}</div>
      <div className="task-filters"><label className="task-search"><Search aria-hidden="true" /><input type="search" aria-label="搜索任务"
        placeholder="搜索标题或备注" value={query} onChange={e => setQuery(e.target.value)} /></label>
        <select aria-label="筛选优先级" value={priority} onChange={e => setPriority(e.target.value as typeof priority)}>
          <option value="all">全部优先级</option><PriorityOptions /></select>
        {filtered && <button className="task-text-btn" onClick={clear}>清除筛选</button>}
      </div>
    </div>
    <div className="task-announcements">
      <div role="status" aria-live="polite" aria-atomic="true">{notice && <div className="task-notice"><CircleCheck aria-hidden="true" />
        {notice.text}{notice.action && <button className="task-text-btn" onClick={notice.action.run} disabled={busy}>{notice.action.label}</button>}</div>}</div>
      {actionError && !purging && !opened && <p className="task-error" role="alert">{actionError}</p>}
    </div>
    <div className={'task-workarea' + (opened ? ' task-with-detail' : '')}>
      <div ref={list} className="task-scroll" aria-label="任务清单">
        {error ? <div className="task-empty" role="alert"><h3>读取任务失败</h3><p>{error}</p>
          <button className="task-btn" onClick={retry}>重新读取</button></div> :
          loading ? <p role="status" className="task-loading">正在读取任务…</p> :
            <TaskList groups={groups} view={view} hasAny={tasks.length > 0} hasCompleted={counts.completed > 0}
              filtered={filtered} selectedId={opened?.id} busy={busy} onSelect={select} onClear={clear}
              onAdd={openCreateDialog} onToggle={t => void mutate(t, t.completedAt === null ? 'complete' : 'reopen')}
              onRestore={t => void mutate(t, 'restore')} onPurge={t => { setActionError(''); setPurging(t) }} />}
      </div>
      {opened && <TaskDetails key={opened.id} initial={opened} live={(error || loading) ? opened : tasks.find(t => t.id === opened.id)}
        guardRef={editorGuard} suspendModal={createOpen} busy={busy || !!error || loading} actionError={actionError}
        onClose={requestClose} onSaved={() => { closeEditor(); setActionError(''); setNotice({ text: '任务已保存。' }) }}
        onTrash={t => void mutate(t, 'trash')} />}
    </div>
    <p className="task-privacy"><ShieldCheck aria-hidden="true" />任务仅保存在当前站点与浏览器配置；当前资料库备份不包含任务，清除站点数据可能丢失任务。</p>
    {createOpen && <TaskCreateDialog leaveGuardRef={createGuard} unavailable={loading || !!error}
      storageError={error ?? undefined} onRetryStorage={retry} onCreated={created} onClose={() => setCreateOpen(false)} />}
    {purging && <PurgeConfirm task={purging} busy={busy} error={actionError}
      cancel={() => { if (!lock.current) { setPurging(null); setActionError('') } }}
      confirm={() => void mutate(purging, 'purge')} />}
  </div>
}
