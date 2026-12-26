import { selectionBounds, type SelectionIndex, type SelectionKey } from './selectionGeometry.ts'
import { edgeNodeIds, type Endpoint, type CanvasEdge, type EdgeChange } from './edges.ts'
import { checkedNode, type CanvasNode, type NodeChange } from './nodes.ts'
import type { CanvasGroup,GroupChange } from './groups.ts'
import type { SceneMutation } from './storage.ts'
import {normalizeAngle,type Orientation} from './nodeTransform.ts'
import type {Point} from './viewport.ts'

type Operation={rotate?:number;flip?:'x'|'y';reset?:boolean}
type Result={mutation:SceneMutation|null;selection:SelectionKey[];reason?:string}
type Rigid={angle:number;sx:number;sy:number}
const bounded=(p:Point)=>[p.x,p.y].every(n=>Number.isFinite(n)&&Math.abs(n)<=1e7)
const centre=(n:CanvasNode)=>({x:n.x+n.width/2,y:n.y+n.height/2})
function rigid(op:Rigid,p:Point,o:Point):Point{
  const theta=op.angle*Math.PI/180, cs=Math.cos(theta),sn=Math.sin(theta),dx=p.x-o.x,dy=p.y-o.y
  return {x:o.x+op.sx*(cs*dx-sn*dy),y:o.y+op.sy*(sn*dx+cs*dy)}
}
function orient<T extends Orientation>(n:T,t:Rigid):T{
  const o={...n},angle=normalizeAngle((t.sx*t.sy)*((n.rotation??0)+t.angle))
  if(Math.abs(angle)<1e-10)delete o.rotation;else o.rotation=angle
  if(!!n.flipX!==(t.sx<0))o.flipX=true;else delete o.flipX
  if(!!n.flipY!==(t.sy<0))o.flipY=true;else delete o.flipY
  return o
}
const mean=(nodes:CanvasNode[],edges:CanvasEdge[])=>{
  const ps=[...nodes.map(centre),...edges.flatMap(e=>[e.from,e.to].filter((p):p is Extract<Endpoint,{kind:'point'}>=>p.kind==='point'))]
  return {x:ps.reduce((s,p)=>s+p.x,0)/(ps.length||1),y:ps.reduce((s,p)=>s+p.y,0)/(ps.length||1)}
}
function groupPivot(idx:SelectionIndex,g:CanvasGroup){
  const u=idx.units.get(`group:${g.id}`)!
  const m=mean(u.nodeIds.map(id=>idx.nodeMap.get(id)!),u.edgeIds.map(id=>idx.edgeMap.get(id)!))
  return {m,p:g.pivotX===undefined?{x:(u.bounds.left+u.bounds.right)/2,y:(u.bounds.top+u.bounds.bottom)/2}:{x:m.x+g.pivotX,y:m.y+g.pivotY!}}
}
export function transformPivot(idx:SelectionIndex,raw:Iterable<SelectionKey>):Point|null{
  const keys=[...new Set(raw)],k=keys[0]
  if(keys.length===1&&k.startsWith('group:')){const g=idx.groupMap.get(k.slice(6));if(g&&idx.units.has(k))return groupPivot(idx,g).p}
  const box=selectionBounds(idx,keys)
  return box?{x:(box.left+box.right)/2,y:(box.top+box.bottom)/2}:null
}
/** Group orientation records the net frame only; each member's independent
 * rotation/flip survives a later group reset. Edge bindings never transform twice. */
