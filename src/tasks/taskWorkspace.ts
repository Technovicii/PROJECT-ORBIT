import Dexie, { liveQuery, type Table } from 'dexie'
import { TaskInputError, type Task, type TaskDraft } from './taskModel'
import type { RecurrenceSeries } from './recurrenceModel'

import { instantiateSubtasks, normalizeSubtasks, normalizeSubtaskTemplates, maxSubtasks } from './subtaskModel'

import { sameReminder, type StoredReminderEvent } from './reminderModel'

export class TaskStorageError extends Error {}
export class TaskConflictError extends TaskStorageError {
  constructor(message = '任务已被修改、移动或删除。请重新加载最新记录后再操作；本次未写入。') { super(message) }
}
export function isTaskConflict(error: unknown): boolean {
  return error instanceof TaskConflictError
}
export function taskErrorMessage(error: unknown): string {
  if (error instanceof TaskStorageError || error instanceof TaskInputError) return error.message
  return '任务操作失败，请重试。'
}

function storageError(error: unknown, phase: 'open' | 'read' | 'write'): Error {
  if (error instanceof TaskStorageError || error instanceof TaskInputError) return error
  // Some browsers wrap IndexedDB's useful error in a Dexie error. Never display the
  // browser's raw message: errors can contain local keys, paths or submitted text.
  let reason: unknown = error
  for (let depth = 0; depth < 4 && reason instanceof Error; depth++) {
    switch (reason.name) {
      case 'QuotaExceededError':
        return new TaskStorageError('本地存储空间不足，请释放设备空间后重试，不要清除站点数据。')
      case 'SecurityError': case 'NotAllowedError': case 'MissingAPIError':
        return new TaskStorageError('浏览器未允许使用本地任务存储。请检查站点存储权限后重试。')
      case 'VersionError': case 'DatabaseClosedError':
        return new TaskStorageError('任务数据库连接已关闭或版本不一致。请刷新页面后重试，不要清除站点数据。')
    }
    reason = 'inner' in reason ? reason.inner : reason.cause
  }
  const message = {
    open: '未能打开本地任务数据库，请检查浏览器存储权限后重试，不要清除站点数据。',
    read: '无法读取本地任务，请重试，不要清除站点数据。',
    write: '本地任务写入失败，未保存本次操作。请重试。',
  } as const
  return new TaskStorageError(message[phase])
}

const workspaceName = 'orbit.workspace'
const workspaceVersion = 4
const nativeVersion = workspaceVersion * 10
let needsReload = false
let openingBlocked = false
let reconnectAfterRead = false
let connectionGeneration = 0
const reloadError = () => new TaskStorageError('任务数据库版本已变化，本页已停止读写。请刷新页面后继续。')
const blockedError = () => new TaskStorageError('任务数据库正等待其他标签页释放连接。请关闭同站点的旧页面后重试，不要清除站点数据。')
const reconnectError = () => new TaskStorageError('与本地任务数据库的连接中断，请重试。')

// Dexie can fall back to an unversioned open on VersionError and even repair the
// perceived schema before ready. Restrict the native open for THIS database,
// without replacing global IndexedDB or affecting Library's upgrade path.
const factory = Dexie.dependencies.indexedDB
const pinnedFactory = factory && {
  open(name: string, version?: number) {
    if (name === workspaceName && (needsReload || version !== nativeVersion)) {
      needsReload = true
      throw reloadError()
    }
    return version === undefined ? factory.open(name) : factory.open(name, version)
  },
  ...(typeof factory.databases === 'function' ? { databases: () => factory.databases() } : {}),
}
// v1 was Dexie 1 / native 10. Add the series store and a sparse unique key in
// place: legacy tasks have no occurrenceKey and need no rewrite or defaults.
const db = new Dexie(workspaceName, { indexedDB: pinnedFactory, autoOpen: false })
db.version(1).stores({ tasks: 'id' })
const seriesStores = { tasks: 'id,&occurrenceKey,seriesId', recurringSeries: 'id' }
db.version(2).stores(seriesStores)
// v3 embeds bounded checklists in these existing stores. Deliberately no upgrade()
// data rewrite: the version gate alone prevents older writers dropping new fields.
db.version(3).stores(seriesStores)
// Sparse rules: existing rows are neither rewritten nor opted in.
db.version(workspaceVersion).stores({ ...seriesStores, tasks: seriesStores.tasks + ',reminderVersion', reminderEvents: 'taskId' })

