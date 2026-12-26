import type { SelectionIndex, SelectionKey } from './selectionGeometry.ts'
import type { Point } from './viewport.ts'
import type { CanvasNode, NodeChange } from './nodes.ts'
import { maxNodeCoordinate, orderNodes } from './nodes.ts'
import { edgeNodeIds, orderEdges, type CanvasEdge, type EdgeChange, type Endpoint } from './edges.ts'
import { createGroup, type CanvasGroup, type GroupChange } from './groups.ts'
import { uniqueKey } from './model.ts'
import type { SceneMutation } from './storage.ts'

export type BatchAction='move'|'copy'|'delete'|'group'|'ungroup'
type Options={delta?:Point;offsets?:ReadonlyMap<SelectionKey,Point>;confirmTree?:boolean;clipboardFoldedEdges?:ReadonlySet<string>}
type Result={mutation:SceneMutation|null;selection:SelectionKey[];reason?:string;confirmTreeCount?:number;copiedEdgeIds?:string[]}
const pointOK=(x:number,y:number)=>Number.isFinite(x)&&Number.isFinite(y)&&Math.abs(x)<=maxNodeCoordinate&&Math.abs(y)<=maxNodeCoordinate
function translated(p:Extract<Endpoint,{kind:'point'}>,d:Point):Extract<Endpoint,{kind:'point'}>{
  return {kind:'point',x:p.x+d.x,y:p.y+d.y}
}
function membership<T extends {groupId?:string}>(row:T,gid:string|undefined):T{
  const copy={...row}
  if(gid)copy.groupId=gid;else delete copy.groupId
  return copy
}
/** Plan from one immutable geometry snapshot. No I/O, partial commits or
 * mutation of arguments. Real writes must still pass the board's CAS. */
