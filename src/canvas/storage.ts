import Dexie, { liveQuery, type Table } from 'dexie'
import {
  CanvasError, CanvasConflictError, CanvasUnavailableError, checkedBoard, defaultView, normalizedTitle, uniqueKey, validView,
  type Board, type CanvasView,
} from './model'
import { checkedAsset, checkedChanges, checkedNode, cloneCanvasNode, nodeEqual, orderNodes, type CanvasAsset, type CanvasNode, type NodeChange } from './nodes'
import { checkedEdge, checkedEdgeChanges, edgeEqual, edgeNodeIds, orderEdges, validateGraph, type CanvasEdge, type EdgeChange } from './edges'
import { checkedGroup, checkedGroupChanges, countMembers, groupEqual, validateMembership, type CanvasGroup, type GroupChange } from './groups'
import { remapScene, referencedImages, type SceneRows } from './sceneRemap'
import { checkLayerLocks } from './layerProtection'
export { CanvasConflictError, CanvasUnavailableError }

const name = 'orbit.canvas'
const nativeVersion = 70 // V6.1 geometry/style fence: pre-v7 editors must never rewrite extended rows.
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
const v3 = { ...v2, edges: 'id,boardId,*nodeIds' }
db.version(3).stores(v3)
// Only add sparse indexes and a disposable cache. Never rewrite a legacy board,
// view, node, edge or Blob. Active records may not have a deletedAt index entry.
const v4 = { ...v3, boards: 'id,updatedAt,deletedAt', nodes: 'id,boardId,assetId,parentId', thumbnails: 'boardId' }
db.version(4).stores(v4)
// Sparse group membership indexes preserve ungrouped legacy rows unchanged.
const v5 = { ...v4, nodes: v4.nodes+',groupId', edges: v4.edges+',groupId', groups: 'id,boardId' }
db.version(5).stores(v5)
// A format fence only: the seven tables, indexes, and legacy rows remain intact.
db.version(6).stores(v5)
db.version(7).stores(v5)
const groups: Table<CanvasGroup, string> = db.table('groups')
interface ThumbnailRow { boardId: string; contentRevision: string; blob: Blob }
const thumbnails: Table<ThumbnailRow, string> = db.table('thumbnails')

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
const watchers = new Set<(e: Error) => void>()
db.on('blocked', () => { blocked = true; for (const reject of waiters) reject(blockedError()) })
db.on('ready', () => { blocked = false }, true)
db.on('close', () => {
  generation++; blocked = false
  for (const fail of watchers) fail(stale ? futureError() : new CanvasError('画布连接已中断，请重试。'))
})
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

