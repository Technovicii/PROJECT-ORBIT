import type { CanvasNode } from './nodes.ts'
import type { CanvasEdge } from './edges.ts'
import type { CanvasGroup } from './groups.ts'
import type { Point } from './viewport.ts'
import { bounds, type WorldBounds } from './nodeGeometry.ts'
import {customMindAppearance} from './outline.ts'
import { edgeGeometry } from './edgeGeometry.ts'
import { validateMindForest, edgeNodeIds } from './edges.ts'
import { boxesIntersect, growBounds, nodeHitsBox, pathHitsBox, unionBounds } from './selectionHit.ts'

export { snapSelection, type SnapGuide, type SnapMemory } from './selectionSnap.ts'
export type SelectionKey = `node:${string}`|`edge:${string}`|`group:${string}`
export type SelectionUnit = {key:SelectionKey;bounds:WorldBounds;nodeIds:string[];edgeIds:string[];locked:boolean}
type Footprint={key:SelectionKey; bounds:WorldBounds; node?:CanvasNode; path?:Point[]; radius:number}
type Bucket={bounds:WorldBounds;items?:Footprint[];a?:Bucket;b?:Bucket}
const compare=(a:string,b:string)=>a<b?-1:a>b?1:0
const emptyBounds=():WorldBounds=>({left:Infinity,top:Infinity,right:-Infinity,bottom:-Infinity})
function spatialTree(items:Footprint[]):Bucket|undefined {
  if(!items.length)return undefined
  const b=items.reduce((box,item)=>unionBounds(box,item.bounds),emptyBounds())
  if(items.length<=8)return {bounds:b,items}
  const horizontal=b.right-b.left>=b.bottom-b.top
  const scalar=(p:Footprint)=>horizontal?p.bounds.left+p.bounds.right:p.bounds.top+p.bounds.bottom
  items.sort((i,j)=>scalar(i)-scalar(j))
  const middle=items.length>>1
  return {bounds:b,a:spatialTree(items.slice(0,middle)),b:spatialTree(items.slice(middle))}
}
/** Shared visibility pass for canvas, thumbnail and export. No edge paths,
 * hit geometry, viewport work or image decoding is needed here. */
export function sceneVisibility(nodes:readonly CanvasNode[],edges:readonly CanvasEdge[],groups:readonly CanvasGroup[]=[]) {
  const nodeMap=new Map(nodes.map(n=>[n.id,n])),groupMap=new Map(groups.map(g=>[g.id,g]))
  const roots=validateMindForest(nodeMap),children=new Map<string,string[]>()
  for(const n of nodes)if(n.kind==='mind'&&n.parentId!==null){
    const list=children.get(n.parentId)??[];list.push(n.id);children.set(n.parentId,list)
  }
  const visibleNodeIds=new Set<string>(),visibleEdgeIds=new Set<string>()
  const lockedNodeIds=new Set<string>(),lockedEdgeIds=new Set<string>()
  const todo=nodes.filter(n=>n.kind!=='mind'||n.parentId===null).map(n=>({n,h:false,l:false}))
  while(todo.length){
    const {n,h,l}=todo.pop()!,gid=nodeMap.get(roots.get(n.id)??n.id)?.groupId
    const group=gid?groupMap.get(gid):undefined
    const hidden=h||!!n.hidden||!!group?.hidden,locked=l||!!n.locked||!!group?.locked
    if(!hidden)visibleNodeIds.add(n.id)
    if(locked)lockedNodeIds.add(n.id)
    for(const id of children.get(n.id)??[])todo.push({n:nodeMap.get(id)!,h:hidden||(n.kind==='mind'&&n.collapsed),l:locked})
  }
  for(const e of edges){
    const group=e.groupId?groupMap.get(e.groupId):undefined
    if(!e.hidden&&!group?.hidden&&edgeNodeIds(e).every(id=>visibleNodeIds.has(id)))visibleEdgeIds.add(e.id)
    if(e.locked||group?.locked)lockedEdgeIds.add(e.id)
  }
  return {nodeMap,groupMap,roots,visibleNodeIds,visibleEdgeIds,lockedNodeIds,lockedEdgeIds}
}
/** Build once per committed geometry/scope. The camera center does not change this
 * index. Keys never rely on a bare ID being unique across the three tables. */
