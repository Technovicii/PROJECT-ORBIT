import Dexie, { type Table } from 'dexie'
import {
  CanvasError, CanvasConflictError, checkedBoard, defaultView, normalizedTitle, uniqueKey, validView,
  type Board, type CanvasView,
} from './model'
import { checkedAsset, checkedChanges, checkedNode, nodeEqual, orderNodes, type CanvasAsset, type CanvasNode, type NodeChange } from './nodes'
import { checkedEdge, checkedEdgeChanges, edgeEqual, edgeNodeIds, orderEdges, validateGraph, type CanvasEdge, type EdgeChange } from './edges'
export { CanvasConflictError }

const name = 'orbit.canvas'
const nativeVersion = 30 // Dexie v3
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
const v1 = { boards: 'id,updatedAt', views: 'boardId' }
db.version(1).stores(v1)
// No migration rewrite of V1 records (including their view timestamps).
const v2 = { ...v1, nodes: 'id,boardId,assetId', assets: 'id,boardId' }
db.version(2).stores(v2)
// Only a sparse derived adjacency index is added. No legacy row rewrite.
db.version(3).stores({ ...v2, edges: 'id,boardId,*nodeIds' })

export interface Interaction { updatedAt: number; writer: string }
interface ViewRow extends CanvasView, Interaction { boardId: string }
const boards: Table<Board, string> = db.table('boards')
const views: Table<ViewRow, string> = db.table('views')
const nodes: Table<CanvasNode, string> = db.table('nodes')
const assets: Table<CanvasAsset, string> = db.table('assets')
interface EdgeRow extends CanvasEdge { nodeIds: string[] }
const edges: Table<EdgeRow, string> = db.table('edges')
function edgeRow(edge:CanvasEdge):EdgeRow { return { ...edge, nodeIds:edgeNodeIds(edge) } }
function publicEdge(row:EdgeRow,boardId:string):CanvasEdge {
  const {nodeIds,...edge}=row
  checkedEdge(edge,boardId)
  const expected=edgeNodeIds(edge)
  if(!Array.isArray(nodeIds)||nodeIds.length!==expected.length||nodeIds.some((id,i)=>id!==expected[i]))
    throw new CanvasError('连线邻接记录异常，未修改原数据。请不要清除站点数据。')
  return edge
}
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


export interface CanvasScene { board: Board; nodes: CanvasNode[]; edges: CanvasEdge[] }
export function loadScene(boardId: string): Promise<CanvasScene> {
  return transaction('r', [boards, nodes, assets, edges], async () => {
    const board = checkedBoard(await boards.get(boardId))
    const rows = await nodes.where('boardId').equals(boardId).toArray()
    const known = new Set(await assets.where('boardId').equals(boardId).primaryKeys())
    const ordered=rows.map(row=>checkReference(row,boardId,known)).sort(orderNodes)
    const graph=(await edges.where('boardId').equals(boardId).toArray()).map(row=>publicEdge(row,boardId)).sort(orderEdges)
    validateGraph(new Map(ordered.map(n=>[n.id,n])),graph,boardId)
    return { board, nodes:ordered, edges:graph }
  })
}
function checkReference(node: CanvasNode, boardId: string, known: Set<string>): CanvasNode {
  const checked = checkedNode(node, boardId)
  if (checked.kind === 'image' && !known.has(checked.assetId))
    throw new CanvasError('图片资源已缺失或归属异常，请重新加载画布，不要清除数据。')
  return checked
}
export function loadAsset(id: string, boardId?: string): Promise<CanvasAsset> {
  return transaction('r', [assets], async () => {
    const asset = await assets.get(id)
    if (!asset) throw new CanvasError('找不到图片资源，请重新加载画布。')
    return checkedAsset(asset, boardId ?? asset.boardId)
  })
}
export interface SceneMutation {
  changes: NodeChange[]
  edgeChanges?: EdgeChange[]
  assets?: CanvasAsset[]
}
export interface SceneReceipt { board: Board; changes: NodeChange[]; edgeChanges: EdgeChange[] }

/** Apply only validated deltas against a board revision. Board token + individual
 * node tokens guard both concurrent content edits and stale undo receipts.
 * Unreferenced assets may be pruned only after a successful CAS, and only if
 * excluded from that live writer's prospective undo/redo history.
 */
