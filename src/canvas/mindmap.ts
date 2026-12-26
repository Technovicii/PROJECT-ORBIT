import { worldBox } from './nodeTransform.ts'
import { CanvasError } from './model.ts'
import { createNode, maxNodeCoordinate, maxNodeSize, type CanvasNode, type MindNode, type NodeChange } from './nodes.ts'
import type { CanvasView } from './model.ts'
import type { Point, Size } from './viewport.ts'

const ordered = (a: MindNode, b: MindNode) => a.order-b.order || a.id.localeCompare(b.id)
const isMind = (n: CanvasNode): n is MindNode => n.kind === 'mind'
const treeError = () => new CanvasError('导图关系异常或目标不合法。原画布未修改。')
const layoutError = () => new CanvasError('导图布局超出画布允许的坐标范围，请将根节点移近原点后重试。')
const horizontalGap = 72, verticalGap = 24
const branchPalette = [
  {fill:'#d6e7ff',color:'#1e497a'}, {fill:'#c9efde',color:'#225a45'},
  {fill:'#fff1b5',color:'#704c13'}, {fill:'#e5d9f8',color:'#563c82'},
  {fill:'#f5d9dc',color:'#803f4e'},
] as const

/** Index the forest once; resolve roots without recursion, memoized per walk.
 * This rejects missing parents/cycles instead of silently dropping data. */
function indexMind(nodes: readonly CanvasNode[]) {
  const byId = new Map<string,MindNode>(), children = new Map<string,MindNode[]>(), rootOf = new Map<string,string>()
  for (const n of nodes) if (isMind(n)) { if (byId.has(n.id)) throw treeError(); byId.set(n.id,n) }
  for (const n of byId.values()) if (n.parentId !== null) {
    const parent=byId.get(n.parentId)
    if(!parent||parent.boardId!==n.boardId)throw treeError()
    const group=children.get(n.parentId)??[];group.push(n);children.set(n.parentId,group)
  }
  for (const group of children.values()) group.sort(ordered)
  for (const n of byId.values()) {
    if(rootOf.has(n.id))continue
    const trail:string[]=[],seen=new Set<string>()
    let walk:MindNode=n
    while(!rootOf.has(walk.id)&&walk.parentId!==null){
      if(seen.has(walk.id))throw treeError()
      seen.add(walk.id);trail.push(walk.id);walk=byId.get(walk.parentId)!
    }
    const root=rootOf.get(walk.id)??walk.id
    rootOf.set(walk.id,root)
    for(const id of trail)rootOf.set(id,root)
  }
  return {byId,children,rootOf}
}
type Forest = ReturnType<typeof indexMind>
function subtree(index:Forest,id:string,visibleOnly=false) {
  const result:MindNode[]=[]
  const first=index.byId.get(id)
  if(!first)return result
  const stack=[first]
  while(stack.length) {
    const n=stack.pop()!;result.push(n)
    if(!visibleOnly||!n.collapsed) {
      const kids=index.children.get(n.id)??[]
      for(let i=kids.length-1;i>=0;i--)stack.push(kids[i])
    }
  }
  return result
}
export function mindRoot(nodes:readonly CanvasNode[],id:string):MindNode|null {
  const index=indexMind(nodes),root=index.rootOf.get(id)
  return root?index.byId.get(root)??null:null
}
export function mindChildren(nodes:readonly CanvasNode[],id:string):MindNode[] {return indexMind(nodes).children.get(id)??[]}
export function mindDescendants(nodes:readonly CanvasNode[],id:string):MindNode[] {return subtree(indexMind(nodes),id).slice(1)}
export function hiddenMindIds(nodes:readonly CanvasNode[]) {
  const index=indexMind(nodes),hidden=new Set<string>()
  const stack=[...index.byId.values()].filter(n=>n.parentId===null).map(n=>({n,hide:false}))
  while(stack.length) {
    const {n,hide}=stack.pop()!
    if(hide)hidden.add(n.id)
    for(const kid of index.children.get(n.id)??[])stack.push({n:kid,hide:hide||n.collapsed})
  }
  return hidden
}
export function mindTreeLines(nodes:readonly CanvasNode[]) {
  const index=indexMind(nodes),hidden=hiddenMindIds(nodes)
  return [...index.byId.values()].flatMap(n=>{
    if(n.parentId===null||hidden.has(n.id))return []
    const p=index.byId.get(n.parentId)!
    return [{id:'tree:'+n.id,from:{x:p.x+p.width,y:p.y+p.height/2},to:{x:n.x,y:n.y+n.height/2},
      stroke:n.color,width:p.parentId===null?2.5:1.6}]
  })
}

