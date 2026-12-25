import { deadlineIssue } from './taskDates.ts'

export class TaskInputError extends Error {
  override name = 'TaskInputError'
  readonly field: keyof TaskDraft

  constructor(field: keyof TaskDraft, message: string) {
    super(message)
    this.field = field
  }
}

export type TaskPriority = 'high' | 'medium' | 'low'
export type TaskDraft = {
  title: string
  notes: string
  priority: TaskPriority
  dueDate: string | null
  dueTime: string | null
}
export type Task = TaskDraft & {
  id: string
  projectId: string | null
  createdAt: number
  updatedAt: number
  completedAt: number | null
  deletedAt: number | null
  revision: number
}

export const maxTaskTitle = 200
export const maxTaskNotes = 5000

export function emptyTaskDraft(): TaskDraft {
  return { title: '', notes: '', priority: 'medium', dueDate: null, dueTime: null }
}

function exceeds(text: string, limit: number): boolean {
  return text.length > limit && (text.length > limit * 2 || Array.from(text).length > limit)
}

export function normalizeTaskDraft(draft: TaskDraft): TaskDraft {
  const title = typeof draft.title === 'string' ? draft.title.trim() : ''
  if (!title) throw new TaskInputError('title', '请输入任务标题，不能只有空格。')
  if (exceeds(title, maxTaskTitle)) throw new TaskInputError('title', `任务标题不能超过 ${maxTaskTitle} 个字符。`)
  if (typeof draft.notes !== 'string' || exceeds(draft.notes, maxTaskNotes)) {
    throw new TaskInputError('notes', `任务备注必须是文本，且不能超过 ${maxTaskNotes} 个字符。`)
  }
  if (!['high', 'medium', 'low'].includes(draft.priority)) throw new TaskInputError('priority', '请选择有效的任务优先级。')
  const issue = deadlineIssue(draft)
  if (issue) throw new TaskInputError(issue.field, issue.message)
  return { title, notes: draft.notes, priority: draft.priority, dueDate: draft.dueDate, dueTime: draft.dueTime }
}