export function buildSelectionCommand(idx:SelectionIndex,raw:Iterable<SelectionKey>,action:BatchAction,options:Options={}):Result{
  const keys=[...new Set(raw)],fail=(reason:string):Result=>({selection:keys,mutation:null,reason})
  if(!keys.length)return fail('请先选择可编辑的对象。')
  const nodes=new Map<string,CanvasNode>(),edges=new Map<string,CanvasEdge>(),groups=new Map<string,CanvasGroup>()
  for(const key of keys){
    const unit=idx.units.get(key)
    if(!unit||unit.locked)return fail('选区包含锁定、隐藏或失效对象，本次操作未执行。')
    for(const id of unit.nodeIds)nodes.set(id,idx.nodeMap.get(id)!)
    for(const id of unit.edgeIds)edges.set(id,idx.edgeMap.get(id)!)
    if(key.startsWith('group:')){const id=key.slice(6);groups.set(id,idx.groupMap.get(id)!)}
  }
  const changes:NodeChange[]=[],edgeChanges:EdgeChange[]=[],groupChanges:GroupChange[]=[]
  const result=(selection:SelectionKey[]=keys):Result=>({mutation:changes.length||edgeChanges.length||groupChanges.length?
    {changes,edgeChanges,groupChanges}:null,selection})
  const delta=options.delta??(action==='copy'?{x:24,y:24}:{x:0,y:0})
  const outOfRange=()=>fail('操作超出画布坐标限制，所有对象均未改动。')
  const boardId=(nodes.values().next().value??edges.values().next().value)!.boardId
  if(action==='move'){
    // Validate every offset before returning any command. A rigid group or
    // tree at a coordinate limit must never be clamped member-by-member.
    const dFor=(key:SelectionKey)=>options.offsets?.get(key)??delta
    for(const key of keys)if(options.offsets&&!options.offsets.has(key))return fail('排版位置不完整，未改动选区。')
    const moved=new Set<string>()
    for(const n of nodes.values()){
      const d=dFor(idx.nodeKeys.get(n.id)!)
      if(!pointOK(n.x+d.x,n.y+d.y))return outOfRange()
      if(d.x||d.y){changes.push({before:n,after:{...n,x:n.x+d.x,y:n.y+d.y}});moved.add(n.id)}
    }
    for(const e of idx.edgeMap.values())if(idx.lockedEdgeIds.has(e.id)&&edgeNodeIds(e).some(id=>moved.has(id)))
      return fail('移动会改变锁定连线的位置，请先解锁连线。')
    for(const e of edges.values()){
      const refs=edgeNodeIds(e), d=dFor(idx.edgeKeys.get(e.id)!)
      // For bound ends geometry follows its node; do not shift it twice.
      if(refs.length&&!refs.every(id=>nodes.has(id))){
        if(refs.some(id=>nodes.has(id)))continue // crossing edge follows only the selected endpoint
        return fail('绑定端点不在选区，不能单独平移绑定线；请选中节点或只移动自由线。')
      }
      if(!d.x&&!d.y)continue
      if(e.from.kind==='node'&&e.to.kind==='node')continue
      const from=e.from.kind==='point'?translated(e.from,d):e.from,to=e.to.kind==='point'?translated(e.to,d):e.to
      if([from,to].some(p=>p.kind==='point'&&!pointOK(p.x,p.y)))return outOfRange()
      edgeChanges.push({before:e,after:{...e,from,to}})
    }
    return result()
  }
  if(action==='delete'){
    for(const e of idx.edgeMap.values())if(edgeNodeIds(e).some(id=>nodes.has(id))){
      if(idx.lockedEdgeIds.has(e.id))return fail('删除会同时移除锁定的关联线，请先解锁。')
      edges.set(e.id,e)
    }
    const count=[...nodes.values()].filter(n=>n.kind==='mind').length
    if(count&&!options.confirmTree)return {...fail('本次会删除整棵导图，请确认受影响节点。'),confirmTreeCount:count}
    for(const n of nodes.values())changes.push({before:n,after:null})
    for(const e of edges.values())edgeChanges.push({before:e,after:null})
    for(const g of groups.values())groupChanges.push({before:g,after:null})
    return result([])
  }
  if(action==='group'){
    if(groups.size||idx.scope||[...nodes.values(),...edges.values()].some(n=>n.groupId))return fail('不支持嵌套编组，请先解组。')
    if(keys.length<2)return fail('编组至少需要两个可编排对象。')
    const g=createGroup(boardId)
    for(const n of nodes.values())if(n.kind!=='mind'||n.parentId===null)changes.push({before:n,after:{...n,groupId:g.id}})
    for(const e of idx.edgeMap.values())if(!e.groupId&&idx.editableEdgeIds.has(e.id)&&e.from.kind==='node'&&e.to.kind==='node'&&
      nodes.has(e.from.nodeId)&&nodes.has(e.to.nodeId))edges.set(e.id,e)
    for(const e of edges.values())edgeChanges.push({before:e,after:{...e,groupId:g.id}})
    groupChanges.push({before:null,after:g})
    return result([`group:${g.id}`])
  }
  if(action==='ungroup'){
    if(groups.size!==keys.length)return fail('请只选中要解散的编组。')
    const next:SelectionKey[]=[]
    for(const g of groups.values())groupChanges.push({before:g,after:null})
    for(const n of nodes.values())if(n.groupId&&groups.has(n.groupId)){
      changes.push({before:n,after:membership(n,undefined)})
      if(idx.visibleNodeIds.has(n.id))next.push(`node:${n.id}`)
    }
    for(const e of edges.values())if(e.groupId&&groups.has(e.groupId)){
      edgeChanges.push({before:e,after:membership(e,undefined)})
      if(idx.visibleEdgeIds.has(e.id))next.push(`edge:${e.id}`)
    }
    return result(next)
  }
  // Copy relative positions and visual order, with entirely fresh graph identity.
  // Within a board immutable image blobs can be shared; each editable image
  // node is independent. A board copy separately clones its physical assets.
  const nodeIds=new Map([...nodes.keys()].map(id=>[id,uniqueKey()]))
  const groupIds=new Map([...groups.keys()].map(id=>[id,uniqueKey()]))
  const groupCount=new Map<string,number>(),edgeIds=new Map<string,string>()
  const targetGroup=(id?:string)=>id?(groupIds.get(id)??(idx.scope===id?id:undefined)):undefined
  const countMember=(id?:string)=>{if(id)groupCount.set(id,(groupCount.get(id)??0)+1)}
  let nz=-1,ez=-1
  for(const n of idx.nodeMap.values())nz=Math.max(nz,n.z)
  for(const e of idx.edgeMap.values())ez=Math.max(ez,e.z??0)
  for(const n of [...nodes.values()].sort(orderNodes)){
    const x=n.x+delta.x,y=n.y+delta.y
    if(!pointOK(x,y)||!Number.isSafeInteger(++nz))return outOfRange()
    const next=membership({...n,id:nodeIds.get(n.id)!,revision:uniqueKey(),x,y,z:nz},targetGroup(n.groupId))
    if(next.kind==='mind'&&next.parentId!==null){
      const parent=nodeIds.get(next.parentId);if(!parent)return fail('不能单独复制导图分支。');next.parentId=parent
    }
    countMember(next.groupId);changes.push({before:null,after:next})
  }
  for(const e of idx.edgeMap.values())if(e.from.kind==='node'&&e.to.kind==='node'&&nodes.has(e.from.nodeId)&&nodes.has(e.to.nodeId)&&
    (idx.visibleEdgeIds.has(e.id)||options.clipboardFoldedEdges?.has(e.id))&&!idx.lockedEdgeIds.has(e.id))edges.set(e.id,e)
  for(const e of [...edges.values()].sort(orderEdges)){
    if(!edgeNodeIds(e).every(id=>nodes.has(id)))continue // never attach to the original scene
    const endpoint=(p:Endpoint):Endpoint=>p.kind==='point'?translated(p,delta):{...p,nodeId:nodeIds.get(p.nodeId)!}
    const from=endpoint(e.from),to=endpoint(e.to)
    if([from,to].some(p=>p.kind==='point'&&!pointOK(p.x,p.y))||!Number.isSafeInteger(++ez))return outOfRange()
    const id=uniqueKey(), next=membership({...e,id,revision:uniqueKey(),z:ez,from,to},targetGroup(e.groupId))
    edgeIds.set(e.id,id);countMember(next.groupId);edgeChanges.push({before:null,after:next})
  }
  for(const g of groups.values()){
    const id=groupIds.get(g.id)!
    if((groupCount.get(id)??0)<2)return fail('跨选区绑定线不会被复制，余下成员不足以组成独立编组。')
    groupChanges.push({before:null,after:{...g,id,revision:uniqueKey()}})
  }
  if(!changes.length&&!edgeChanges.length)return fail('绑定线需连同两端节点一起复制。')
  const next:SelectionKey[]=[]
  for(const k of keys){
    const sep=k.indexOf(':'),type=k.slice(0,sep) as 'node'|'edge'|'group',id=k.slice(sep+1)
    const copy=(type==='node'?nodeIds:type==='edge'?edgeIds:groupIds).get(id)
    if(copy)next.push(`${type}:${copy}`)
  }
  // Clipboard-only receipts identify original copied edges so the cut
  // confirmation can disclose relationships that would otherwise be lost.
  return options.clipboardFoldedEdges?{...result(next),copiedEdgeIds:[...edgeIds.keys()]}:result(next)
}