/** Pure layout, anchored at the root's existing upper-left corner. Only visible
 * descendants are laid out; collapsed content is preserved and restored upon
 * expansion. No arbitrary free elements or other trees move. */
function layout(index:Forest,rootId:string) {
  const root=index.byId.get(rootId)
  if(!root||root.parentId!==null)throw treeError()
  const visible=subtree(index,rootId,true)
  const depth=new Map<string,number>(),columnWidths:number[]=[],heights=new Map<string,number>()
  for(const n of visible) {
    const d=n.parentId===null?0:(depth.get(n.parentId)??0)+1
    depth.set(n.id,d);columnWidths[d]=Math.max(columnWidths[d]??0,n.width)
  }
  for(let i=visible.length-1;i>=0;i--) {
    const n=visible[i],kids=n.collapsed?[]:index.children.get(n.id)??[]
    const total=kids.reduce((sum,k)=>sum+(heights.get(k.id)??k.height),0)+Math.max(0,kids.length-1)*verticalGap
    heights.set(n.id,Math.max(n.height,total))
  }
  const xColumns=[root.x]
  for(let i=1;i<columnWidths.length;i++)xColumns.push(xColumns[i-1]+columnWidths[i-1]+horizontalGap)
  const out=new Map<string,MindNode>()
  const stack=[{n:root,center:root.y+root.height/2}]
  while(stack.length){
    const {n,center}=stack.pop()!,d=depth.get(n.id)!
    const x=xColumns[d],y=d===0?root.y:center-n.height/2
    if(![x,y].every(v=>Number.isFinite(v)&&Math.abs(v)<=maxNodeCoordinate))throw layoutError()
    out.set(n.id,{...n,x,y})
    const kids=n.collapsed?[]:index.children.get(n.id)??[]
    const total=kids.reduce((sum,k)=>sum+heights.get(k.id)!,0)+Math.max(0,kids.length-1)*verticalGap
    let at=center-total/2
    for(const kid of kids){const h=heights.get(kid.id)!;stack.push({n:kid,center:at+h/2});at+=h+verticalGap}
  }
  return out
}
function unchanged(a:CanvasNode,b:CanvasNode):boolean {
  const entries=Object.entries(a);return entries.length===Object.keys(b).length&&entries.every(([k,v])=>Object.hasOwn(b,k)&&(b as unknown as Record<string,unknown>)[k]===v)
}
function diff(original:readonly CanvasNode[],next:Map<string,CanvasNode>):NodeChange[] {
  const result:NodeChange[]=[],seen=new Set<string>()
  for(const n of original){
    seen.add(n.id);const after=next.get(n.id)??null
    if(!after||!unchanged(n,after))result.push({before:n,after})
  }
  for(const [id,n] of next)if(!seen.has(id))result.push({before:null,after:n})
  return result
}
function records(nodes: readonly CanvasNode[]) { return new Map(nodes.map(n=>[n.id,n])) }
function arrange(next:Map<string,CanvasNode>,rootId:string) {
  for(const [id,node] of layout(indexMind([...next.values()]),rootId))next.set(id,node)
}
function siblingOrder(next:Map<string,CanvasNode>, kids: MindNode[]) {
  kids.forEach((n,order)=>next.set(n.id,{...n,order}))
}
function pointOK(point:Point) {
  if(![point.x,point.y].every(v=>Number.isFinite(v)&&Math.abs(v)<=maxNodeCoordinate))throw layoutError()
}
function selectedMind(index:Forest,id:string) {
  const n=index.byId.get(id);if(!n)throw treeError();return n
}
/** Draft order is an insertion index, not a duplicate stored sibling order.
 * The editor saves this intact for same-tab recovery and commits via mindInsert. */