export function commitScene(boardId: string, expectedRevision: string, mutation: SceneMutation, retain: string[] = []): Promise<SceneReceipt> {
  const changes = mutation.changes.length ? checkedChanges(boardId, mutation.changes) : []
  const edgeChanges = checkedEdgeChanges(boardId, mutation.edgeChanges ?? [])
  if (!changes.length && !edgeChanges.length) throw new CanvasError('没有可保存的对象或连线变更。')
  const inserts = mutation.assets ?? []
  return transaction('rw', [boards, nodes, assets, edges], async () => {
    const previous = checkedBoard(await boards.get(boardId))
    if (previous.revision !== expectedRevision) throw new CanvasConflictError()

    const known = new Set(await assets.where('boardId').equals(boardId).primaryKeys())
    const current = new Map((await nodes.where('boardId').equals(boardId).toArray()).map(row => [row.id, checkReference(row, boardId, known)]))
    const graph = new Map((await edges.where('boardId').equals(boardId).toArray()).map(row => [row.id, publicEdge(row, boardId)]))
    // Fail closed on corrupt prior records even when the proposed deletion
    // could hide the problem. Never repair data implicitly.
    const priorRoots=validateGraph(current,graph.values(),boardId)
    const applied: NodeChange[] = []
    for (const {before,after} of changes) {
      const id = (before ?? after)!.id
      const existing = current.get(id)
      if (before ? !existing || !nodeEqual(before,existing) : !!existing || !!(await nodes.get(id))) throw new CanvasConflictError()
      const next = after ? { ...after, revision: uniqueKey() } : null
      applied.push({ before, after:next })
      if(next)current.set(id,next)
      else current.delete(id)
    }
    const required = new Set(applied.flatMap(({after}) => after?.kind === 'image' ? [after.assetId] : []))
    for (const asset of inserts) {
      checkedAsset(asset, boardId)
      if (!required.has(asset.id) || known.has(asset.id)) throw new CanvasError('图片资源与本次变更不一致，未修改原数据。')
      await assets.add(asset)
      known.add(asset.id)
    }
    // Preflight explicit edge changes against old records; automatically add
    // untouched incident edge deletions when the command removes nodes.
    const removed = new Set(applied.flatMap(c=>!c.after&&c.before?[c.before.id]:[]))
    const touched = new Set<string>()
    const appliedEdges: EdgeChange[] = []
    for(const {before,after} of edgeChanges){
      const id=(before??after)!.id, existing=graph.get(id)
      if(before ? !existing||!edgeEqual(before,existing) : !!existing||!!(await edges.get(id)))throw new CanvasConflictError()
      const next=after?{...after,from:{...after.from},to:{...after.to},revision:uniqueKey()}:null
      touched.add(id)
      appliedEdges.push({before,after:next})
      if(next)graph.set(id,next)
      else graph.delete(id)
    }
    for(const [id,edge] of graph){
      if(!touched.has(id)&&edgeNodeIds(edge).some(n=>removed.has(n))){
        appliedEdges.push({before:edge,after:null})
        graph.delete(id)
      }
    }
    // The whole prospective graph must be valid (including parent changes and
    // edge targets). This precedes node/edge writes, all within one transaction.
    const nextRoots=validateGraph(current,graph.values(),boardId)
    for(const [id,root] of priorRoots)if(nextRoots.has(id)&&nextRoots.get(id)!==root)
      throw new CanvasError('不能将已有节点改挂到其他导图或隐式断开为新树，未修改原数据。')
    const keep=new Set(retain)
    for(const node of current.values()){
      const checked = checkReference(node,boardId,known)
      if(checked.kind==='image')keep.add(checked.assetId)
    }
    for(const {before,after} of applied){
      if(after){if(before)await nodes.put(after);else await nodes.add(after)}
      else if(before)await nodes.delete(before.id)
    }
    for(const {before,after} of appliedEdges){
      if(after){if(before)await edges.put(edgeRow(after));else await edges.add(edgeRow(after))}
      else if(before)await edges.delete(before.id)
    }
    for (const id of known) if (!keep.has(id)) await assets.delete(id)
    const board = { ...previous, updatedAt: Math.max(Date.now(), previous.updatedAt + 1), revision: uniqueKey() }
    await boards.put(board)
    return { board, changes: applied, edgeChanges:appliedEdges }
  })
}
