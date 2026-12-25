import { useState } from 'react'
import { ChevronDown, ClipboardCheck, Flag, Repeat2, RotateCcw, Trash2 } from 'lucide-react'
import type { Task } from './taskModel'
import { deadlineWarning } from './taskDates'
import type { selectTaskGroups, TaskView } from './taskSelectors'
import { PriorityText } from './TaskFields'

import { describeRule } from './recurrenceDates'
import type { RecurrenceSeries } from './recurrenceModel'
import { taskService } from './taskService'

type Props = {
  seriesById: ReadonlyMap<string, RecurrenceSeries>
  tasks: readonly Task[]
  groups: ReturnType<typeof selectTaskGroups>
  view: TaskView
  filtered: boolean
  hasAny: boolean
  hasCompleted: boolean
  selectedId?: string
  busy: boolean
  onSelect: (task: Task, trigger: HTMLElement) => void
  onToggle: (task: Task) => void
  onRestore: (task: Task) => void
  onPurge: (task: Task) => void
  onClear: () => void
  onAdd: (trigger: HTMLElement) => void
}

export function TaskList({ groups, tasks, seriesById, view, filtered, hasAny, hasCompleted, selectedId, busy,
  onSelect, onToggle, onRestore, onPurge, onClear, onAdd }: Props) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set())
  if (!groups.length) {
    const message = filtered ? '没有匹配的任务' : view === 'trash' ? '回收站是空的' :
      view === 'completed' ? '还没有已完成的任务' : !hasAny ? '还没有任务' : hasCompleted ? '待办已完成' : '现在没有待办'
    return <div className="task-empty">
      <ClipboardCheck aria-hidden="true" /><h3>{message}</h3>
      {filtered ? <button className="task-text-btn" onClick={onClear}>重置搜索和筛选</button> :
        view === 'pending' ? <><p>想到要做的事，就先记在这里。</p><button type="button" className="task-text-btn"
          aria-haspopup="dialog" onClick={e => onAdd(e.currentTarget)}
          onKeyDown={e => { if (e.key === 'Enter' && e.repeat) e.preventDefault() }}>去添加任务</button></>
        : <p>{view === 'trash' ? '移入回收站的任务可在这里恢复。' : '勾选待办后，你可以在这里重新打开它。'}</p>}
    </div>
  }
  return <div className="task-groups">{groups.map(group => {
    const hidden = collapsed.has(group.key)
    return <section className="task-group" key={group.key} aria-label={group.label} data-group={group.key}>
      <h3><button aria-expanded={!hidden} aria-controls={'task-group-' + group.key} onClick={() => setCollapsed(prev => {
        const next = new Set(prev)
        if (hidden) next.delete(group.key)
        else next.add(group.key)
        return next
      })}><ChevronDown className={hidden ? 'task-folded' : ''} aria-hidden="true" />{group.label}
        <span className="task-group-count">{group.tasks.length}</span></button></h3>
      <ul id={'task-group-' + group.key} hidden={hidden}>{!hidden && group.tasks.map(task => {
        const done = task.completedAt !== null
        const series = task.seriesId ? seriesById.get(task.seriesId) : undefined
        const reopen = !series || !done || (series.undo?.previousTaskId === task.id && taskService.canReopen(task, series, tasks))
        const overdue = group.key === 'overdue'
        const warning = deadlineWarning(task)
        return <li key={task.id} className={'task-row' + (selectedId === task.id ? ' task-selected' : '')}>
          {view !== 'trash' && <label className="task-check-area"><input type="checkbox" checked={done}
            aria-label={(!reopen ? '已完成：' : done ? '重新打开：' : '完成：') + task.title} disabled={busy || !reopen}
            onChange={() => onToggle(task)} /></label>}
          <div className="task-row-main">
            <button className={'task-title' + (done && view !== 'trash' ? ' task-done' : '')}
              data-task-id={task.id} aria-current={selectedId === task.id ? 'true' : undefined}
              onClick={e => onSelect(task, e.currentTarget)}>{task.title}</button>
            {series && <span className="task-row-repeat"><Repeat2 aria-hidden="true" />
              {task.ruleRevision === series.ruleRevision ? describeRule(series.rule) : '周期任务 · 规则版本 ' + task.ruleRevision}</span>}
            {!!task.notes && <p className="task-excerpt">{task.notes.slice(0, 160)}</p>}
            {warning && <p className="task-time-warning">{warning}</p>}
          </div>
          <div className="task-row-meta">
            {task.priority !== 'medium' && <span className={'task-priority task-priority-' + task.priority}>
              <Flag aria-hidden="true" /><PriorityText priority={task.priority} /></span>}
            {task.dueDate && <span className={'task-due' + (overdue ? ' task-overdue' : '')}>
              {overdue && '逾期 · '}<time dateTime={task.dueDate + (task.dueTime ? 'T' + task.dueTime : '')}>{task.dueDate} · {task.dueTime ?? '全天'}</time></span>}
          </div>
          {view === 'trash' && <div className="task-row-tools">
            <button className="task-chip" aria-label={'恢复：' + task.title} disabled={busy} onClick={() => onRestore(task)}>
              <RotateCcw aria-hidden="true" />恢复</button>
            <button className="task-chip task-danger" aria-label={'永久删除：' + task.title} disabled={busy} onClick={() => onPurge(task)}>
              <Trash2 aria-hidden="true" />永久删除</button>
          </div>}
        </li>
      })}</ul>
    </section>
  })}</div>
}
