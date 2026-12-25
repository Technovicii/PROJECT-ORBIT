import { validReminder, type ReminderRule } from './reminderModel.ts'
import { deadlineIssue } from './taskDates.ts'
import { subtaskTemplates, type Subtask, type SubtaskTemplate } from './subtaskModel.ts'
import { TaskInputError } from './taskInputError.ts'

export { TaskInputError } from './taskInputError.ts'

export type TaskPriority = 'high' | 'medium' | 'low'
export type TaskDraft = {
  /** Omitted means this editor is not changing the checklist. */
  subtasks?: SubtaskTemplate[]
  reminder?: ReminderRule | null
  title: string
  notes: string
  priority: TaskPriority
  dueDate: string | null
  dueTime: string | null
}
export type Task = Omit<TaskDraft, 'subtasks'> & {
  subtasks?: Subtask[]
  id: string
  reminderVersion?: number
  /** Ordinary v1 rows intentionally have none of these fields (including no unique key). */
  seriesId?: string
  occurrenceKey?: string
  scheduledDate?: string
  scheduledTime?: string | null
  ruleRevision?: number
  skippedAt?: number | null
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

function normalizeDraft(draft: TaskDraft, recurring: boolean): TaskDraft {
  const title = typeof draft.title === 'string' ? draft.title.trim() : ''
  if (!title) throw new TaskInputError('title', '请输入任务标题，不能只有空格。')
  if (exceeds(title, maxTaskTitle)) throw new TaskInputError('title', `任务标题不能超过 ${maxTaskTitle} 个字符。`)
  if (typeof draft.notes !== 'string' || exceeds(draft.notes, maxTaskNotes)) {
    throw new TaskInputError('notes', `任务备注必须是文本，且不能超过 ${maxTaskNotes} 个字符。`)
  }
  if (!['high', 'medium', 'low'].includes(draft.priority)) throw new TaskInputError('priority', '请选择有效的任务优先级。')
  const issue = deadlineIssue(draft, recurring)
  if (issue) throw new TaskInputError(issue.field, issue.message)
  if (recurring && draft.dueDate === null) throw new TaskInputError('dueDate', '重复任务需要有效的截止日期。')
  if (draft.reminder != null && !validReminder(draft.reminder)) throw new TaskInputError('reminder', '请选择有效的提醒规则。')
  const candidate = draft.reminder
  const rule = !draft.dueDate || !candidate || ((draft.dueTime === null) !== (candidate.kind === 'allDay'))
    ? null : candidate
  const reminder: ReminderRule | null = !rule ? null : rule.kind === 'allDay' ? { kind: rule.kind, daysBefore: rule.daysBefore, time: rule.time }
    : rule.kind === 'minutes' ? { kind: rule.kind, minutes: rule.minutes } : { kind: rule.kind }
  return { ...(draft.reminder === undefined ? {} : { reminder }), title, notes: draft.notes, priority: draft.priority, dueDate: draft.dueDate, dueTime: draft.dueTime,
    ...(draft.subtasks === undefined ? {} : { subtasks: subtaskTemplates(draft.subtasks) }) }
}

export function normalizeTaskDraft(draft: TaskDraft): TaskDraft {
  return normalizeDraft(draft, false)
}

/** A recurring calendar plan survives DST gaps and even a skipped local date.
 * Keep valid civil fields verbatim; the list/preview use deadlineWarning and dueClassifier.
 * Ordinary tasks retain their stricter local instant validation. */
export function normalizeRecurringTaskDraft(draft: TaskDraft): TaskDraft {
  return normalizeDraft(draft, true)
}