export function transformSelection(idx:SelectionIndex,raw:Iterable<SelectionKey>,o:Operation):Result{
  const keys=[...new Set(raw)]
  const fail=(reason:string):Result=>({selection:keys,mutation:null,reason})
  if(!keys.length)return fail('请先选择可变换的对象。')
  if(o.rotate!==undefined&&!Number.isFinite(o.rotate))return fail('角度须为有效数字。')
  const nodes=new Map<string,CanvasNode>(),edges=new Map<string,CanvasEdge>(),groups=new Map<string,CanvasGroup>()
  for(const k of keys){
    const u=idx.units.get(k)
    if(!u||u.locked)return fail('选区包含锁定或不可编辑对象，未变换任何成员。')
    for(const id of u.nodeIds){const n=idx.nodeMap.get(id)!;if(n.kind==='mind')return fail('思维导图采用自动布局，不能旋转或翻转导图及其编组。');nodes.set(id,n)}
    for(const id of u.edgeIds)edges.set(id,idx.edgeMap.get(id)!)
    if(k.startsWith('group:'))groups.set(k.slice(6),idx.groupMap.get(k.slice(6))!)
  }
  for(const e of idx.edgeMap.values())if(idx.lockedEdgeIds.has(e.id)&&edgeNodeIds(e).some(id=>nodes.has(id)))return fail('变换会移动锁定连线的端点，请先解锁。')
  if(o.reset&&keys.length>1){
    const changes:NodeChange[]=[],edgeChanges:EdgeChange[]=[],groupChanges:GroupChange[]=[]
    for(const key of keys){const part=transformSelection(idx,[key],o)
      if(part.reason)return fail(part.reason)
      if(part.mutation){changes.push(...(part.mutation.changes??[]));edgeChanges.push(...(part.mutation.edgeChanges??[]));groupChanges.push(...(part.mutation.groupChanges??[]))}}
    return {selection:keys,mutation:changes.length||edgeChanges.length||groupChanges.length?{changes,edgeChanges,groupChanges}:null}
  }
  const onlyGroup=keys.length===1&&groups.size===1?[...groups.values()][0]:null
  const basis:Orientation=onlyGroup??(keys.length===1&&nodes.size===1?[...nodes.values()][0]:{})
  const t:Rigid=o.reset?{angle:-(basis.rotation??0),sx:basis.flipX?-1:1,sy:basis.flipY?-1:1}:
    {angle:normalizeAngle(o.rotate??0),sx:o.flip==='x'?-1:1,sy:o.flip==='y'?-1:1}
  if(!t.angle&&t.sx===1&&t.sy===1)return {mutation:null,selection:keys}
  const pivot=transformPivot(idx,keys)!
  const changes:NodeChange[]=[],edgeChanges:EdgeChange[]=[],groupChanges:GroupChange[]=[]
  for(const n of nodes.values()){
    const c=rigid(t,centre(n),pivot),next=orient({...n,x:c.x-n.width/2,y:c.y-n.height/2},t)
    if(!bounded(next))return fail('变换超出世界坐标范围，选区未改动。')
    try{checkedNode(next,n.boardId)}catch{return fail('对象超出允许范围，选区未改动。')}
    changes.push({before:n,after:next})
  }
  for(const e of edges.values()){
    const refs=edgeNodeIds(e)
    if(refs.length&&!refs.some(id=>nodes.has(id)))return fail('绑定连线随节点变换，请连同关联节点一起选择。')
    const transform=(ep:Endpoint):Endpoint=>ep.kind==='point'?{...ep,...rigid(t,ep,pivot)}:ep
    const from=transform(e.from),to=transform(e.to)
    if([from,to].some(p=>p.kind==='point'&&!bounded(p)))return fail('连线超出世界坐标范围，选区未改动。')
    if(e.from!==from||e.to!==to)edgeChanges.push({before:e,after:{...e,from,to}})
  }
  for(const g of groups.values()){
    const {p,m}=groupPivot(idx,g),next=orient(g,t),pp=rigid(t,p,pivot),mm=rigid(t,m,pivot)
    if(next.rotation||next.flipX||next.flipY){next.pivotX=pp.x-mm.x;next.pivotY=pp.y-mm.y}
    else{delete next.pivotX;delete next.pivotY}
    groupChanges.push({before:g,after:next})
  }
  return {selection:keys,mutation:changes.length||edgeChanges.length||groupChanges.length?{changes,edgeChanges,groupChanges}:null}
}
