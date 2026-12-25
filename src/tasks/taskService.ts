import Dexie, { liveQuery, type Table } from 'dexie'
import { normalizeTaskDraft, TaskInputError, type Task, type TaskDraft } from './taskModel'

class TaskStorageError extends Error {}
class TaskConflictError extends TaskStorageError {
  constructor() { super('任务已被修改、移动或删除。请重新加载最新记录后再操作；本次未写入。') }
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
const workspaceVersion = 1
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
// Only task rows are subscribed to. Derived state and nullable fields need no indexes.
const db = new Dexie(workspaceName, { indexedDB: pinnedFactory, autoOpen: false })
db.version(workspaceVersion).stores({ tasks: 'id' })
const tasks: Table<Task, string> = db.table('tasks')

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

function watch(next: (rows: Task[]) => void, error: (reason: unknown) => void): () => void {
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
        return await tasks.toArray()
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

async function write<T>(work: () => Promise<T>): Promise<T> {
  const generation = await ensureOpen()
  try {
    return await db.transaction('rw', tasks, () => {
      // Dexie may reopen automatically after InvalidStateError. A caller must
      // explicitly retry instead of committing later after a lost connection.
      requireConnection(generation)
      return work()
    })
  }
  catch (error) { throw storageError(error, 'write') }
}

async function create(input: TaskDraft): Promise<Task> {
  const fields = normalizeTaskDraft(input)
  return write(async () => {
    const now = Date.now()
    // getRandomValues also works on local HTTP origins without randomUUID.
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('')
    const row: Task = { ...fields, id, createdAt: now, updatedAt: now, projectId: null,
      completedAt: null, deletedAt: null, revision: 1 }
    await tasks.add(row)
    return row
  })
}

async function current(id: string, expectedRevision: number, trashed: boolean): Promise<Task> {
  const row = await tasks.get(id)
  if (!row || !Number.isSafeInteger(expectedRevision) || expectedRevision < 1
      || row.revision !== expectedRevision || (row.deletedAt !== null) !== trashed) {
    throw new TaskConflictError()
  }
  return row
}

type Change = Partial<Pick<Task, keyof TaskDraft | 'completedAt' | 'deletedAt'>>
type Patch = (row: Task, now: number) => Change | null

// Snapshot precondition, state check and write share one serialized IDB transaction
// across all tabs. An old edit/undo/confirmation can never resurrect or overwrite a row.
function revise(id: string, revision: number, trashed: boolean, patch: Patch): Promise<Task> {
  return write(async () => {
    const row = await current(id, revision, trashed)
    const now = Date.now()
    const fields = patch(row, now)
    if (!fields) return row // same target state: already applied, not a toggle
    if (!Number.isSafeInteger(row.revision + 1)) throw new TaskStorageError('任务版本超出可用范围，本次未保存。')
    const next = { ...row, ...fields, updatedAt: now, revision: row.revision + 1 }
    await tasks.put(next)
    return next
  })
}

async function update(id: string, revision: number, input: TaskDraft): Promise<Task> {
  const fields = normalizeTaskDraft(input)
  return revise(id, revision, false, () => fields)
}
function setCompleted(id: string, revision: number, completed: boolean) {
  return revise(id, revision, false, (row, now) =>
    (row.completedAt !== null) === completed ? null : { completedAt: completed ? now : null })
}
function moveToTrash(id: string, revision: number) {
  return revise(id, revision, false, (_, now) => ({ deletedAt: now }))
}
function restore(id: string, revision: number) {
  return revise(id, revision, true, () => ({ deletedAt: null }))
}
function purge(id: string, revision: number) {
  return write(async () => {
    await current(id, revision, true)
    await tasks.delete(id)
  })
}

export const taskService = { create, update, setCompleted, moveToTrash, restore, purge, watch }
