// Scheduling and lifecycle are explicit user actions. Every public mutation below
// enters a single two-store IDB transaction; background reads never repair or advance.
import { normalizeRecurringTaskDraft, TaskInputError, type Task, type TaskDraft } from './taskModel'
import { nextOccurrence, recurrenceProblem } from './recurrenceDates'
import { normalizeSubtasks, previewTemplateChange, reconcileSubtasks, sameSubtaskTemplates, subtaskTemplates } from './subtaskModel'
import { checklistWithChange, completedChecklist, type ChecklistChange } from './subtaskMutation'
import type { AdvanceReceipt, RecurrenceRule, RecurrenceSeries } from './recurrenceModel'
import { assertStoredSeriesSubtasks, bump, changed, current, newId, newTask, seriesTable, tasks, TaskConflictError, type StoredTask, write } from './taskWorkspace'

type Plan = { template: TaskDraft; anchorDate: string; rule: RecurrenceRule }
type AdvanceAction = 'complete' | 'skip'
function plan(input: TaskDraft, rule: RecurrenceRule): Plan {
  const template = normalizeRecurringTaskDraft(input)
  const problem = recurrenceProblem(rule, template.dueDate)
  if (problem || !template.dueDate) throw new TaskInputError('dueDate', problem ?? '请先选择首次截止日期。')
  // Copy just the validated union fields: callers may keep editing the draft
  // while an open/transaction is pending.
  const { endDate } = rule
  let copy: RecurrenceRule
  switch (rule.kind) {
    case 'weekdays': copy = { kind: rule.kind, endDate }; break
    case 'daily': copy = { kind: rule.kind, interval: rule.interval, endDate }; break
    case 'weekly': copy = { kind: rule.kind, interval: rule.interval, weekdays: [...rule.weekdays].sort((a, b) => a - b), endDate }; break
    case 'monthly': copy = { kind: rule.kind, interval: rule.interval, day: rule.day, endDate }; break
    case 'yearly': copy = { kind: rule.kind, interval: rule.interval, month: rule.month, day: rule.day, endDate }; break
  }
  return { template, anchorDate: template.dueDate, rule: copy }
}
function key(id: string, ruleRevision: number, date: string) { return id + ':' + ruleRevision + ':' + date }
function occurrence(series: RecurrenceSeries, date: string) {
  return { seriesId: series.id, occurrenceKey: key(series.id, series.ruleRevision, date),
    ruleRevision: series.ruleRevision, scheduledDate: date, scheduledTime: series.template.dueTime, skippedAt: null }
}
function hasPlanKey(row: Task, series: RecurrenceSeries) {
  return row.seriesId === series.id && typeof row.scheduledDate === 'string' && Number.isSafeInteger(row.ruleRevision) &&
    row.occurrenceKey === key(series.id, row.ruleRevision!, row.scheduledDate)
}
function inactive(row: Task) { return row.completedAt !== null || row.skippedAt != null }
function activeMatches(row: Task, series: RecurrenceSeries) {
  return series.status !== 'ended' && series.activeTaskId === row.id && !inactive(row) && hasPlanKey(row, series) &&
    row.ruleRevision === series.ruleRevision && row.scheduledDate === series.cursorDate &&
    (!series.consumedThrough || series.cursorDate > series.consumedThrough)
}
async function checkedSeries(expected: RecurrenceSeries | undefined): Promise<RecurrenceSeries> {
  if (!expected) throw new TaskConflictError()
  const series = await seriesTable.get(expected.id)
  if (!series || series.revision !== expected.revision || series.status !== expected.status ||
      series.ruleRevision !== expected.ruleRevision || series.cursorDate !== expected.cursorDate ||
      series.activeTaskId !== expected.activeTaskId) throw new TaskConflictError()
  assertStoredSeriesSubtasks(series)
  return series
}
function assertTaskSnapshot(row: Task, expected: Task) {
  if (row.seriesId !== expected.seriesId || row.occurrenceKey !== expected.occurrenceKey ||
      row.scheduledDate !== expected.scheduledDate || row.ruleRevision !== expected.ruleRevision) throw new TaskConflictError()
}
async function activeRows(task: Task, expected: RecurrenceSeries) {
  const [row, series] = await Promise.all([current(task.id, task.revision, false), checkedSeries(expected)])
  assertTaskSnapshot(row, task)
  if (!activeMatches(row, series)) throw new TaskConflictError()
  return { row, series }
}
function changeSeries(series: RecurrenceSeries, fields: Partial<RecurrenceSeries>, now: number): RecurrenceSeries {
  const updated = changed(series, fields, now)
  // Every mutation invalidates previous undo, including edits, pause and history deletion.
  delete updated.undo
  return updated
}
async function insertSeries(settings: Plan, existing?: Task): Promise<Task> {
  const now = Date.now(), { template, anchorDate } = settings
  const { subtasks: desired, ...fields } = template
  // Conversion does not reset the active instance. An old field-only editor
  // must copy its existing checklist into the new template, never erase it.
  const row = existing
    ? changed(existing, { ...fields, ...(desired === undefined ? {} : { subtasks: reconcileSubtasks(existing.subtasks, desired) }) }, now)
    : newTask(template, now)
  const checklist = row.subtasks === undefined ? {} : { subtasks: subtaskTemplates(row.subtasks) }
  const series: RecurrenceSeries = { ...settings, template: { ...fields, ...(row.reminder ? { reminder: row.reminder } : {}), ...checklist }, id: newId(), cursorDate: anchorDate, activeTaskId: row.id,
    projectId: row.projectId, consumedThrough: null, status: 'active', revision: 1, ruleRevision: 1, createdAt: now, updatedAt: now }
  const first = { ...row, ...occurrence(series, anchorDate) }
  await seriesTable.add(series)
  if (existing) await tasks.put(first)
  else await tasks.add(first)
  return first
}
async function createRecurring(input: TaskDraft, rule: RecurrenceRule) {
  const settings = plan(input, rule)
  return write(() => insertSeries(settings))
}
async function convertToRecurring(task: Task, input: TaskDraft, rule: RecurrenceRule) {
  const settings = plan(input, rule)
  return write(async () => {
    const row = await current(task.id, task.revision, false)
    if (row.seriesId !== undefined || inactive(row)) throw new TaskConflictError()
    return insertSeries(settings, row)
  })
}
async function updateOccurrence(task: Task, expected: RecurrenceSeries, input: TaskDraft) {
  const { subtasks: desired, ...normalized } = normalizeRecurringTaskDraft(input)
  if (!normalized.dueDate) throw new TaskInputError('dueDate', '重复任务需要本次截止日期。')
  return write(async () => {
    const { row, series } = await activeRows(task, expected), now = Date.now()
    const edited = desired !== undefined && !sameSubtaskTemplates(row.subtasks, desired)
    if (edited && series.status !== 'active') throw new TaskConflictError('请先恢复系列，再编辑本次子任务。')
    const updated = changed(row, edited ? { ...normalized, subtasks: reconcileSubtasks(row.subtasks, desired) } : normalized, now)
    await tasks.put(updated)
    await seriesTable.put(changeSeries(series, {}, now))
    return updated
  })
}
async function updateSeries(task: Task, expected: RecurrenceSeries, input: TaskDraft, rule: RecurrenceRule, confirmChecklistReplacement = false) {
  const settings = plan(input, rule)
  return write(async () => {
    const { row, series } = await activeRows(task, expected), now = Date.now()
    // A new rule changes future dates, not spent dates. This watermark survives
    // permanent deletion of history and every rule-version change.
    if (series.consumedThrough && settings.anchorDate <= series.consumedThrough) {
      throw new TaskInputError('dueDate', '新首日必须晚于已完成或跳过的最后计划日期：' + series.consumedThrough + '。')
    }
    const { subtasks: desired, ...fields } = settings.template
    const oldTemplate = series.template.subtasks
    const impact = previewTemplateChange(row.subtasks, oldTemplate, desired)
    if (impact.changed && series.status !== 'active') throw new TaskConflictError('请先恢复系列，再编辑子任务模板。')
    if (impact.changed && (impact.removed.length || impact.renamed.length || impact.reordered) && confirmChecklistReplacement !== true) {
      throw new TaskInputError('subtasks', '请先确认模板更新对本次清单中标题、顺序和移除项的影响。')
    }
    const effective = desired ?? oldTemplate
    // An edit to unrelated template fields retains both the series rule and any
    // current-only override. Explicit null is different from omission.
    const old = series.template.reminder
    const retained = fields.reminder === undefined && old && ((fields.dueTime === null) === (old.kind === 'allDay'))
      ? { reminder: old } : {}
    const template = { ...fields, ...retained, ...(effective === undefined ? {} : { subtasks: effective }) }
    const updatedSeries = changeSeries(series, { ...settings, template, ruleRevision: bump(series.ruleRevision), cursorDate: settings.anchorDate }, now)
    const updated = changed(row, { ...fields, ...(impact.changed ? { subtasks: impact.items } : {}),
      ...occurrence(updatedSeries, settings.anchorDate) }, now)
    await tasks.put(updated)
    await seriesTable.put(updatedSeries)
    return updated
  })
}

