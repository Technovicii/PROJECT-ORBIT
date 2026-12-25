import { dueClassifier, dueLabels, type DueGroup } from './taskDates.ts'
import type { Task, TaskPriority } from './taskModel.ts'

import type { RecurrenceSeries } from './recurrenceModel.ts'

export type TaskTypeFilter = 'all' | 'ordinary' | 'recurring'
export type TaskView = 'pending' | 'completed' | 'trash'
export type TaskGroup = { key: DueGroup | 'completed' | 'trash'; label: string; tasks: Task[] }
const rank = { high: 0, medium: 1, low: 2 }
const groups: DueGroup[] = ['overdue', 'today', 'tomorrow', 'next7', 'later', 'undated']
const textOrder = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0
const tieBreak = (a: Task, b: Task) => a.createdAt - b.createdAt || textOrder(a.id, b.id)

function datedFirst(a: string | null, b: string | null): number {
  if (a === null || b === null) return Number(a === null) - Number(b === null)
  return textOrder(a, b)
}

function pendingOrder(a: Task, b: Task): number {
  return datedFirst(a.dueDate, b.dueDate) || datedFirst(a.dueTime, b.dueTime)
    || rank[a.priority] - rank[b.priority] || tieBreak(a, b)
}

export function taskView(task: Task, series?: RecurrenceSeries | readonly RecurrenceSeries[] | ReadonlyMap<string, RecurrenceSeries>): TaskView | null {
  if (task.deletedAt !== null) return 'trash'
  if (task.skippedAt != null) return null
  if (task.completedAt !== null) return 'completed'
  if (!task.seriesId) return 'pending'
  const s = series && ('get' in series ? series.get(task.seriesId) : 'id' in series ? series : series.find(s => s.id === task.seriesId))
  return s?.id === task.seriesId && s.status === 'active' && s.activeTaskId === task.id ? 'pending' : null
}

export function matchesSubtask(task: Task, query: string) {
  const term = query.trim().toLowerCase()
  return !!term && !!task.subtasks?.some(item => item.title.toLowerCase().includes(term))
}

export function selectTaskGroups(
  rows: readonly Task[], view: TaskView, query: string, priority: TaskPriority | 'all', now: Date,
  series: readonly RecurrenceSeries[] = [], type: TaskTypeFilter = 'all',
): TaskGroup[] {
  const term = query.trim().toLowerCase()
  const byId = new Map(series.map(s => [s.id, s]))
  const filtered = rows.filter(t => taskView(t, byId) === view
    && (type === 'all' || (type === 'recurring') === Boolean(t.seriesId)) && (priority === 'all' || t.priority === priority)
    && (!term || t.title.toLowerCase().includes(term) || t.notes.toLowerCase().includes(term) || matchesSubtask(t,term)))
  if (!filtered.length) return []
  if (view !== 'pending') {
    const stamp = view === 'trash' ? 'deletedAt' : 'completedAt'
    filtered.sort((a, b) => b[stamp]! - a[stamp]! || tieBreak(a, b))
    return [{ key: view, label: view === 'trash' ? '回收站' : '已完成', tasks: filtered }]
  }
  const buckets = new Map<DueGroup, Task[]>()
  const classify = dueClassifier(now)
  for (const task of filtered) {
    const key = classify(task)
    const bucket = buckets.get(key)
    if (bucket) bucket.push(task)
    else buckets.set(key, [task])
  }
  return groups.flatMap(key => {
    const tasks = buckets.get(key)
    return tasks ? [{ key, label: dueLabels[key], tasks: tasks.sort(pendingOrder) }] : []
  })
}