// Only an explicit trash operation records the prior series state. Restoring
// requires the exact resulting version, not merely a still-paused series.
export type StoredTask = Task & {
  trashReceipt?: { seriesRevision: number; status: 'active' | 'paused' }
  completionUndo?: { revision: number; previouslyPending: string[] }
}
export const tasks: Table<StoredTask, string> = db.table('tasks')
export const seriesTable: Table<RecurrenceSeries, string> = db.table('recurringSeries')
export const reminderEvents: Table<StoredReminderEvent, string> = db.table('reminderEvents')
export type WorkspaceSnapshot = { tasks: Task[]; series: RecurrenceSeries[] }

export function assertStoredSeriesSubtasks(series: RecurrenceSeries) {
  if (series.template.subtasks !== undefined) normalizeSubtaskTemplates(series.template.subtasks)
  if (series.undo?.previousSubtasks !== undefined) normalizeSubtasks(series.undo.previousSubtasks)
}

function assertStoredTaskSubtasks(row: StoredTask) {
  if (row.subtasks !== undefined) normalizeSubtasks(row.subtasks)
  const receipt = row.completionUndo
  if (receipt === undefined) return
  if (!receipt || receipt.revision !== row.revision || row.completedAt === null || row.seriesId !== undefined ||
      !Array.isArray(receipt.previouslyPending) || receipt.previouslyPending.length > maxSubtasks) {
    throw new TaskStorageError('任务撤销记录异常，未修改原数据。')
  }
  const marked = new Set(row.subtasks?.filter(s => s.completedAt === row.completedAt).map(s => s.id))
  for (const id of receipt.previouslyPending) {
    if (!marked.delete(id)) throw new TaskStorageError('任务撤销记录与子任务不符，未修改原数据。')
  }
}

type ErrorListener = (reason: Error) => void
const watchers = new Set<ErrorListener>()
const openWaiters = new Set<ErrorListener>()
function interrupt(error: Error) {
  for (const listener of openWaiters) listener(error)
  for (const listener of watchers) listener(error)
}

db.on('versionchange', () => {
  needsReload = true
  db.close()
  interrupt(reloadError())
})
db.on('blocked', () => {
  openingBlocked = true
  interrupt(blockedError())
})
db.on('close', () => {
  connectionGeneration++
  openingBlocked = false
  // A failed open can also close the connection. Let its original error reach the caller.
  if (!needsReload) for (const listener of watchers) listener(reconnectError())
})
db.on('ready', () => { openingBlocked = false }, true)

function requireConnection(generation?: number) {
  if (needsReload) throw reloadError()
  if (!db.isOpen() || (generation !== undefined && generation !== connectionGeneration)) throw reconnectError()
  // Defense in depth in case the native engine accepts an unexpected version.
  if (db.backendDB().version !== nativeVersion) {
    needsReload = true
    db.close()
    const error = reloadError()
    interrupt(error)
    throw error
  }
}

// Open explicitly: liveQuery suppresses routine session aborts and closed-DB errors.
// A failed/blocked open must not leave the screen loading or queue an unexpected later write.
async function ensureOpen() {
  if (needsReload) throw reloadError()
  if (openingBlocked) throw blockedError()
  // A failing initial Dexie schema read can leave its native connection open
  // but its middleware not initialized. Recover via a fresh connection on retry.
  if (reconnectAfterRead) {
    reconnectAfterRead = false
    db.close()
  }
  let onInterrupted: ErrorListener | undefined
  try {
    await Promise.race([
      new Promise<never>((_, reject) => {
        onInterrupted = reject
        openWaiters.add(reject)
      }),
      db.open().finally(() => { openingBlocked = false }),
    ])
    requireConnection()
    return connectionGeneration
  } catch (error) {
    throw storageError(error, 'open')
  } finally {
    if (onInterrupted) openWaiters.delete(onInterrupted)
  }
}

