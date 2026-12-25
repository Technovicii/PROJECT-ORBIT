import { normalizeTaskDraft, type Task, type TaskDraft } from './taskModel'
import type { RecurrenceSeries } from './recurrenceModel'
import { changed, current, newTask, TaskConflictError, tasks, watchWorkspace, write } from './taskWorkspace'
import { recurringOperations, changeRecurringTrash } from './recurringService'

export { isTaskConflict, taskErrorMessage } from './taskWorkspace'

function watch(next: (rows: Task[]) => void, error: (reason: unknown) => void) {
  return watchWorkspace(snapshot => next(snapshot.tasks), error)
}
async function create(input: TaskDraft): Promise<Task> {
  const fields = normalizeTaskDraft(input)
  return write(async () => {
    const row = newTask(fields, Date.now())
    await tasks.add(row)
    return row
  })
}
type Change = Partial<Pick<Task, keyof TaskDraft | 'completedAt'>>
function revise(id: string, revision: number, patch: (row: Task, now: number) => Change | null): Promise<Task> {
  return write(async () => {
    const row = await current(id, revision, false)
    // Recurring tasks require the series snapshot and explicit operation. The
    // legacy update/checkbox API must never become a way around those checks.
    if (row.seriesId !== undefined) throw new TaskConflictError()
    const now = Date.now()
    const fields = patch(row, now)
    if (!fields) return row
    const next = changed(row, fields, now)
    await tasks.put(next)
    return next
  })
}
async function update(id: string, revision: number, input: TaskDraft): Promise<Task> {
  const fields = normalizeTaskDraft(input)
  return revise(id, revision, () => fields)
}
function setCompleted(id: string, revision: number, completed: boolean) {
  return revise(id, revision, (row, now) =>
    (row.completedAt !== null) === completed ? null : { completedAt: completed ? now : null })
}
function changeTrash(action: 'trash' | 'restore' | 'purge', id: string, revision: number, series?: RecurrenceSeries) {
  return write(async () => {
    const row = await current(id, revision, action !== 'trash')
    if (row.seriesId !== undefined) return (await changeRecurringTrash(action, row, series)).task
    if (series) throw new TaskConflictError()
    if (action === 'purge') { await tasks.delete(id); return row }
    const now = Date.now()
    const next = changed(row, { deletedAt: action === 'trash' ? now : null }, now)
    await tasks.put(next)
    return next
  })
}
function moveToTrash(id: string, revision: number, series?: RecurrenceSeries) { return changeTrash('trash', id, revision, series) }
function restore(id: string, revision: number, series?: RecurrenceSeries) { return changeTrash('restore', id, revision, series) }
async function purge(id: string, revision: number, series?: RecurrenceSeries) { await changeTrash('purge', id, revision, series) }
export const taskService = { create, update, setCompleted, moveToTrash, restore, purge, watch, watchWorkspace, ...recurringOperations }
