import { CanvasError, type Board } from './model.ts'
import { checkedAsset, checkedNode, cloneCanvasNode, maxNodeCoordinate, orderNodes, type CanvasAsset } from './nodes.ts'
import { checkedEdge, orderEdges, validateGraph, type CanvasEdge, type Endpoint } from './edges.ts'
import { checkedGroup, validateMembership } from './groups.ts'
import { buildSelectionIndex, sceneVisibility, selectionBounds, type SelectionIndex, type SelectionKey } from './selectionGeometry.ts'
import { buildSelectionCommand } from './selectionCommands.ts'
import { remapScene, referencedImages, type SceneRows } from './sceneRemap.ts'
import { ARCHIVE_LIMITS } from './editableProtocol.ts'
import type { SceneMutation } from './storage.ts'
import type { Point } from './viewport.ts'

export type ObjectClipboardMode='copy'|'cut'
export interface ObjectClipboardPlan {
  readonly board:Readonly<Board>
  readonly mode:ObjectClipboardMode
  readonly treeCount:number
  readonly crossingCount:number
  readonly deletion?:SceneMutation
}
/** A capability for a verified, memory-only payload. Neither native clipboard
 * nor persistent storage contains this handle or the copied image bytes. */
export interface ObjectClipboard {
  readonly boardId:string
  readonly lifecycle?:string
  readonly objectCount:number
}
type Payload={rows:SceneRows;anchor:Point}
const plans=new WeakMap<ObjectClipboardPlan,Payload>()
const clips=new WeakMap<ObjectClipboard,Payload&{assets:readonly CanvasAsset[]}>()
const fail=(s:string):never=>{throw new CanvasError(s)}
const unavailable=()=>fail('当前画布没有可粘贴的对象，请先复制或剪切。')
const cannotSelect=()=>fail('选区包含隐藏、锁定或失效对象，请先解除限制。')
const tooLarge=()=>fail('选区超过画布内剪贴板容量，请分批复制。')
const movedOut=()=>fail('粘贴位置或层序超出画布允许范围，未新增任何对象。')
const pointOK=(x:number,y:number)=>Number.isFinite(x)&&Number.isFinite(y)&&Math.abs(x)<=maxNodeCoordinate&&Math.abs(y)<=maxNodeCoordinate
const encoder=new TextEncoder()
function checkedRows(rows:SceneRows,boardId:string){
  for(const n of rows.nodes)checkedNode(n,boardId)
  for(const e of rows.edges)checkedEdge(e,boardId)
  for(const g of rows.groups)checkedGroup(g,boardId)
  validateGraph(new Map(rows.nodes.map(n=>[n.id,n])),rows.edges,boardId)
  validateMembership(rows.nodes,rows.edges,new Map(rows.groups.map(g=>[g.id,g])))
}
function clipBudget(rows:SceneRows){
  if(rows.nodes.length+rows.edges.length+rows.groups.length>ARCHIVE_LIMITS.objects)tooLarge()
  let bytes=0,points=0
  for(const n of rows.nodes){
    if(n.kind==='geometry')points+=n.points.length
    if(n.kind==='stroke'){
      for(const p of n.paths)points+=p.length
      for(const p of n.basePaths??[])points+=p.length
    }
    if(points>ARCHIVE_LIMITS.points)tooLarge()
  }
  for(const row of [...rows.nodes,...rows.edges,...rows.groups]){
    bytes+=encoder.encode(JSON.stringify(row)).length
    if(bytes>ARCHIVE_LIMITS.sceneBytes)tooLarge()
  }
  if(referencedImages(rows).length>ARCHIVE_LIMITS.assets)tooLarge()
}
function frozenCopy(rows:SceneRows){
  const groups=new Set(rows.groups.map(g=>g.id))
  // A selection made inside an existing group must not retain a reference to
  // that original group. The paste destination controls membership.
  const detached=<T extends {groupId?:string}>(n:T):T=>{
    if(n.groupId&&!groups.has(n.groupId))delete n.groupId
    return n
  }
  const out:SceneRows={
    nodes:rows.nodes.map(n=>Object.freeze(detached(cloneCanvasNode(n)))),
    edges:rows.edges.map(e=>Object.freeze(detached({...e,from:Object.freeze({...e.from}),to:Object.freeze({...e.to})}))),
    groups:rows.groups.map(g=>Object.freeze({...g})),
  }
  Object.freeze(out.nodes);Object.freeze(out.edges);Object.freeze(out.groups)
  return Object.freeze(out)
}
/** Plan only, with no reads or writes. Folded descendants are a deliberate
 * whole-tree choice, while explicitly hidden rows remain protected.
 * External edge removal is disclosed and must be confirmed before a cut. */