// Caller holds the active task + current-series write transaction. Applied to
// explicit resume-and-skip as well as an ordinary one-click complete/skip.
async function advanceInside(row: StoredTask, series: RecurrenceSeries, action: AdvanceAction, at: Date, confirmRemaining = false) {
  const before = series.status
  if ((before !== 'active' && before !== 'paused') || (action !== 'complete' && action !== 'skip')) throw new TaskConflictError()
  const { date, bypassed } = nextOccurrence(series.rule, series.anchorDate, series.cursorDate, series.template.dueTime, at)
  const now = at.getTime()
  const checklist = action === 'complete' ? completedChecklist(row.subtasks, now, confirmRemaining) : {}
  const task = changed(row, { ...checklist, completedAt: action === 'complete' ? now : null, skippedAt: action === 'skip' ? now : null }, now)
  const next = date ? { ...newTask({ ...series.template, dueDate: date }, now, series.projectId ?? null), ...occurrence(series, date) } : null
  const updated = changeSeries(series, { consumedThrough: series.cursorDate, cursorDate: date ?? series.cursorDate, activeTaskId: next?.id ?? null, status: next ? 'active' : 'ended' }, now)
  const undo: AdvanceReceipt = { seriesId: series.id, seriesRevision: updated.revision, previousTaskId: task.id,
    previousRevision: task.revision, previousConsumedThrough: series.consumedThrough ?? null, previousCursor: series.cursorDate, previousStatus: before, nextTaskId: updated.activeTaskId, nextRevision: next?.revision ?? null }
  // Only bulk completion changes child timestamps; one bounded immutable prior
  // snapshot lives on this series and is cleared by any subsequent mutation.
  if (checklist.subtasks) undo.previousSubtasks = normalizeSubtasks(row.subtasks)
  updated.undo = undo
  await tasks.put(task)
  if (next) await tasks.add(next)
  await seriesTable.put(updated)
  return { task, next, series: updated, undo, bypassed }
}
function advance(task: Task, expected: RecurrenceSeries, action: AdvanceAction, now?: Date, confirmRemaining = false) {
  return write(async () => {
    const { row, series } = await activeRows(task, expected)
    if (series.status !== 'active') throw new TaskConflictError()
    // Production time sampled AFTER acquiring the write lock; never schedule
    // from a stale preflight preview when an action spans local midnight.
    return advanceInside(row, series, action, now ?? new Date(), confirmRemaining)
  })
}
// A real checklist write is an edit to this occurrence, never to its template.
export function mutateOccurrenceChecklist(task: Task, expected: RecurrenceSeries | undefined, change: ChecklistChange) {
  return write(async () => {
    if (!expected) throw new TaskConflictError()
    const { row, series } = await activeRows(task, expected), now = Date.now()
    if (series.status !== 'active') throw new TaskConflictError('请先恢复周期系列，再执行本次子任务。')
    const subtasks = checklistWithChange(row.subtasks, change, now)
    if (!subtasks) return { task: row, series }
    const updated = changed(row, { subtasks }, now), updatedSeries = changeSeries(series, {}, now)
    await tasks.put(updated)
    await seriesTable.put(updatedSeries)
    return { task: updated, series: updatedSeries }
  })
}
function pause(task: Task, expected: RecurrenceSeries) {
  return write(async () => {
    const { series } = await activeRows(task, expected)
    if (series.status !== 'active') throw new TaskConflictError()
    const paused = changeSeries(series, { status: 'paused' }, Date.now())
    await seriesTable.put(paused)
    return paused
  })
}
function resume(task: Task, expected: RecurrenceSeries, mode: 'keep' | 'skip', now?: Date) {
  return write(async () => {
    const { row, series } = await activeRows(task, expected)
    if (series.status !== 'paused') throw new TaskConflictError()
    if (mode === 'skip') return (await advanceInside(row, series, 'skip', now ?? new Date())).series
    if (mode !== 'keep') throw new TaskConflictError()
    const active = changeSeries(series, { status: 'active' }, Date.now())
    await seriesTable.put(active)
    return active
  })
}
function end(task: Task, expected: RecurrenceSeries, mode: 'detach' | 'cancel') {
  return write(async () => {
    const { row, series } = await activeRows(task, expected), now = Date.now()
    if (mode !== 'detach' && mode !== 'cancel') throw new TaskConflictError()
    const ordinary = changed(row, { deletedAt: mode === 'cancel' ? now : null }, now)
    delete ordinary.seriesId; delete ordinary.occurrenceKey; delete ordinary.ruleRevision
    delete ordinary.scheduledDate; delete ordinary.scheduledTime; delete ordinary.skippedAt
    const ended = changeSeries(series, { status: 'ended', activeTaskId: null }, now)
    await tasks.put(ordinary)
    await seriesTable.put(ended)
    return ended
  })
}