export function buildSelectionIndex(nodes:readonly CanvasNode[],edges:readonly CanvasEdge[],
  groups:readonly CanvasGroup[]=[],scope:string|null=null,scale=1) {
  const {nodeMap,groupMap,roots,visibleNodeIds,visibleEdgeIds,lockedNodeIds,lockedEdgeIds}=sceneVisibility(nodes,edges,groups)
  const edgeMap=new Map(edges.map(e=>[e.id,e]))
  const editableNodeIds=new Set<string>(),editableEdgeIds=new Set<string>()
  const nodeKeys=new Map<string,SelectionKey>(),edgeKeys=new Map<string,SelectionKey>()
  const units=new Map<SelectionKey,SelectionUnit>(), footprints:Footprint[]=[]
  const outside=new Map<SelectionKey,SelectionUnit>() // visible references outside the entered group, never selectable
  const bucket=(key:SelectionKey,collection=units)=>{
    let u=collection.get(key)
    if(!u){u={key,bounds:emptyBounds(),nodeIds:[],edgeIds:[],locked:false};collection.set(key,u)}
    return u
  }
  const logical=(kind:'node'|'edge',id:string,gid?:string):SelectionKey|null=>{
    if(scope!==null&&scope!==gid)return null
    return gid&&scope!==gid?`group:${gid}`:`${kind}:${id}`
  }
  for(const n of nodes) {
    const rootId=roots.get(n.id)??n.id, gid=nodeMap.get(rootId)?.groupId
    const hidden=!visibleNodeIds.has(n.id),locked=lockedNodeIds.has(n.id)
    const key=logical('node',rootId,gid)
    if(!key&&!hidden){
      const ref=bucket(gid?`group:${gid}`:`node:${rootId}`,outside)
      ref.nodeIds.push(n.id);ref.locked ||= locked;ref.bounds=unionBounds(ref.bounds,bounds(n))
    }
    if(key) {
      nodeKeys.set(n.id,key)
      const unit=bucket(key);unit.nodeIds.push(n.id)
      unit.locked ||= locked // Bulk operations affecting even one locked member must not partially commit.
      if(!hidden){
        const geometry=bounds(n)
        unit.bounds=unionBounds(unit.bounds,geometry)
        footprints.push({key,node:n,bounds:growBounds(geometry,n.kind==='shape'||n.kind==='geometry'?n.strokeWidth/2:n.kind==='mind'&&customMindAppearance(n)?(n.strokeWidth??1)/2:0),radius:0})
        if(!locked)editableNodeIds.add(n.id)
      }
    }
  }
  for(const e of edges){
    const visible=visibleEdgeIds.has(e.id),locked=lockedEdgeIds.has(e.id)
    const key=logical('edge',e.id,e.groupId)
    if(!key&&!visible)continue
    if(key)edgeKeys.set(e.id,key)
    const unit=key?bucket(key):bucket(e.groupId?`group:${e.groupId}`:`edge:${e.id}`,outside)
    unit.edgeIds.push(e.id);unit.locked ||= locked
    if(!visible)continue
    const geo=edgeGeometry(e,nodeMap,scale);if(!geo)continue
    const trace=geo.points.reduce((b,p)=>unionBounds(b,{left:p.x,right:p.x,top:p.y,bottom:p.y}),emptyBounds())
    const radius=e.strokeWidth/2
    unit.bounds=unionBounds(unit.bounds,trace)
    if(key){
      footprints.push({key,bounds:growBounds(geo.bounds,radius),path:geo.points,radius})
      if(!locked)editableEdgeIds.add(e.id)
    }
  }
  for(const [key,unit] of units)if(!Number.isFinite(unit.bounds.left))units.delete(key)
  const selectable=[...units.values()].filter(u=>!u.locked).map(u=>u.key).sort(compare)
  const unlocked=footprints.filter(f=>!units.get(f.key)?.locked)
  const extended=unlocked.filter(f=>f.node?.kind==='geometry'&&(f.node.geometryKind==='line'||f.node.geometryKind==='ray'))
  const unbounded=new Set(extended)
  const spatial=spatialTree(unlocked.filter(f=>!unbounded.has(f)))
  return {units,outside,selectable,scope,nodeMap,edgeMap,groupMap,nodeKeys,edgeKeys,roots,
    visibleNodeIds,visibleEdgeIds,editableNodeIds,editableEdgeIds,lockedNodeIds,lockedEdgeIds,spatial,extended}
}
export type SelectionIndex=ReturnType<typeof buildSelectionIndex>
export function marqueeSelection(index:SelectionIndex,area:WorldBounds):{keys:SelectionKey[];candidates:number} {
  const keys=new Set<SelectionKey>(), r={left:Math.min(area.left,area.right),right:Math.max(area.left,area.right),
    top:Math.min(area.top,area.bottom),bottom:Math.max(area.top,area.bottom)}
  let candidates=0
  function walk(b:Bucket|undefined){
    if(!b||!boxesIntersect(b.bounds,r))return
    if(!b.items){walk(b.a);walk(b.b);return}
    for(const f of b.items)if(boxesIntersect(f.bounds,r)){
      candidates++
      if(!keys.has(f.key)&&(f.node?nodeHitsBox(f.node,r):pathHitsBox(f.path!,r,f.radius)))keys.add(f.key)
    }
  }
  for(const f of index.extended){candidates++;if(f.node&&nodeHitsBox(f.node,r))keys.add(f.key)}
  walk(index.spatial);return {keys:[...keys].sort(compare),candidates}
}
export function selectionBounds(index:SelectionIndex,keys:Iterable<SelectionKey>):WorldBounds|null {
  let result:WorldBounds|null=null
  for(const k of keys){const b=index.units.get(k)?.bounds;if(b)result=result?unionBounds(result,b):{...b}}
  return result
}
export function snapReferences(index:SelectionIndex,keys:Iterable<SelectionKey>):SelectionUnit[] {
  const omit=new Set(keys),moving=new Set<string>()
  for(const k of omit)for(const id of index.units.get(k)?.nodeIds??[])moving.add(id)
  return [...index.units.values(),...index.outside.values()].filter(u=>!omit.has(u.key)&&
    !u.edgeIds.some(id=>edgeNodeIds(index.edgeMap.get(id)!).some(n=>moving.has(n))))
}
export type ArrangeAction='left'|'centerX'|'right'|'top'|'centerY'|'bottom'|'distributeX'|'distributeY'
export function arrangeSelection(index:SelectionIndex,keys:Iterable<SelectionKey>,action:ArrangeAction) {
  const selected=[...new Set(keys)], offsets=new Map<SelectionKey,Point>()
  const fail=(reason:string)=>({offsets:new Map<SelectionKey,Point>(),reason})
  const units:SelectionUnit[]=[]
  for(const k of selected){
    const u=index.units.get(k)
    if(!u||u.locked)return fail('选区包含隐藏、锁定或失效对象，不能部分排版。')
    // A bound edge cannot be independently positioned by an alignment plan.
    // An edge fully internal to a group follows that same unit's node offsets.
    const members=new Set(u.nodeIds)
    if(u.edgeIds.some(id=>edgeNodeIds(index.edgeMap.get(id)!).some(n=>!members.has(n))))
      return fail('绑定线不能作为独立排版单元，请选择其节点或完整的编组。')
    units.push(u)
  }
  const distribute=action==='distributeX'||action==='distributeY'
  if(units.length<(distribute?3:2))return fail(distribute?'等距分布至少需要三个对象。':'对齐至少需要两个对象。')
  const x=['left','centerX','right','distributeX'].includes(action)
  const lo=x?'left':'top',hi=x?'right':'bottom'
  if(distribute){
    units.sort((a,b)=>a.bounds[lo]-b.bounds[lo]||a.bounds[hi]-b.bounds[hi]||compare(a.key,b.key))
    const span=units.at(-1)!.bounds[hi]-units[0].bounds[lo]
    const size=units.reduce((s,u)=>s+u.bounds[hi]-u.bounds[lo],0)
    const gap=(span-size)/(units.length-1)
    if(gap < -1e-9)return fail('两端之间的空间不足，无法按非负净间距分布。')
    let start=units[0].bounds[lo]
    units.forEach((u,i)=>{
      const delta=i===0||i===units.length-1?0:start-u.bounds[lo]
      offsets.set(u.key,x?{x:delta,y:0}:{x:0,y:delta})
      start+=u.bounds[hi]-u.bounds[lo]+Math.max(0,gap)
    })
  }else{
    const all=selectionBounds(index,selected)!
    const anchor=(b:WorldBounds)=>action==='left'||action==='top'?b[lo]:
      action==='right'||action==='bottom'?b[hi]:(b[lo]+b[hi])/2
    const to=anchor(all)
    for(const u of units){const d=to-anchor(u.bounds);offsets.set(u.key,x?{x:d,y:0}:{x:0,y:d})}
  }
  return {offsets,reason:undefined as string|undefined}
}
