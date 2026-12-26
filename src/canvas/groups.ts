import { CanvasError, uniqueKey } from './model.ts'
import type { CanvasNode } from './nodes.ts'
import type { Orientation } from './nodeTransform.ts'
import type { CanvasEdge } from './edges.ts'

/** World coordinates stay on objects; group identity is independent of the mind-map forest. */
export interface LayerFlags { hidden?: boolean; locked?: boolean }
export interface LayerMember extends LayerFlags { displayName?: string; groupId?: string }
export interface CanvasGroup extends LayerFlags, Orientation {
  /** Offset of the transform pivot from the member centroid, invariant under translations. */
  pivotX?:number; pivotY?:number
  id: string; boardId: string; revision: string; name: string
}
export interface GroupChange { before: CanvasGroup | null; after: CanvasGroup | null }

const validId = (s: unknown): s is string => typeof s === 'string' && s.length > 0 && s.length <= 128
const validName = (s: unknown): s is string => typeof s === 'string' && !!s.trim() && [...s].length <= 120
const validFlags = (v:LayerFlags) => (v.hidden === undefined || typeof v.hidden === 'boolean') &&
  (v.locked === undefined || typeof v.locked === 'boolean')
export function validMember(v:LayerMember) {
  return validFlags(v) && (v.groupId === undefined || validId(v.groupId)) &&
    (v.displayName === undefined || validName(v.displayName))
}
export function checkedGroup(g:CanvasGroup, boardId:string) {
  if(!g || !validId(g.id) || g.boardId !== boardId || !validId(g.revision) || !validName(g.name) ||
     !validFlags(g) || g.rotation!==undefined&&(!Number.isFinite(g.rotation)||Math.abs(g.rotation)>180) ||
     g.flipX!==undefined&&typeof g.flipX!=='boolean' || g.flipY!==undefined&&typeof g.flipY!=='boolean' ||
     (g.pivotX===undefined)!==(g.pivotY===undefined) || [g.pivotX,g.pivotY].some(v=>v!==undefined&&(!Number.isFinite(v)||Math.abs(v)>2.1e7)) ||
     'groupId' in g || 'parentId' in g)
    throw new CanvasError('编组名称、版本或层级无效，未修改画布。')
  return g
}
export function createGroup(boardId:string,name='编组'):CanvasGroup {
  return checkedGroup({id:uniqueKey(),boardId,revision:uniqueKey(),name:name.trim()},boardId)
}
export function groupEqual(a:CanvasGroup,b:CanvasGroup) {
  return a.id===b.id && a.boardId===b.boardId && a.revision===b.revision && a.name===b.name &&
    a.hidden===b.hidden && a.locked===b.locked && a.rotation===b.rotation && a.flipX===b.flipX && a.flipY===b.flipY && a.pivotX===b.pivotX && a.pivotY===b.pivotY
}
export function checkedGroupChanges(boardId:string,changes:GroupChange[]) {
  const ids=new Set<string>()
  for(const {before,after} of changes) {
    if(before)checkedGroup(before,boardId)
    if(after)checkedGroup(after,boardId)
    const id=(before??after)?.id
    if(!id || ids.has(id) || before && after && before.id!==after.id)throw new CanvasError('编组变更不一致，未修改画布。')
    ids.add(id)
  }
  return changes
}

/** Missing memberships fail closed. The caller may dissolve formerly valid
 * groups after deleting a member, but cannot create a singleton or repair an
 * already-corrupt group silently on read. */
export function countMembers(nodes:Iterable<CanvasNode>,edges:Iterable<CanvasEdge>, groups:ReadonlyMap<string,CanvasGroup>) {
  const counts=new Map<string,number>()
  const count=(row:LayerMember)=>{
    if(!row.groupId)return
    if(!groups.has(row.groupId))throw new CanvasError('编组引用已失效或属于另一张画布，未修改画布。')
    counts.set(row.groupId,(counts.get(row.groupId)??0)+1)
  }
  for(const n of nodes) {
    if(n.kind==='mind' && n.parentId!==null && n.groupId)throw new CanvasError('导图只可按整棵树编组，不能拆分支。')
    count(n)
  }
  for(const e of edges)count(e)
  return counts
}
export function validateMembership(nodes:Iterable<CanvasNode>,edges:Iterable<CanvasEdge>, groups:ReadonlyMap<string,CanvasGroup>) {
  const counts=countMembers(nodes,edges,groups)
  for(const g of groups.values())if((counts.get(g.id)??0)<2)throw new CanvasError('编组至少需要两个顶层成员，未修改画布。')
}
