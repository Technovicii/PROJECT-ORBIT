import { subtaskTemplates, type Subtask } from './subtaskModel'
import { TaskInputError } from './taskModel'

export type ChecklistChange = { kind: 'set'; id: string; target: boolean } | { kind: 'append'; id: string; title: string }

/** Caller holds the workspace write transaction; null means a checked idempotent no-op. */
export function checklistWithChange(items: Subtask[] | undefined, change: ChecklistChange, now: number): Subtask[] | null {
  const list = items ?? []
  if (change.kind === 'append') {
    const data = subtaskTemplates([...list, { id: change.id, title: change.title }])
    return [...list, { ...data[data.length - 1], completedAt: null }]
  }
  const item = list.find(s => s.id === change.id)
  if (!item || typeof change.target !== 'boolean') throw new TaskInputError('subtasks', '子任务不存在或目标状态无效。请核对最新清单。')
  if ((item.completedAt !== null) === change.target) return null
  return list.map(s => s === item ? { ...s, completedAt: change.target ? now : null } : s)
}

export function completedChecklist(items: Subtask[] | undefined, now: number, explicitlyConfirmed: boolean) {
  if (!items?.some(s => s.completedAt === null)) return {}
  if (explicitlyConfirmed !== true) throw new TaskInputError('subtasks', '还有未完成的子任务，请先确认是否同时完成剩余子任务。')
  return { subtasks: items.map(s => s.completedAt === null ? { ...s, completedAt: now } : s) }
}
