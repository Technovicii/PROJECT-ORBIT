import Dexie, { type Table } from 'dexie'
import {
  CanvasError, CanvasConflictError, checkedBoard, defaultView, normalizedTitle, uniqueKey, validView,
  type Board, type CanvasView,
} from './model'
export { CanvasConflictError }

const name = 'orbit.canvas'
const nativeVersion = 10 // Dexie v1
const futureError = () => new CanvasError('画布数据库版本已变化，本页已停止读写。请使用最新页面，不要清除站点数据。')
const blockedError = () => new CanvasError('画布数据库升级被旧页面阻塞。请关闭同站点的旧页面后重试，不要清除站点数据。')
let stale = false, blocked = false, reconnectOnRetry = false, generation = 0
const factory = Dexie.dependencies.indexedDB
// Dexie can recover a VersionError via an unversioned open. Never inspect,
// "repair", or write a newer schema with an old client. Scoped to this DB only.
const db = new Dexie(name, { autoOpen: false, indexedDB: factory && {
  open(n: string, version?: number) {
    if (n !== name || stale || version !== nativeVersion) { stale = true; throw futureError() }
    return factory.open(n, version)
  },
  ...(typeof factory.databases === 'function' ? { databases: () => factory.databases() } : {}),
} })
db.version(1).stores({ boards: 'id,updatedAt', views: 'boardId' })

export interface Interaction { updatedAt: number; writer: string }
interface ViewRow extends CanvasView, Interaction { boardId: string }
const boards: Table<Board, string> = db.table('boards')
const views: Table<ViewRow, string> = db.table('views')
const waiters = new Set<(e: Error) => void>()
db.on('blocked', () => { blocked = true; for (const reject of waiters) reject(blockedError()) })
db.on('ready', () => { blocked = false }, true)
db.on('close', () => { generation++; blocked = false })
db.on('versionchange', () => {
  stale = true
  db.close()
  for (const reject of waiters) reject(futureError())
})

function mapped(error: unknown, read: boolean): CanvasError {
  if (error instanceof CanvasError) return error
  let cause = error
  for (let i = 0; i < 5 && cause instanceof Error; i++) {
    switch (cause.name) {
      case 'QuotaExceededError': return new CanvasError('本地空间不足，画布未保存。请释放设备空间后重试，不要清除站点数据。')
      case 'MissingAPIError': case 'SecurityError': case 'NotAllowedError':
        return new CanvasError('浏览器不允许使用本地画布数据库，请检查站点存储权限后重试。')
      case 'VersionError': return futureError()
    }
    cause = 'inner' in cause ? cause.inner : cause.cause
  }
  return new CanvasError(read ? '无法读取本地画布，请重试，不要清除站点数据。' : '本地画布写入失败，请重试，不要清除站点数据。')
}
export function canvasErrorMessage(error: unknown): string {
  return error instanceof CanvasError ? error.message : '画布操作失败，请重试。'
}

async function ensureOpen() {
  if (stale) throw futureError()
  if (blocked) throw blockedError()
  // A failed initial schema read can leave the native connection open but
  // Dexie’s middleware uninitialized. Reopen on the next explicit operation.
  if (reconnectOnRetry) { reconnectOnRetry = false; db.close() }
  if (!db.isOpen()) {
    let listener: ((e: Error) => void) | undefined
    try {
      await Promise.race([
        new Promise<never>((_, reject) => { listener = reject; waiters.add(reject) }),
        db.open().finally(() => { blocked = false }),
      ])
    } finally { if (listener) waiters.delete(listener) }
  }
  if (stale || db.backendDB().version !== nativeVersion) throw futureError()
  return generation
}

// A blocked open rejects the caller immediately; eventual release of the
// underlying native request cannot resume the abandoned write.
async function transaction<T>(mode: 'r' | 'rw', tables: Table[], body: () => Promise<T>): Promise<T> {
  try {
    const token = await ensureOpen()
    return await db.transaction(mode, tables, async () => {
      if (stale || token !== generation || db.backendDB().version !== nativeVersion) throw futureError()
      return await body()
    })
  } catch (error) {
    if (mode === 'r' && !stale && !blocked && !(error instanceof CanvasError)) reconnectOnRetry = true
    throw mapped(error, mode === 'r')
  }
}

export async function listBoards(): Promise<Board[]> {
  return transaction('r', [boards], async () => {
    // An index-only scan would silently omit a malformed row without updatedAt.
    const all = (await boards.toArray()).map(checkedBoard)
    return all.sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id))
  })
}
export async function createBoard(title = '未命名画布'): Promise<Board> {
  const clean = normalizedTitle(title)
  return transaction('rw', [boards, views], async () => {
    const now = Date.now()
    const board = { id: uniqueKey(), title: clean, createdAt: now, updatedAt: now, revision: uniqueKey() }
    await boards.add(board)
    await views.add({ boardId: board.id, ...defaultView(), updatedAt: 0, writer: '' })
    return board
  })
}
export function renameBoard(id: string, expectedRevision: string, title: string): Promise<Board> {
  return transaction('rw', [boards], async () => {
    const clean = normalizedTitle(title), previous = checkedBoard(await boards.get(id))
    if (previous.revision !== expectedRevision) throw new CanvasConflictError()
    if (previous.title === clean) return previous
    const board = { ...previous, title: clean, updatedAt: Math.max(Date.now(), previous.updatedAt + 1), revision: uniqueKey() }
    await boards.put(board)
    return board
  })
}
function validStoredView(row: ViewRow | undefined, boardId: string): row is ViewRow {
  return !!row && row.boardId === boardId && validView(row) && Number.isFinite(row.updatedAt) &&
    row.updatedAt >= 0 && row.updatedAt <= 8.64e15 && typeof row.writer === 'string'
}
export function loadBoard(id: string) {
  return transaction('r', [boards, views], async () => {
    const board = checkedBoard(await boards.get(id)), row = await views.get(id)
    const valid = validStoredView(row, id)
    if (valid) observe(row.updatedAt)
    // Reading never repairs or overwrites a malformed record.
    const view = valid ? { cx: row.cx, cy: row.cy, scale: row.scale } : defaultView()
    return { board, view, viewReset: !valid }
  })
}

let lastTime = 0
let writer: string | undefined
function observe(time: number) { lastTime = Math.max(time, lastTime) }
export function interactionNow(): Interaction {
  // Common epoch between same-origin windows, monotonic within this page.
  // Assign on the interaction, never on debounce/retry/pagehide. A writer ID
  // arbitrates ties between pages when browser timer precision is reduced.
  const now = performance.timeOrigin + performance.now()
  lastTime = Math.max(now, lastTime + Math.max(0.001, lastTime * Number.EPSILON))
  return { updatedAt: lastTime, writer: writer ??= uniqueKey() }
}
export function persistView(boardId: string, view: CanvasView, stamp: Interaction): Promise<boolean> {
  return transaction('rw', [boards, views], async () => {
    checkedBoard(await boards.get(boardId))
    if (!validView(view) || !Number.isFinite(stamp.updatedAt) || stamp.updatedAt <= 0 ||
        !stamp.writer) throw new CanvasError('画布视角无效，未修改已保存的位置。')
    const previous = await views.get(boardId)
    if (validStoredView(previous, boardId)) {
      observe(previous.updatedAt)
      if (previous.updatedAt > stamp.updatedAt || (previous.updatedAt === stamp.updatedAt && previous.writer >= stamp.writer)) {
        return false // A genuinely newer view is durable; do not overwrite it.
      }
    }
    await views.put({ boardId, cx: view.cx, cy: view.cy, scale: view.scale, ...stamp })
    return true
  })
}