const receiptKeys = ['seriesId', 'seriesRevision', 'previousTaskId', 'previousRevision', 'nextTaskId',
  'nextRevision', 'previousCursor', 'previousStatus', 'previousConsumedThrough'] as const
const undoConflict = () => new TaskConflictError('无法撤销：这不是该系列最新的可撤销操作，或下一实例、系列已被修改。本次未写入。')
function receiptMatches(row: Task, series: RecurrenceSeries, next: Task | undefined): boolean {
  const receipt = series.undo
  if (!receipt || receipt.seriesId !== series.id || receipt.seriesRevision !== series.revision ||
      receipt.previousTaskId !== row.id || receipt.previousRevision !== row.revision ||
      receipt.previousCursor !== row.scheduledDate || series.consumedThrough !== receipt.previousCursor || !hasPlanKey(row, series) || row.ruleRevision !== series.ruleRevision ||
      row.deletedAt !== null || (row.completedAt !== null) === (row.skippedAt != null) ||
      receipt.nextTaskId !== series.activeTaskId) return false
  if (receipt.nextTaskId === null) {
    return receipt.nextRevision === null && series.status === 'ended' && series.cursorDate === receipt.previousCursor
  }
  return !!next && series.status === 'active' && next.id === receipt.nextTaskId &&
    next.revision === receipt.nextRevision && next.deletedAt === null && activeMatches(next, series)
}
function canReopen(row: Task, series: RecurrenceSeries, rows: readonly Task[]): boolean {
  // The view may hide a button; correctness never relies on this preview.
  return receiptMatches(row, series, rows.find(item => item.id === series.activeTaskId))
}
function undoAdvance(receipt: AdvanceReceipt) {
  return write(async () => {
    const series = await seriesTable.get(receipt.seriesId)
    if (series) assertStoredSeriesSubtasks(series)
    const saved = series?.undo
    if (!series || !saved || !receiptKeys.every(k => receipt[k] === saved[k])) throw undoConflict()
    const [row, next] = await Promise.all([tasks.get(saved.previousTaskId), saved.nextTaskId ? tasks.get(saved.nextTaskId) : undefined])
    if (!row || !receiptMatches(row, series, next)) throw undoConflict()
    const now = Date.now()
    // These direct reads do not pass through current(). Never overwrite a
    // structurally damaged checklist, including the generated instance.
    normalizeSubtasks(row.subtasks)
    if (next) normalizeSubtasks(next.subtasks)
    const previous = saved.previousSubtasks
    if (previous && (row.completedAt === null || !sameSubtaskTemplates(previous, row.subtasks) ||
        !previous.some(s => s.completedAt === null) ||
        previous.some((s, i) => row.subtasks![i].completedAt !== (s.completedAt ?? row.completedAt)))) throw undoConflict()
    const restored = changed(row, { completedAt: null, skippedAt: null, ...(previous ? { subtasks: previous } : {}) }, now)
    const restoredSeries = changeSeries(series, { status: saved.previousStatus, activeTaskId: row.id, consumedThrough: saved.previousConsumedThrough ?? null, cursorDate: saved.previousCursor }, now)
    // Only the unchanged instance generated by this precise operation can be retracted.
    if (next) await tasks.delete(next.id)
    await tasks.put(restored)
    await seriesTable.put(restoredSeries)
    return restored
  })
}