function activeBoard(row: Board | undefined): Board {
  const board = checkedBoard(row)
  if (board.deletedAt !== undefined) throw new CanvasUnavailableError('画布已移入回收站。请先恢复，再重新打开。')
  return board
}
function expectedBoard(row: Board | undefined, revision: string, deleted: boolean): Board {
  const board = checkedBoard(row)
  if (board.revision !== revision || (board.deletedAt !== undefined) !== deleted) throw new CanvasConflictError()
  return board
}
async function readBoards(includeDeleted: boolean): Promise<Board[]> {
  // An index-only scan would omit legacy active boards without a deletedAt key.
  const all = (await boards.toArray()).map(checkedBoard)
  return all.filter(b => includeDeleted || b.deletedAt === undefined).sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id))
}
export function listBoards(includeDeleted = false): Promise<Board[]> {
  return transaction('r', [boards], () => readBoards(includeDeleted))
}
// Open outside liveQuery: opening a database can await native Promises. Inside
// the observer read the Dexie table directly so the exact observed keys remain
// tracked even on a cold start; do not put an unrelated await before that read.
function watchBoards<T>(read: () => Promise<T>, next: (v:T) => void, error: (e: unknown) => void): () => void {
  let active = true
  let subscription: { unsubscribe(): void } | undefined
  const stop = () => { active = false; watchers.delete(fail); subscription?.unsubscribe() }
  const fail = (reason: unknown) => {
    if (!active) return
    stop()
    if (!stale && !blocked && !(reason instanceof CanvasError)) reconnectOnRetry = true
    error(mapped(reason,true))
  }
  void ensureOpen().then(token => {
    if (!active) return
    watchers.add(fail)
    subscription = liveQuery(async () => {
      if (stale || token !== generation || !db.isOpen() || db.backendDB().version !== nativeVersion) throw futureError()
      return await read()
    }).subscribe({ next: v => { if (active) next(v) }, error: fail })
  }).catch(fail)
  return stop
}
export function subscribeBoards(next: (rows: Board[]) => void, error: (e: unknown) => void): () => void {
  return watchBoards(() => readBoards(true), next, error)
}
export function subscribeBoard(id: string, next: (row: Board | undefined) => void, error: (e: unknown) => void): () => void {
  return watchBoards(async () => {
    const row = await boards.get(id)
    return row === undefined ? undefined : checkedBoard(row)
  }, next, error)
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
    const clean = normalizedTitle(title), previous = expectedBoard(await boards.get(id), expectedRevision, false)
    if (previous.title === clean) return previous
    const board = { ...previous, contentRevision: previous.contentRevision ?? previous.revision, title: clean, updatedAt: Math.max(Date.now(), previous.updatedAt + 1), revision: uniqueKey() }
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
    const board = activeBoard(await boards.get(id)), row = await views.get(id)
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
export function persistView(boardId: string, view: CanvasView, stamp: Interaction, expectedLifecycle?: string): Promise<boolean> {
  return transaction('rw', [boards, views], async () => {
    const board = activeBoard(await boards.get(boardId))
    if (board.lifecycle !== expectedLifecycle) throw new CanvasConflictError()
    if (!validView(view) || !Number.isFinite(stamp.updatedAt) || stamp.updatedAt <= 0 ||
        !stamp.writer) throw new CanvasError('画布视角无效，未修改已保存的位置。')
    const previous = await views.get(boardId)
    if (validStoredView(previous, boardId)) {
      observe(previous.updatedAt)
      if (previous.updatedAt > stamp.updatedAt || (previous.updatedAt === stamp.updatedAt && previous.writer >= stamp.writer)) {
        return false // A genuinely newer view is durable; do not overwrite it.
      }
    }
    await views.put({ boardId, cx: view.cx, cy: view.cy, scale: view.scale, updatedAt: stamp.updatedAt, writer: stamp.writer })
    return true
  })
}


export interface CanvasScene { board: Board; nodes: CanvasNode[]; edges: CanvasEdge[]; groups: CanvasGroup[] }
export function loadScene(boardId: string): Promise<CanvasScene> {
  return transaction('r', [boards, nodes, assets, edges, groups], async () => {
    const board = activeBoard(await boards.get(boardId))
    return readScene(board)
  })
}
// Called inside a transaction on nodes/assets/edges. Never opens another DB.
async function readScene(board: Board): Promise<CanvasScene> {
    const boardId = board.id
    const [rows,assetIds,edgeRows,rawGroups]=await Promise.all([
      nodes.where('boardId').equals(boardId).toArray(),assets.where('boardId').equals(boardId).primaryKeys(),
      edges.where('boardId').equals(boardId).toArray(),groups.where('boardId').equals(boardId).toArray(),
    ])
    const known=new Set(assetIds)
    const ordered=rows.map(row=>checkReference(row,boardId,known)).sort(orderNodes)
    const graph=edgeRows.map(row=>publicEdge(row,boardId)).sort(orderEdges)
    validateGraph(new Map(ordered.map(n=>[n.id,n])),graph,boardId)
    const groupRows=rawGroups.map(g=>checkedGroup(g,boardId))
    validateMembership(ordered,graph,new Map(groupRows.map(g=>[g.id,g])))
    return { board, nodes:ordered, edges:graph, groups:groupRows }
}
function checkReference(node: CanvasNode, boardId: string, known: Set<string>): CanvasNode {
  const checked = checkedNode(node, boardId)
  if (checked.kind === 'image' && !known.has(checked.assetId))
    throw new CanvasError('图片资源已缺失或归属异常，请重新加载画布，不要清除数据。')
  return checked
}
/** An editor passes its opening lifecycle even for a legacy (undefined)
 * generation. Omission is reserved for explicit, fresh non-session reads. */
export function loadAsset(id: string, boardId?: string, ...expectedLifecycle: [string?]): Promise<CanvasAsset> {
  return transaction('r', [boards, assets], async () => {
    const asset = await assets.get(id)
    if (!asset) throw new CanvasError('找不到图片资源，请重新加载画布。')
    const board = activeBoard(await boards.get(boardId ?? asset.boardId))
    if (expectedLifecycle.length && board.lifecycle !== expectedLifecycle[0]) throw new CanvasConflictError()
    return checkedAsset(asset, board.id)
  })
}
export interface SceneMutation {
  changes: NodeChange[]
  edgeChanges?: EdgeChange[]
  groupChanges?: GroupChange[]
  assets?: CanvasAsset[]
}
export interface SceneDelta { changes: NodeChange[]; edgeChanges: EdgeChange[]; groupChanges: GroupChange[] }
export interface SceneReceipt extends SceneDelta { board:Board }
type RetainedAssets = string[] | ((delta:SceneDelta)=>string[])

/** Apply only validated deltas against a board revision. Board token + individual
 * node tokens guard both concurrent content edits and stale undo receipts.
 * Unreferenced assets may be pruned only after a successful CAS, and only if
 * excluded from that live writer's prospective undo/redo history.
 */
export function commitScene(boardId: string, expectedRevision: string, mutation: SceneMutation, retain: RetainedAssets = []): Promise<SceneReceipt> {
  const changes = mutation.changes.length ? checkedChanges(boardId, mutation.changes).map(({before,after})=>({
    before:before && cloneCanvasNode(before), after:after && cloneCanvasNode(after),
  })) : []
  const edgeChanges = checkedEdgeChanges(boardId, mutation.edgeChanges ?? [])
  const groupChanges = checkedGroupChanges(boardId, mutation.groupChanges ?? [])
  if (!changes.length && !edgeChanges.length && !groupChanges.length) throw new CanvasError('没有可保存的对象或连线变更。')
  const inserts = mutation.assets ?? []
  return transaction('rw', [boards, nodes, assets, edges, groups], async () => {
    const previous = expectedBoard(await boards.get(boardId), expectedRevision, false)

    const [assetIds,nodeRows,edgeRows,groupRows]=await Promise.all([
      assets.where('boardId').equals(boardId).primaryKeys(),nodes.where('boardId').equals(boardId).toArray(),
      edges.where('boardId').equals(boardId).toArray(),groups.where('boardId').equals(boardId).toArray(),
    ])
    const known = new Set(assetIds)
    const current = new Map(nodeRows.map(row => [row.id, checkReference(row, boardId, known)]))
    const graph = new Map(edgeRows.map(row => [row.id, publicEdge(row, boardId)]))
    // Fail closed on corrupt prior records even when the proposed deletion
    // could hide the problem. Never repair data implicitly.
    const priorNodes=new Map(current), priorEdges=new Map(graph)
    const catalog=new Map(groupRows.map(g=>[g.id,checkedGroup(g,boardId)]))
    const priorGroups=new Map(catalog)
    validateMembership(current.values(), graph.values(), catalog)
    // add() below is insert-only and global to each primary-key space. Check
    // proposed IDs in one parallel preflight (keys only, never foreign blobs),
    // not a separate awaited storage round trip per new object.
    const fresh=<T extends {id:string}>(cs:{before:T|null;after:T|null}[])=>cs.flatMap(c=>!c.before && c.after?[c.after.id]:[])
    const collisions=await Promise.all(([ [nodes,fresh(changes)],[edges,fresh(edgeChanges)],[groups,fresh(groupChanges)] ] as const)
      .map(([table,ids])=>ids.length?table.where(':id').anyOf(ids).primaryKeys():[]))
    if(collisions.some(ids=>ids.length))throw new CanvasConflictError()
    const appliedGroups:GroupChange[]=[]
    for(const {before,after} of groupChanges){
      const id=(before??after)!.id, existing=catalog.get(id)
      if(before ? !existing || !groupEqual(before,existing) : !!existing)throw new CanvasConflictError()
      const next=after?{...after,revision:uniqueKey()}:null
      appliedGroups.push({before,after:next})
      if(next)catalog.set(id,next);else catalog.delete(id)
    }
    const priorRoots=validateGraph(current,graph.values(),boardId)
    const applied: NodeChange[] = []
    for (const {before,after} of changes) {
      const id = (before ?? after)!.id
      const existing = current.get(id)
      if (before ? !existing || !nodeEqual(before,existing) : !!existing) throw new CanvasConflictError()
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
      if(before ? !existing||!edgeEqual(before,existing) : !!existing)throw new CanvasConflictError()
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
    // Only a previously valid group can dissolve implicitly; creation or an
    // explicit edit of an invalid singleton is an error, not a silent repair.
    const memberCounts=countMembers(current.values(), graph.values(), catalog)
    const dissolve=new Set([...catalog.keys()].filter(id=>(memberCounts.get(id)??0)<2))
    for(const id of dissolve) {
      if(!priorGroups.has(id) || groupChanges.some(c=>(c.before??c.after)!.id===id))
        throw new CanvasError('编组至少需要两个可编排的成员。')
      appliedGroups.push({before:priorGroups.get(id)!,after:null})
      catalog.delete(id)
    }
    if(dissolve.size) {
      const release = <T extends CanvasNode|CanvasEdge>(values:Map<string,T>, beforeTable:Map<string,T>, delta:{before:T|null;after:T|null}[])=>{
        const byId=new Map(delta.map(d=>[(d.before??d.after)!.id,d]))
        for(const row of values.values()) {
          if(!row.groupId || !dissolve.has(row.groupId))continue
          const after={...row,revision:uniqueKey()};delete after.groupId
          const existing=byId.get(row.id)
          if(existing)existing.after=after;else delta.push({before:beforeTable.get(row.id)!,after})
          values.set(row.id,after)
        }
      }
      release(current,priorNodes,applied);release(graph,priorEdges,appliedEdges)
    }
    checkLayerLocks(priorNodes,priorEdges,priorGroups,applied,appliedEdges,appliedGroups)
    const removedGroups=appliedGroups.flatMap(c=>c.before&&!c.after?[c.before.id]:[])
    await assertOwnedGroupReferences(boardId,removedGroups)
    // Account for actual generated deltas (including auto-dissolved groups)
    // before any durable change. A history budget failure rolls back all stores.
    const delta={changes:applied,edgeChanges:appliedEdges,groupChanges:appliedGroups}
    const keep=new Set(typeof retain==='function'?retain(delta):retain)
    for(const node of current.values()){
      const checked = checkReference(node,boardId,known)
      if(checked.kind==='image')keep.add(checked.assetId)
    }
    // Queue independent row deltas without N awaited round trips per drag.
    // Insert-only add, update put and explicit delete preserve CAS/fault
    // semantics; one failed request rejects and rolls back this entire board.
    await Promise.all(applied.map(({before,after})=>after
      ? before?nodes.put(after):nodes.add(after) : nodes.delete(before!.id)))
    await Promise.all(appliedEdges.map(({before,after})=>after
      ? before?edges.put(edgeRow(after)):edges.add(edgeRow(after)) : edges.delete(before!.id)))
    await Promise.all(appliedGroups.map(({before,after})=>after
      ? before?groups.put(after):groups.add(after) : groups.delete(before!.id)))
    const obsolete = [...known].filter(id => !keep.has(id))
    if (obsolete.length) {
      await assertOwnedAssetReferences(boardId, obsolete)
      await assets.bulkDelete(obsolete)
    }
    const revision = uniqueKey()
    const board = { ...previous, updatedAt: Math.max(Date.now(), previous.updatedAt + 1), revision, contentRevision: revision }
    await boards.put(board)
    return { board,...delta }
  })
}


export function trashBoard(id: string, expectedRevision: string): Promise<Board> {
  return transaction('rw', [boards], async () => {
    const previous = expectedBoard(await boards.get(id), expectedRevision, false)
    const revision = uniqueKey()
    const board = { ...previous, deletedAt: Date.now(), lifecycle: revision, revision, contentRevision: previous.contentRevision ?? previous.revision }
    await boards.put(board)
    return board
  })
}

export function restoreBoard(id: string, expectedRevision: string): Promise<Board> {
  return transaction('rw', [boards], async () => {
    const previous = expectedBoard(await boards.get(id), expectedRevision, true)
    const revision = uniqueKey()
    const board = { ...previous, lifecycle: revision, revision, contentRevision: previous.contentRevision ?? previous.revision }
    delete board.deletedAt
    await boards.put(board)
    return board
  })
}

export function boardDeleteInfo(id: string, expectedRevision: string) {
  return transaction('r', [boards, nodes], async () => {
    expectedBoard(await boards.get(id), expectedRevision, true)
    const owned = nodes.where('boardId').equals(id)
    return { nodeCount: await owned.count(), imageCount: await owned.filter(n => n.kind === 'image').count() }
  })
}

async function assertOwnedAssetReferences(boardId: string, owned: string[]) {
  if (owned.length && await nodes.where('assetId').anyOf(owned).filter(n => n.boardId !== boardId).first()) {
    throw new CanvasError('其他画布仍引用本画布的图片。为保护资料，本次操作已取消，未删除任何数据。')
  }
}

async function assertOwnedGroupReferences(boardId:string,ids:string[]) {
  if(ids.length && (await nodes.where('groupId').anyOf(ids).filter(n=>n.boardId!==boardId).first() ||
      await edges.where('groupId').anyOf(ids).filter(e=>e.boardId!==boardId).first()))
    throw new CanvasError('其他画布仍引用这个编组，未修改任何数据。')
}

export function purgeBoard(id: string, expectedRevision: string): Promise<void> {
  return transaction('rw', [boards, views, nodes, assets, edges, thumbnails, groups], async () => {
    const board = expectedBoard(await boards.get(id), expectedRevision, true)
    // Validate references in both directions before removing anything. Never
    // follow a reference into a different board to clean it up.
    const scene = await readScene(board)
    await assertOwnedAssetReferences(id, await assets.where('boardId').equals(id).primaryKeys())
    const ids = scene.nodes.map(n => n.id)
    const ownedIds = new Set(ids)
    // The sparse adjacency index is derived metadata. An invalid out-of-board
    // edge could omit the index entry while still binding an owned node as an
    // endpoint. A deliberate purge therefore also checks actual endpoint data.
    // This scans edge metadata only; never inspect another board's image blobs.
    if (ids.length && (await nodes.where('parentId').anyOf(ids).filter(n => n.boardId !== id).first()
      || await edges.where('nodeIds').anyOf(ids).filter(e => e.boardId !== id).first()
      || await edges.filter(e => e?.boardId !== id && (
        (e?.from?.kind === 'node' && ownedIds.has(e.from.nodeId)) ||
        (e?.to?.kind === 'node' && ownedIds.has(e.to.nodeId))
      )).first())) {
      throw new CanvasError('其他画布引用了这张画布的节点，已停止删除，未修改任何画布。')
    }
    await assertOwnedGroupReferences(id,scene.groups.map(g=>g.id))
    await groups.where('boardId').equals(id).delete()
    await edges.where('boardId').equals(id).delete()
    await nodes.where('boardId').equals(id).delete()
    await assets.where('boardId').equals(id).delete()
    await views.delete(id)
    await thumbnails.delete(id)
    await boards.delete(id)
  })
}

export interface ArchiveSnapshot extends SceneRows { title:string; view:CanvasView; assets:CanvasAsset[] }
/** One read transaction captures the view, graph and only reachable original
 * Blob handles. Undo-only and other boards' assets never enter the archive. */
export function loadArchiveSnapshot(expected:Board,budget:{objects:number;assets:number;sceneBytes:number;points:number},signal?:AbortSignal):Promise<ArchiveSnapshot>{
  return transaction('r',[boards,views,nodes,edges,assets,groups],async()=>{
    const board=activeBoard(await previewBoard(expected)),id=board.id
    const byBoard=<T>(table:Table<T,string>)=>table.where('boardId').equals(id)
    const counts=await Promise.all([byBoard(nodes).count(),byBoard(edges).count(),byBoard(groups).count()])
    if(counts.reduce((a,b)=>a+b,0)>budget.objects)throw new CanvasError('画布对象数量超过工程文件限额。')
    const v=await views.get(id)
    if(!validStoredView(v,id))throw new CanvasError('原画布视角异常，请重新保存视角后导出。')
    const rows:SceneRows={nodes:[],edges:[],groups:[]}
    let text=0,points=0
    // Cursor reads, not a whole-table toArray(): an oversized board with many
    // individually valid large strokes/texts stops before retaining them all.
    // Dexie's each callback is wrapped by its cursor; throwing there can
    // finish the iteration as a partial successful read in some browsers.
    // Stop deliberately with until(), retain the error, and rethrow outside
    // the cursor. No incomplete archive may be returned as a success.
    async function visit<T>(table:Table<T,string>,accept:(row:T)=>void){
      let failure:{error:unknown}|undefined
      await byBoard(table).until(row=>{
        try{accept(row);return false}catch(error){failure={error};return true}
      }).each(()=>{})
      if(failure)throw failure.error
    }
    await visit(nodes,n=>{
      signal?.throwIfAborted()
      checkedNode(n,id)
      if(n.kind==='stroke'){
        for(const part of n.paths)points+=part.length
        for(const part of n.basePaths??[])points+=part.length
      }
      if(n.kind==='geometry')points+=n.points.length
      text+=('text' in n?n.text.length:n.kind==='image'?n.alt.length:0)+(n.displayName?.length??0)
      if(points>budget.points||text>budget.sceneBytes)throw new CanvasError('工程几何及笔迹点数或场景文本超过限额。')
      rows.nodes.push(n)
    })
    await visit(edges,e=>{
      signal?.throwIfAborted();const edge=publicEdge(e,id);text+=edge.label.length+(edge.displayName?.length??0)
      if(text>budget.sceneBytes)throw new CanvasError('工程场景文本超过大小限额。')
      rows.edges.push(edge)
    })
    await visit(groups,g=>{signal?.throwIfAborted();rows.groups.push(checkedGroup(g,id))})
    if(rows.nodes.length!==counts[0]||rows.edges.length!==counts[1]||rows.groups.length!==counts[2])
      throw new CanvasError('工程场景未完整读取，未生成不完整的副本。')
    rows.nodes.sort(orderNodes);rows.edges.sort(orderEdges)
    validateGraph(new Map(rows.nodes.map(n=>[n.id,n])),rows.edges,id)
    validateMembership(rows.nodes,rows.edges,new Map(rows.groups.map(g=>[g.id,g])))
    const ids=referencedImages(rows)
    if(ids.length>budget.assets)throw new CanvasError('图片数量超过工程文件限额。')
    const images=(await assets.bulkGet(ids)).map(a=>checkedAsset(a!,id))
    return {title:board.title,view:{cx:v.cx,cy:v.cy,scale:v.scale},...rows,assets:images}
  })
}
export function verifyArchiveSnapshot(expected:Board):Promise<void>{
  return transaction('r',[boards],async()=>{activeBoard(await previewBoard(expected))})
}
async function writeIndependentBoard(snapshot:ArchiveSnapshot,signal?:AbortSignal){
  const now=Date.now(),board:Board={id:uniqueKey(),title:normalizedTitle(snapshot.title),createdAt:now,updatedAt:now,revision:uniqueKey(),lifecycle:uniqueKey(),contentRevision:uniqueKey()}
  const out=remapScene(snapshot,board.id),tx=Dexie.currentTransaction!
  const abort=()=>tx.abort()
  signal?.throwIfAborted();signal?.addEventListener('abort',abort,{once:true})
  if(signal){const clean=()=>signal.removeEventListener('abort',abort);tx.on('complete',clean);tx.on('abort',clean);tx.on('error',clean)}
  const images=snapshot.assets.map(a=>{
    const id=out.assetIds.get(a.id)
    if(!id)throw new CanvasError('工程文件包含未引用图片。')
    return {...a,id,boardId:board.id}
  })
  await boards.add(board)
  await assets.bulkAdd(images);await groups.bulkAdd(out.groups);await nodes.bulkAdd(out.nodes);await edges.bulkAdd(out.edges.map(edgeRow))
  await views.add({...snapshot.view,boardId:board.id,updatedAt:0,writer:''})
  signal?.throwIfAborted()
  return board
}
/** Caller provides the wholly validated, private snapshot from inspect. No
 * staged rows, writes to existing boards, or thumbnail caches to clean up. */
export function publishArchiveSnapshot(snapshot:ArchiveSnapshot,signal?:AbortSignal){
  return transaction('rw',[boards,views,nodes,edges,assets,groups],()=>writeIndependentBoard(snapshot,signal))
}
export function copyBoard(id:string,expectedRevision:string):Promise<Board>{
  return transaction('rw',[boards,views,nodes,edges,assets,groups],async()=>{
    const source=expectedBoard(await boards.get(id),expectedRevision,false)
    const rows=await readScene(source),view=await views.get(id)
    if(!validStoredView(view,id))throw new CanvasError('原画布视角异常，未创建副本。请先重新保存视角。')
    const suffix=' · 副本', title=[...source.title].slice(0,120-[...suffix].length).join('')+suffix
    const images=(await assets.bulkGet(referencedImages(rows))).map(a=>checkedAsset(a!,id))
    return writeIndependentBoard({...rows,title,view:{cx:view.cx,cy:view.cy,scale:view.scale},assets:images})
  })
}

// Preview-only APIs can read a matching trash snapshot. They never create
// boards, repair content, open the editor or commit a stale render.
const contentToken = (b: Board) => b.contentRevision ?? b.revision
function matchesSnapshot(row: Board | undefined, expected: Board): row is Board {
  return !!row && checkedBoard(row).revision === expected.revision &&
    row.lifecycle === expected.lifecycle && row.deletedAt === expected.deletedAt && contentToken(row) === contentToken(expected)
}
async function previewBoard(expected: Board) {
  const row = await boards.get(expected.id)
  if (!matchesSnapshot(row, expected)) throw new CanvasConflictError()
  return row
}
function validThumbnail(blob: unknown): blob is Blob {
  return blob instanceof Blob && ['image/png','image/jpeg','image/webp'].includes(blob.type) &&
    blob.size > 0 && blob.size <= 256 * 1024
}
export function readThumbnail(expected: Board): Promise<Blob | undefined> {
  return transaction('r', [boards, thumbnails], async () => {
    const board = await previewBoard(expected)
    const record = await thumbnails.get(board.id)
    return record && record.contentRevision === contentToken(board) && validThumbnail(record.blob) ? record.blob : undefined
  })
}
export function loadThumbnailScene(expected: Board): Promise<CanvasScene> {
  return transaction('r', [boards, nodes, edges, assets, groups], async () => readScene(await previewBoard(expected)))
}
export function loadThumbnailAssetPreview(expected: Board, id: string): Promise<Blob> {
  return transaction('r', [boards, assets], async () => {
    const board = await previewBoard(expected)
    const asset = await assets.get(id)
    if (!asset) throw new CanvasError('画布预览图片缺失。')
    // IndexedDB materializes Blob handles, not decoded pixel arrays. Return only
    // the stored preview; never use the original as a thumbnail fallback.
    return checkedAsset(asset, board.id).preview
  })
}
export function writeThumbnail(expected: Board, blob: Blob): Promise<boolean> {
  return transaction('rw', [boards, thumbnails], async () => {
    const board = await boards.get(expected.id)
    if (!matchesSnapshot(board,expected) || !validThumbnail(blob)) return false
    await thumbnails.put({ boardId: board.id, contentRevision: contentToken(board), blob })
    return true
  })
}