export function watchData<T>(read: () => Promise<T>, next: (rows: T) => void, error: (reason: unknown) => void): () => void {
  let active = true
  let subscription: { unsubscribe(): void } | undefined
  const stop = () => {
    active = false
    watchers.delete(failed)
    subscription?.unsubscribe()
  }
  const failed = (reason: Error) => {
    if (!active) return
    stop()
    error(reason)
  }
  void ensureOpen().then(generation => {
    if (!active) return
    requireConnection(generation)
    watchers.add(failed)
    subscription = liveQuery(async () => {
      try {
        requireConnection(generation)
        return await read()
      }
      catch (reason) { throw storageError(reason, 'read') }
    }).subscribe({
      next: rows => { if (active) next(rows) },
      error: reason => {
        reconnectAfterRead = true
        failed(reason)
      },
    })
  }).catch(failed)
  return stop
}

export function watchWorkspace(next: (rows: WorkspaceSnapshot) => void, error: (reason: unknown) => void): () => void {
  return watchData(() => db.transaction('r', tasks, seriesTable, async () => {
    const [items, series] = await Promise.all([tasks.toArray(), seriesTable.toArray()])
    for (const row of items) assertStoredTaskSubtasks(row)
    for (const value of series) assertStoredSeriesSubtasks(value)
    return { tasks: items, series }
  }), next, error)
}

export function readReminderTables<T>(work: () => Promise<T>) {
  return db.transaction('r', tasks, seriesTable, reminderEvents, async () => await work())
}
export function writeReminderTables<T>(work: () => Promise<T>) { return write(work, true) }

export async function write<T>(work: () => Promise<T>, reminders = false): Promise<T> {
  const generation = await ensureOpen()
  try {
    // Dexie detects a native async scope to keep its transaction context across
    // nested awaits. A plain callback returning work() can commit before the
    // caller observes the result, reporting failure after a successful write.
    return await db.transaction('rw', reminders ? [tasks, seriesTable, reminderEvents] : [tasks, seriesTable], async () => {
      // Dexie may reopen automatically after InvalidStateError. A caller must
      // explicitly retry instead of committing later after a lost connection.
      requireConnection(generation)
      return await work()
    })
  }
  catch (error) { throw storageError(error, 'write') }
}

export async function current(id: string, expectedRevision: number, trashed: boolean): Promise<StoredTask> {
  const row = await tasks.get(id)
  if (!row || !Number.isSafeInteger(expectedRevision) || expectedRevision < 1
      || row.revision !== expectedRevision || (row.deletedAt !== null) !== trashed) {
    throw new TaskConflictError()
  }
  assertStoredTaskSubtasks(row)
  return row
}

export function bump(revision: number): number {
  if (!Number.isSafeInteger(revision) || revision < 1 || !Number.isSafeInteger(revision + 1)) {
    throw new TaskStorageError('版本超出可用范围，本次未保存。')
  }
  return revision + 1
}

export function newId(): string {
  // Also supported on non-secure local HTTP origins.
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('')
}

export function newTask(fields: TaskDraft, now: number, projectId: string | null = null): StoredTask {
  const { subtasks, ...ordinary } = fields
  return { ...ordinary, ...(fields.reminder ? { reminderVersion: 1 } : {}), ...(subtasks === undefined ? {} : { subtasks: instantiateSubtasks(subtasks) }),
    id: newId(), projectId, createdAt: now, updatedAt: now, completedAt: null, deletedAt: null, revision: 1 }
}

export function changed<T extends StoredTask | RecurrenceSeries>(row: T, fields: Partial<NoInfer<T>>, now: number): T {
  const next = { ...row, ...fields, updatedAt: now, revision: bump(row.revision) }
  if ('completedAt' in row && 'completedAt' in next) {
    // Old field-only callers can change the date without knowing about reminders.
    if (!next.dueDate || (next.reminder && (next.dueTime === null) !== (next.reminder.kind === 'allDay'))) {
      if (next.reminder) next.reminder = null
    }
    if ((row.reminder || next.reminder) && (!sameReminder(row.reminder, next.reminder) ||
        row.dueDate !== next.dueDate || row.dueTime !== next.dueTime)) {
      next.reminderVersion = bump(row.reminderVersion ?? 1)
    }
  }
  return next
}