export function planObjectClipboard(index:SelectionIndex,keys:Iterable<SelectionKey>,board:Board,mode:ObjectClipboardMode):ObjectClipboardPlan{
  if(board.deletedAt!==undefined||!['copy','cut'].includes(mode))cannotSelect()
  const chosen=[...new Set(keys)]
  if(!chosen.length)fail('请先选择要复制或剪切的对象。')
  const selectedNodes=new Set<string>(),selectedEdges=new Set<string>()
  for(const key of chosen){
    const u=index.units.get(key)
    if(!u||u.locked)cannotSelect()
    u!.nodeIds.forEach(id=>selectedNodes.add(id));u!.edgeIds.forEach(id=>selectedEdges.add(id))
  }
  if(selectedNodes.size+selectedEdges.size>ARCHIVE_LIMITS.objects)tooLarge()
  const expanded=sceneVisibility([...index.nodeMap.values()].map(n=>n.kind==='mind'&&n.collapsed?{...n,collapsed:false}:n),[...index.edgeMap.values()],[...index.groupMap.values()])
  for(const id of selectedNodes)if(!expanded.visibleNodeIds.has(id)||expanded.lockedNodeIds.has(id))cannotSelect()
  for(const id of selectedEdges)if(!expanded.visibleEdgeIds.has(id)||expanded.lockedEdgeIds.has(id))cannotSelect()
  const copied=buildSelectionCommand(index,chosen,'copy',{delta:{x:0,y:0},clipboardFoldedEdges:expanded.visibleEdgeIds})
  if(!copied.mutation)fail(copied.reason??'没有可复制的对象。')
  const {changes,edgeChanges,groupChanges}=copied.mutation!
  const fresh={nodes:changes.flatMap(c=>c.after?[c.after]:[]),edges:(edgeChanges??[]).flatMap(c=>c.after?[c.after]:[]),groups:(groupChanges??[]).flatMap(c=>c.after?[c.after]:[])}
  clipBudget(fresh)
  const rows=frozenCopy(fresh);checkedRows(rows,board.id)
  const captured=buildSelectionIndex(rows.nodes,rows.edges,rows.groups)
  const area=selectionBounds(captured,captured.selectable)
  if(!area)fail('选区中没有可复制的可见对象。')
  let deletion:SceneMutation|undefined,treeCount=0,crossingCount=0
  if(mode==='cut'){
    const removal=buildSelectionCommand(index,chosen,'delete',{confirmTree:true})
    if(!removal.mutation)fail(removal.reason??'没有可剪切的对象。')
    deletion=removal.mutation!
    const copiedEdges=new Set(copied.copiedEdgeIds)
    for(const c of deletion!.changes)if(c.before?.kind==='mind')treeCount++
    for(const c of deletion!.edgeChanges??[]){
      const e=c.before!
      if(!expanded.visibleEdgeIds.has(e.id)||expanded.lockedEdgeIds.has(e.id))fail('剪切会移除隐藏或锁定的关联连线，请先解除限制。')
      if(!copiedEdges.has(e.id))crossingCount++
    }
  }
  const plan=Object.freeze({board:Object.freeze({...board}),mode,treeCount,crossingCount,deletion})
  plans.set(plan,{rows,anchor:{x:(area!.left+area!.right)/2,y:(area!.top+area!.bottom)/2}})
  return plan
}
/** Acquire the complete local payload before a cut may run. No revocable URL
 * or source-only image ID is relied on after capture, even if deletion or
 * history pruning later removes the original asset. */
