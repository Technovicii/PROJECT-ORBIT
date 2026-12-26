import { CanvasError } from './model.ts'
import { nodeEqual, type CanvasNode, type NodeChange } from './nodes.ts'
import { edgeEqual, edgeNodeIds, type CanvasEdge, type EdgeChange } from './edges.ts'
import { groupEqual, type CanvasGroup, type GroupChange } from './groups.ts'

const blocked = () => { throw new CanvasError('操作会影响锁定图层，未修改任何对象。请先解锁。') }

/** Lock checks run against the durable pre-command scene, not UI selection.
 * A single gesture cannot erase a lock and damage its protected contents.
 * Undoing a lock or unlocking it explicitly only changes that flag. */
export function checkLayerLocks(
  nodes:ReadonlyMap<string,CanvasNode>,edges:ReadonlyMap<string,CanvasEdge>,groups:ReadonlyMap<string,CanvasGroup>,
  nc:NodeChange[],ec:EdgeChange[],gc:GroupChange[],
) {
  const groupLocked = (id?:string)=>!!id && !!groups.get(id)?.locked
  const prospective=new Map(nodes)
  for(const {before,after} of nc){
    if(after)prospective.set(after.id,after)
    else if(before)prospective.delete(before.id)
  }
  // commitScene validates both forests for cycles before this pass.
  // Iterative/memoized to support long mind-map chains. Check both old and
  // proposed ancestry, so reparenting into a locked branch also fails.
  function inheritedCheck(rows:ReadonlyMap<string,CanvasNode>) {
    const cache=new Map<string,boolean>()
    return (start:CanvasNode)=>{
      const path:string[]=[]
      let n:CanvasNode|undefined=start, locked=false
      while(n?.kind==='mind' && n.parentId!==null){
        if(cache.has(n.id)){locked=cache.get(n.id)!;break}
        path.push(n.id)
        n=rows.get(n.parentId)
        if(n && nodes.has(n.id) && (n.locked || groupLocked(n.groupId) || nodes.get(n.id)?.locked || groupLocked(nodes.get(n.id)?.groupId))){locked=true;break}
      }
      for(const id of path)cache.set(id,locked)
      return locked
    }
  }
  const guardedBefore=inheritedCheck(nodes),guardedAfter=inheritedCheck(prospective)
  const moved = new Set<string>()
  for(const {before,after} of nc) {
    // Receipts replace revisions during transaction; comparisons here test
    // functional equality, not the newly assigned opaque token.
    const unlock = before && after && before.locked && !after.locked &&
      nodeEqual(noLock(before),noLock({...after,revision:before.revision}))
    if(before && (groupLocked(before.groupId) || guardedBefore(before) || before.locked && !unlock)) blocked()
    if(after && (groupLocked(after.groupId) || guardedAfter(after))) blocked()
    if(before && (!after || before.x!==after.x || before.y!==after.y || before.width!==after.width || before.height!==after.height ||
      (before.rotation??0)!==(after.rotation??0)||!!before.flipX!==!!after.flipX||!!before.flipY!==!!after.flipY))moved.add(before.id)
  }
  for(const {before,after} of ec) {
    const unlock=before && after && before.locked && !after.locked && edgeEqual(noLock(before),noLock({...after,revision:before.revision}))
    if(before && (groupLocked(before.groupId) || before.locked && !unlock) || after && groupLocked(after.groupId)) blocked()
  }
  for(const e of edges.values())if((e.locked || groupLocked(e.groupId)) && edgeNodeIds(e).some(id=>moved.has(id)))blocked()
  for(const {before,after} of gc) {
    if(before?.locked && !(after && !after.locked && groupEqual(noLock(before),noLock({...after,revision:before.revision}))))blocked()
  }
}

function noLock<T extends {locked?:boolean}>(r:T):T {const v={...r};delete v.locked;return v}