export function mindDraft(nodes:readonly CanvasNode[],boardId:string,selectedId:string|null,mode:'root'|'child'|'sibling',point:Point,z=0):MindNode {
  pointOK(point)
  const draft=createNode('mind',boardId,{x:point.x,y:point.y},z)
  if(mode==='root')return draft
  const index=indexMind(nodes),selected=selectedMind(index,selectedId??'')
  if(selected.boardId!==boardId)throw treeError()
  const sibling=mode==='sibling'&&selected.parentId!==null
  const parent=selectedMind(index,sibling?selected.parentId!:selected.id),kids=index.children.get(parent.id)??[]
  const slot=sibling?kids.findIndex(k=>k.id===selected.id)+1:kids.length
  const depth1=parent.parentId===null
  const palette=depth1?branchPalette[slot%branchPalette.length]:{color:parent.color,fill:parent.fill}
  return {...draft,...palette,parentId:parent.id,order:slot,fontSize:depth1?22:18,
    x:Math.min(maxNodeCoordinate,parent.x+parent.width+horizontalGap),y:parent.y}
}
export function mindInsert(nodes:readonly CanvasNode[],node:MindNode,afterSiblingId?:string):NodeChange[] {
  const next=records(nodes),index=indexMind(nodes)
  if(next.has(node.id))throw treeError()
  if(node.parentId===null){next.set(node.id,{...node,order:0});arrange(next,node.id);return diff(nodes,next)}
  const parent=selectedMind(index,node.parentId)
  if(parent.boardId!==node.boardId)throw treeError()
  const list=[...(index.children.get(parent.id)??[])]
  let slot=Math.min(list.length,Math.max(0,node.order))
  if(afterSiblingId!==undefined){
    const after=list.findIndex(n=>n.id===afterSiblingId)
    if(after<0)throw treeError()
    slot=after+1
  }
  list.splice(slot,0,node);siblingOrder(next,list)
  // An explicit addition to a collapsed branch opens it so the new draft is visible.
  next.set(parent.id,{...parent,collapsed:false})
  arrange(next,index.rootOf.get(parent.id)!)
  return diff(nodes,next)
}
export function mindEdit(nodes:readonly CanvasNode[],value:MindNode):NodeChange[] {
  const index=indexMind(nodes),before=selectedMind(index,value.id)
  if(value.parentId!==before.parentId||value.order!==before.order||value.boardId!==before.boardId||value.revision!==before.revision)throw treeError()
  const next=records(nodes);next.set(value.id,value)
  arrange(next,index.rootOf.get(value.id)!)
  return diff(nodes,next)
}
export function mindOrganize(nodes:readonly CanvasNode[],id:string):NodeChange[] {
  const index=indexMind(nodes),next=records(nodes),root=index.rootOf.get(id)
  if(!root)throw treeError()
  arrange(next,root)
  return diff(nodes,next)
}
export function mindReparent(nodes:readonly CanvasNode[],id:string,targetId:string,placement:'child'|'before'|'after'='child'):NodeChange[] {
  const index=indexMind(nodes),node=selectedMind(index,id),target=selectedMind(index,targetId)
  if(node.parentId===null||id===targetId||index.rootOf.get(id)!==index.rootOf.get(targetId)||
    subtree(index,id).some(n=>n.id===targetId))throw treeError()
  const parentId=placement==='child'?target.id:target.parentId
  if(parentId===null)throw treeError()
  const parent=selectedMind(index,parentId),next=records(nodes)
  const oldSiblings=(index.children.get(node.parentId)??[]).filter(n=>n.id!==id)
  const newSiblings=node.parentId===parentId?oldSiblings:[...(index.children.get(parentId)??[])]
  const slot=placement==='child'?newSiblings.length:newSiblings.findIndex(n=>n.id===targetId)+(placement==='after'?1:0)
  if(slot<0)throw treeError()
  if(node.parentId!==parentId)siblingOrder(next,oldSiblings)
  const inherited=parent.parentId===null?{color:node.color,fill:node.fill}:{color:parent.color,fill:parent.fill}
  newSiblings.splice(slot,0,{...node,...inherited,parentId})
  siblingOrder(next,newSiblings)
  // A branch's descendants follow its first-level style after a deliberate reparent.
  for(const descendant of subtree(index,id).slice(1))next.set(descendant.id,{...descendant,...inherited})
  next.set(parent.id,{...parent,collapsed:false})
  arrange(next,index.rootOf.get(id)!)
  return diff(nodes,next)
}
export function mindReorder(nodes:readonly CanvasNode[],id:string,direction:-1|1):NodeChange[] {
  const index=indexMind(nodes),node=selectedMind(index,id)
  if(node.parentId===null)return []
  const list=[...(index.children.get(node.parentId)??[])]
  const from=list.findIndex(n=>n.id===id),to=from+direction
  if(to<0||to>=list.length)return []
  const [moving]=list.splice(from,1);list.splice(to,0,moving)
  const next=records(nodes);siblingOrder(next,list);arrange(next,index.rootOf.get(id)!)
  return diff(nodes,next)
}
export function mindMoveRoot(nodes:readonly CanvasNode[],id:string,point:Point):NodeChange[] {
  pointOK(point)
  const index=indexMind(nodes),root=selectedMind(index,id)
  if(root.parentId!==null)throw treeError()
  const dx=point.x-root.x,dy=point.y-root.y,next=records(nodes)
  for(const n of subtree(index,id)) {
    const shifted={...n,x:n.x+dx,y:n.y+dy};pointOK(shifted);next.set(n.id,shifted)
  }
  return diff(nodes,next)
}
export function mindDelete(nodes:readonly CanvasNode[],id:string,strategy:'promote'|'branch'):NodeChange[] {
  const index=indexMind(nodes),node=selectedMind(index,id),next=records(nodes)
  if(strategy==='promote'&&node.parentId===null)throw treeError()
  if(node.parentId===null){for(const n of subtree(index,id))next.delete(n.id);return diff(nodes,next)}
  const siblings=[...(index.children.get(node.parentId)??[])],slot=siblings.findIndex(n=>n.id===id)
  if(strategy==='branch'){for(const n of subtree(index,id))next.delete(n.id);siblings.splice(slot,1)}
  else {
    next.delete(id)
    siblings.splice(slot,1,...(index.children.get(id)??[]).map(n=>({...n,parentId:node.parentId})))
  }
  siblingOrder(next,siblings);arrange(next,index.rootOf.get(id)!)
  return diff(nodes,next)
}
/** Fit only visible content; ordinary edges with free endpoints may contribute
 * extra zero-area points from their world bounds if the caller needs them. */
export function fitCanvasNodes(nodes:readonly CanvasNode[],size:Size,padding=68,extra:readonly Point[]=[]):CanvasView {
  if(![size.width,size.height,padding].every(Number.isFinite)||size.width<=0||size.height<=0||padding<0)return {cx:0,cy:0,scale:1}
  const hidden=hiddenMindIds(nodes)
  let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity
  const add=(x:number,y:number)=>{left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y)}
  for(const n of nodes)if(!hidden.has(n.id)){const b=worldBox(n);add(b.left,b.top);add(b.right,b.bottom)}
  for(const p of extra)if(Number.isFinite(p.x)&&Number.isFinite(p.y))add(p.x,p.y)
  if(!Number.isFinite(left))return {cx:0,cy:0,scale:1}
  const ratio=Math.min(Math.max(1,size.width-2*padding)/Math.max(1,right-left),Math.max(1,size.height-2*padding)/Math.max(1,bottom-top))
  return {cx:(left+right)/2,cy:(top+bottom)/2,scale:Math.max(.1,Math.min(4,ratio))}
}
export const mindMaxTextHeight = maxNodeSize