type TrashAction = 'trash' | 'restore' | 'purge'
// Internal: called only while write() holds both stores and the caller has
// checked the task revision + expected trash state with current().
export async function changeRecurringTrash(action: TrashAction, row: StoredTask, expected?: RecurrenceSeries) {
  const series = await checkedSeries(expected), now = Date.now()
  if (!hasPlanKey(row, series)) throw new TaskConflictError()
  const isCurrent = series.activeTaskId === row.id
  if (isCurrent ? !activeMatches(row, series) : !inactive(row)) throw new TaskConflictError()
  const updatedSeries = changeSeries(series, {}, now)
  if (action === 'purge') {
    // Never rewind cursorDate. Deleting one history row can't cause reissue
    // of an already consumed date; purging a trashed current ends only its series.
    if (isCurrent) { updatedSeries.status = 'ended'; updatedSeries.activeTaskId = null }
    await tasks.delete(row.id)
    await seriesTable.put(updatedSeries)
    return { task: row, series: updatedSeries }
  }
  const updated = changed(row, { deletedAt: action === 'trash' ? now : null }, now)
  if (isCurrent) {
    if (action === 'trash') {
      if (series.status === 'ended') throw new TaskConflictError()
      updated.trashReceipt = { status: series.status, seriesRevision: updatedSeries.revision }
      updatedSeries.status = 'paused'
    } else {
      const receipt = row.trashReceipt
      if (!receipt || receipt.seriesRevision !== series.revision || series.status !== 'paused') {
        throw new TaskConflictError('不能恢复：此实例移入回收站后，系列已变化。未覆盖当前系列。')
      }
      updatedSeries.status = receipt.status
      delete updated.trashReceipt
    }
  }
  await tasks.put(updated)
  await seriesTable.put(updatedSeries)
  return { task: updated, series: updatedSeries }
}
function moveToTrashWithReceipt(task: Task, expected: RecurrenceSeries) {
  return write(async () => {
    const row = await current(task.id, task.revision, false)
    assertTaskSnapshot(row, task)
    return changeRecurringTrash('trash', row, expected)
  })
}

export const recurringOperations = { createRecurring, convertToRecurring, updateOccurrence, updateSeries,
  advance, pause, resume, end, undoAdvance, canReopen, moveToTrashWithReceipt }