export async function captureObjectClipboard(plan:ObjectClipboardPlan,signal?:AbortSignal):Promise<ObjectClipboard>{
  const data=plans.get(plan)
  if(!data)fail('复制计划已失效，请重新选择对象。')
  signal?.throwIfAborted()
  const {loadAsset,verifyArchiveSnapshot}=await import('./storage.ts')
  const {rows,anchor}=data!,board=plan.board
  await verifyArchiveSnapshot(board)
  const assets:CanvasAsset[]=[]
  let bytes=0
  for(const id of referencedImages(rows)){
    signal?.throwIfAborted()
    const asset=checkedAsset(await loadAsset(id,board.id,board.lifecycle),board.id)
    if(asset.id!==id)fail('复制所需图片已失效，原件未改动。')
    bytes+=asset.blob.size+asset.preview.size
    if(bytes>ARCHIVE_LIMITS.totalBytes)tooLarge()
    assets.push(Object.freeze({...asset}))
  }
  // Verify again after all asynchronous asset reads; never publish a
  // clipboard from a different revision or restored/deleted lifecycle.
  await verifyArchiveSnapshot(board);signal?.throwIfAborted()
  const clip=Object.freeze({boardId:board.id,lifecycle:board.lifecycle,objectCount:rows.nodes.length+rows.edges.length+rows.groups.length})
  clips.set(clip,{rows,anchor,assets:Object.freeze(assets)})
  return clip
}
/** One atomic insertion plan. Relative world positions, graph references,
 * geometry, original/preview bytes and draw order are preserved. All IDs
 * are new, even after repeated paste or a purged cut-source asset. */
export function pasteObjectClipboard(clip:ObjectClipboard,index:SelectionIndex,board:Board,point:Point):{mutation:SceneMutation;selection:SelectionKey[]}{
  const data=clips.get(clip)
  if(!data||clip.boardId!==board.id||clip.lifecycle!==board.lifecycle||board.deletedAt!==undefined)unavailable()
  if(!pointOK(point.x,point.y))movedOut()
  const scope=index.scope,group=scope?index.groupMap.get(scope):undefined
  if(scope&&(!group||group.hidden||group.locked||group.boardId!==board.id))cannotSelect()
  if(scope&&data!.rows.groups.length)fail('当前位于组内，不能粘贴嵌套组。请退出组内编辑再粘贴。')
  const out=remapScene(data!.rows,board.id)
  const dx=point.x-data!.anchor.x,dy=point.y-data!.anchor.y
  let nz=-1,ez=-1
  for(const n of index.nodeMap.values()){if(n.boardId!==board.id)cannotSelect();nz=Math.max(nz,n.z)}
  for(const e of index.edgeMap.values()){if(e.boardId!==board.id)cannotSelect();ez=Math.max(ez,e.z??0)}
  const nodes=out.nodes.sort(orderNodes).map(n=>{
    const x=n.x+dx,y=n.y+dy
    if(!pointOK(x,y)||!Number.isSafeInteger(++nz))movedOut()
    return {...n,x,y,z:nz,...(scope&&(n.kind!=='mind'||n.parentId===null)?{groupId:scope}:{})}
  })
  const endpoint=(p:Endpoint):Endpoint=>{
    if(p.kind==='node')return {...p}
    const x=p.x+dx,y=p.y+dy
    if(!pointOK(x,y))movedOut()
    return {kind:'point',x,y}
  }
  const edges=out.edges.sort(orderEdges).map((e):CanvasEdge=>{
    if(!Number.isSafeInteger(++ez))movedOut()
    return {...e,z:ez,from:endpoint(e.from),to:endpoint(e.to),...(scope?{groupId:scope}:{})}
  })
  const groups=out.groups,assets=data!.assets.map(a=>{
    const id=out.assetIds.get(a.id)
    if(!id)fail('剪贴板的图片引用不完整，未新增任何对象。')
    return {...a,id:id!,boardId:board.id}
  })
  // Validate the resulting graph and groups against the current destination
  // before any durable command, including a paste into a valid existing group.
  checkedRows({nodes:[...index.nodeMap.values(),...nodes],edges:[...index.edgeMap.values(),...edges],groups:[...index.groupMap.values(),...groups]},board.id)
  const selected=buildSelectionIndex(nodes,edges,group?[group]:groups,scope)
  return {mutation:{changes:nodes.map(after=>({before:null,after})),edgeChanges:edges.map(after=>({before:null,after})),groupChanges:groups.map(after=>({before:null,after})),assets},
    selection:selected.selectable}
}
