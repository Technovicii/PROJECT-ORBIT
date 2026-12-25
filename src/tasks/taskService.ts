import { normalizeTaskDraft, TaskInputError, type Task, type TaskDraft } from './taskModel'
import type { RecurrenceSeries } from './recurrenceModel'
import { reconcileSubtasks, sameSubtaskTemplates } from './subtaskModel'
import { changed, current, newId, newTask, TaskConflictError, tasks, watchWorkspace, write, type StoredTask } from './taskWorkspace'
import { recurringOperations, changeRecurringTrash, mutateOccurrenceChecklist } from './recurringService'
import { completedChecklist, checklistWithChange, type ChecklistChange } from './subtaskMutation'

export { isTaskConflict, taskErrorMessage } from './taskWorkspace'

function watch(next: (rows: Task[]) => void, error: (reason: unknown) => void) {
  return watchWorkspace(snapshot => next(snapshot.tasks), error)
}
async function create(input: TaskDraft): Promise<Task> {
  const fields = normalizeTaskDraft(input)
  return write(async () => {
    // newTask creates a fresh unchecked instance even when copying a history row.
    const row = newTask(fields, Date.now())
    await tasks.add(row)
    return row
  })
}
async function ordinary(id: string, revision: number) {
  const row = await current(id, revision, false)
  if (row.seriesId !== undefined) throw new TaskConflictError()
  return row
}
async function storeOrdinary(row: StoredTask, fields: Partial<Task>, now: number): Promise<Task> {
  const next = changed(row, fields, now)
  delete next.completionUndo
  await tasks.put(next)
  return next
}
async function update(id: string, revision: number, input: TaskDraft): Promise<Task> {
  const { subtasks, ...fields } = normalizeTaskDraft(input)
  return write(async () => {
    const row = await ordinary(id, revision)
    const edited = subtasks !== undefined && !sameSubtaskTemplates(row.subtasks, subtasks)
    if (edited && row.completedAt !== null) throw new TaskConflictError('已完成任务的子任务只读；请先重新打开父任务。')
    return storeOrdinary(row, edited ? { ...fields, subtasks: reconcileSubtasks(row.subtasks, subtasks) } : fields, Date.now())
  })
}
function changeChecklist(task: Task, change: ChecklistChange, series?: RecurrenceSeries): Promise<{ task: Task; series?: RecurrenceSeries }> {
  if (task.seriesId !== undefined || series) return mutateOccurrenceChecklist(task, series, change)
  return write(async () => {
    const row = await ordinary(task.id, task.revision), now = Date.now()
    if (row.completedAt !== null) throw new TaskConflictError('已完成任务的子任务只读；请先重新打开父任务。')
    const subtasks = checklistWithChange(row.subtasks, change, now)
    return { task: subtasks ? await storeOrdinary(row, { subtasks }, now) : row }
  })
}
function setSubtaskCompleted(task: Task, subtaskId: string, targetCompleted: boolean, series?: RecurrenceSeries) {
  return changeChecklist(task, { kind: 'set', id: subtaskId, target: targetCompleted }, series)
}
function appendSubtask(task: Task, title: string, series?: RecurrenceSeries) {
  return changeChecklist(task, { kind: 'append', id: newId(), title }, series)
}

export type CompleteReceipt = { taskId: string; revision: number; completedAt: number }
async function completeInside(row: StoredTask, confirmRemaining: boolean) {
  if (row.completedAt !== null) throw new TaskConflictError()
  const now = Date.now()
  const checklist = completedChecklist(row.subtasks, now, confirmRemaining)
  const task = changed(row, { completedAt: now, ...checklist }, now)
  // Only affected IDs are needed: each of these was null before this action,
  // every other timestamp is untouched. Do not trust a snapshot from the UI.
  task.completionUndo = { revision: task.revision, previouslyPending: (row.subtasks ?? []).filter(s => s.completedAt === null).map(s => s.id) }
  await tasks.put(task)
  return { task, undo: { taskId: task.id, revision: task.revision, completedAt: now } satisfies CompleteReceipt }
}
function completeTask(task: Task, confirmRemaining = false) {
  return write(async () => completeInside(await ordinary(task.id, task.revision), confirmRemaining))
}
function undoComplete(receipt: CompleteReceipt) {
  return write(async () => {
    const row = await ordinary(receipt.taskId, receipt.revision)
    const saved = row.completionUndo
    if (!saved || saved.revision !== row.revision || row.completedAt === null || row.completedAt !== receipt.completedAt) throw new TaskConflictError()
    const pending = saved.previouslyPending
    if (!Array.isArray(pending) || pending.length > (row.subtasks?.length ?? 0)) throw new TaskConflictError()
    const ids = new Set(pending)
    const restored = (row.subtasks ?? []).filter(s => ids.has(s.id) && s.completedAt === row.completedAt)
    if (restored.length !== pending.length || ids.size !== pending.length) throw new TaskConflictError()
    const subtasks = ids.size ? { subtasks: row.subtasks!.map(s => ids.has(s.id) ? { ...s, completedAt: null } : s) } : {}
    return storeOrdinary(row, { completedAt: null, ...subtasks }, Date.now())
  })
}
// Historical reopen is deliberately different from Undo: it keeps the existing
// checklist. The legacy completion method does not imply bulk confirmation.
function setCompleted(id: string, revision: number, completed: boolean) {
  return write(async () => {
    const row = await ordinary(id, revision)
    if (typeof completed !== 'boolean') throw new TaskInputError('subtasks', '请选择有效的任务状态。')
    if ((row.completedAt !== null) === completed) return row
    return completed ? (await completeInside(row, false)).task : storeOrdinary(row, { completedAt: null }, Date.now())
  })
}
function changeTrash(action: 'trash' | 'restore' | 'purge', id: string, revision: number, series?: RecurrenceSeries) {
  return write(async () => {
    const row = await current(id, revision, action !== 'trash')
    if (row.seriesId !== undefined) return (await changeRecurringTrash(action, row, series)).task
    if (series) throw new TaskConflictError()
    if (action === 'purge') { await tasks.delete(id); return row }
    const now = Date.now()
    return storeOrdinary(row, { deletedAt: action === 'trash' ? now : null }, now)
  })
}
function moveToTrash(id: string, revision: number, series?: RecurrenceSeries) { return changeTrash('trash', id, revision, series) }
function restore(id: string, revision: number, series?: RecurrenceSeries) { return changeTrash('restore', id, revision, series) }
async function purge(id: string, revision: number, series?: RecurrenceSeries) { await changeTrash('purge', id, revision, series) }
export const taskService = { create, update, setCompleted, completeTask, undoComplete, appendSubtask, setSubtaskCompleted,
  moveToTrash, restore, purge, watch, watchWorkspace, ...recurringOperations }
