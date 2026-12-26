import { useMemo, useRef, useState } from 'react'
import type { CanvasSceneController } from './useCanvasScene'
import { hasTransform } from './nodeTransform'
import { rotatedResizeSnap } from './rotatedResizeSnap'
import { hitNode, bounds, resizeBox, type NodeBox, type ResizeHandle, type WorldBounds } from './nodeGeometry'
import { hitEdge } from './edgeGeometry'
import { edgeNodeIds, type CanvasEdge, type Endpoint } from './edges'
import type { CanvasNode } from './nodes'
import { buildSelectionIndex, marqueeSelection, selectionBounds, arrangeSelection, snapSelection, snapReferences, type SelectionKey } from './selectionGeometry'
import { buildSelectionCommand } from './selectionCommands'
import { shiftedBounds, type SelectionInput } from './selectionInteraction'
import type { CanvasView, Point } from './viewport'
import { layerMutation } from './layerMutation'

type Snap=ReturnType<typeof snapSelection>
type Index=ReturnType<typeof buildSelectionIndex>
type Move={index:Index; keys:SelectionKey[]; area:WorldBounds|null; refs:ReturnType<typeof snapReferences>;ids:Set<string>;edgeIds:Set<string>; memory?:Snap['memory']; reason?:string;rev:string}
type Options={scene:CanvasSceneController;sourceNodes:readonly CanvasNode[];scale:number;getView:()=>CanvasView;notice:(s:string)=>void;busy:()=>boolean;focus:()=>void;locate:(b:WorldBounds)=>void}
export function useCanvasSelection({scene,sourceNodes,scale,getView,notice,busy,focus,locate}:Options){
  const [scope,setScope]=useState<string|null>(null),[extra,setExtra]=useState<SelectionKey[]>([])
  const [panel,setPanel]=useState(false),[touch,setTouch]=useState(false),[smart,setSmart]=useState(true),[grid,setGrid]=useState(false)
  const [marquee,setMarquee]=useState<WorldBounds|null>(null),[guides,setGuides]=useState<Snap['guides']>([])
  const [move,setMove]=useState<{ids:Set<string>;edgeIds:Set<string>;d:Point}|null>(null)
  const [confirmation,setConfirmation]=useState<{keys:SelectionKey[];count:number;rev:string}|null>(null)
  const resizeMemory=useRef<Snap['memory']|undefined>(undefined)
  const groups=scene.groups
  const actualScope=scope&&groups.some(g=>g.id===scope)?scope:null
  const index=useMemo(()=>buildSelectionIndex(sourceNodes,scene.edges,groups,actualScope,scale),[sourceNodes,scene.edges,groups,actualScope,scale])
  const a=scene.selected?index.nodeKeys.get(scene.selected):scene.selectedEdge?index.edgeKeys.get(scene.selectedEdge):null
  const keys=useMemo(()=>[...new Set((extra.length?extra:a?[a]:[]).filter(k=>index.units.has(k)&&!index.units.get(k)?.locked))],[extra,a,index])
  const composite=keys.length>1||keys[0]?.startsWith('group:')
  function choose(next:SelectionKey[],raw?:string) {
    const n=next.length===1?next[0]:null
    setExtra(n&&!n.startsWith('group:')?[]:next)
    scene.setSelected(n?.startsWith('node:')?raw??n.slice(5):null)
    scene.setSelectedEdge(n?.startsWith('edge:')?n.slice(5):null)
  }
  const editableNodes=useMemo(()=>scene.nodes.filter(n=>index.editableNodeIds.has(n.id)&&!index.units.get(index.nodeKeys.get(n.id)!)?.locked),[scene.nodes,index])
  const editableEdges=useMemo(()=>scene.edges.filter(e=>index.editableEdgeIds.has(e.id)&&!index.units.get(index.edgeKeys.get(e.id)!)?.locked),[scene.edges,index])
  const visibleNodes=useMemo(()=>scene.nodes.filter(n=>index.visibleNodeIds.has(n.id)||n.id===scene.edit?.node.id),[scene.nodes,index,scene.edit?.node.id])
  const visibleEdges=useMemo(()=>scene.edges.filter(e=>index.visibleEdgeIds.has(e.id)),[scene.edges,index])
  function pickNode(id:string|null){
    if(!id){choose([]);return}
    // A newly inserted node has not reached the index yet.
    if(!scene.nodes.some(n=>n.id===id)){setExtra([]);scene.setSelected(id);scene.setSelectedEdge(null);return}
    const k=index.nodeKeys.get(id)
    if(k&&index.editableNodeIds.has(id)&&!index.units.get(k)?.locked)choose([k],id)
  }
  function pickEdge(id:string|null){
    if(!id){choose([]);return}
    const k=index.edgeKeys.get(id)??('edge:'+id as SelectionKey)
    if(!scene.edges.some(e=>e.id===id)||index.editableEdgeIds.has(id)&&!index.units.get(k)?.locked)choose([k])
  }
  function enterGroup(key:SelectionKey){
    if(!key.startsWith('group:'))return false
    choose([]);setScope(key.slice(6));focus();return true
  }
  function exitScope(){
    if(!actualScope)return false
    setScope(null);choose([`group:${actualScope}`]);focus();return true
  }
  function offsetEdges(edge:CanvasEdge,ids:Set<string>,d:Point):CanvasEdge{
    if(!ids.has(edge.id))return edge
    const offset=(pt:Endpoint):Endpoint=>pt.kind==='point'?{...pt,x:pt.x+d.x,y:pt.y+d.y}:pt
    return {...edge,from:offset(edge.from),to:offset(edge.to)}
  }
  const previewNodes=useMemo(()=>move?visibleNodes.map(n=>move.ids.has(n.id)?{...n,x:n.x+move.d.x,y:n.y+move.d.y}:n):visibleNodes,[move,visibleNodes])
  const previewEdges=useMemo(()=>move?visibleEdges.map(e=>offsetEdges(e,move.edgeIds,move.d)):visibleEdges,[move,visibleEdges])
  function beginMove(selected:readonly SelectionKey[]):Move {
    const ids=new Set<string>(),edgeIds=new Set<string>()
    for(const k of selected){const u=index.units.get(k);u?.nodeIds.forEach(id=>ids.add(id));u?.edgeIds.forEach(id=>edgeIds.add(id))}
    return {index,keys:[...selected],area:selectionBounds(index,selected),refs:snapReferences(index,selected),ids,edgeIds,rev:scene.state?.board.revision??''}
  }
  function runAction(action:string,chosen=keys,confirmTree=false){
    if(busy())return
    if(action==='enter'){if(chosen.length===1)enterGroup(chosen[0]);return}
    let plan:ReturnType<typeof buildSelectionCommand>
    if(action==='copy'||action==='group'||action==='ungroup'||action==='delete')
      plan=buildSelectionCommand(index,chosen,action,{confirmTree})
    else{
      const arranged=arrangeSelection(index,chosen,action as Parameters<typeof arrangeSelection>[2])
      if(arranged.reason){notice(arranged.reason);return}
      plan=buildSelectionCommand(index,chosen,'move',{offsets:arranged.offsets})
    }
    if(plan.confirmTreeCount&&!confirmTree){
      setConfirmation({keys:[...chosen],count:plan.confirmTreeCount,rev:scene.state?.board.revision??''});return
    }
    if(plan.reason){notice(plan.reason);return}
    if(plan.mutation)void scene.execute(plan.mutation).then(ok=>{if(ok){choose(plan.selection);focus()}})
  }
  function confirmDelete(){
    if(!confirmation)return
    const c=confirmation;setConfirmation(null)
    if(c.rev!==scene.state?.board.revision){notice('画布已变更，请重新选择并确认。');return}
    // busy() may include a modal guard; the command itself is still fenced by the scene session.
    const p=buildSelectionCommand(index,c.keys,'delete',{confirmTree:true})
    if(p.reason)notice(p.reason)
    else if(p.mutation)void scene.execute(p.mutation).then(ok=>{if(ok){choose([]);focus()}})
  }
  function nudge(d:Point){
    if(!keys.length||busy())return
    const p=buildSelectionCommand(index,keys,'move',{delta:d})
    if(p.reason)notice(p.reason)
    else if(p.mutation)void scene.execute(p.mutation)
  }
  const input:SelectionInput={
    keys:()=>keys,touchMode:()=>touch,
    doubleClick:(w,e)=>{
      const literal=e.target instanceof Element?e.target.closest<HTMLElement>('[data-canvas-edge-label]')?.dataset.canvasEdgeId:null
      const n=!literal?hitNode(visibleNodes,w,getView().scale):null
      const edge=n?null:literal?visibleEdges.find(item=>item.id===literal):hitEdge(visibleEdges,visibleNodes,w,getView().scale)
      const k=n?index.nodeKeys.get(n.id):edge?index.edgeKeys.get(edge.id):undefined
      if(n&&!index.editableNodeIds.has(n.id)||edge&&!index.editableEdgeIds.has(edge.id))return true
      return !!k&&enterGroup(k)
    },
    hit:(w,e)=>{
      const el=e.target instanceof Element?e.target:null,label=el?.closest<HTMLElement>('[data-canvas-edge-label]')?.dataset.canvasEdgeId
      const n=!label?hitNode(editableNodes,w,getView().scale,e.pointerType==='touch'):null
      if(n){
        const key=index.nodeKeys.get(n.id)
        if(!index.editableNodeIds.has(n.id)||!key||index.units.get(key)?.locked)return null
        return {key,branch:n.kind==='mind'&&!!n.parentId&&!key.startsWith('group:')}
      }
      const edge=label?editableEdges.find(v=>v.id===label):hitEdge(editableEdges,visibleNodes,w,getView().scale,e.pointerType==='touch')
      const key=edge&&index.edgeKeys.get(edge.id)
      return key&&edge&&index.editableEdgeIds.has(edge.id)&&!index.units.get(key)?.locked?{key}:null
    }, choose,marquee:r=>marqueeSelection(index,r).keys, beginMove,
    previewMove:(opaque,delta,alt)=>{
      const g=opaque as Move;if(!g.area)return delta
      if(g.reason===undefined)g.reason=buildSelectionCommand(g.index,g.keys,'move',{delta}).reason??''
      if(g.reason){notice(g.reason);return {x:0,y:0}}
      const hit=snapSelection(shiftedBounds(g.area,delta),g.refs,getView().scale,{alt,grid,smart,previous:g.memory})
      g.memory=hit.memory;setGuides(hit.guides)
      const d={x:delta.x+hit.dx,y:delta.y+hit.dy};setMove({ids:g.ids,edgeIds:g.edgeIds,d});return d
    },finishMove:(opaque,d)=>{
      const g=opaque as Move
      if(busy()||g.rev!==scene.state?.board.revision){notice('画布已变更，此次拖动未提交。');return}
      const p=buildSelectionCommand(g.index,g.keys,'move',{delta:d})
      if(p.reason)notice(p.reason)
      else if(p.mutation)void scene.execute(p.mutation)
    },previewBox:setMarquee,clear:()=>{setMarquee(null);setGuides([]);setMove(null);resizeMemory.current=undefined},
    snapResize:(n:CanvasNode,box:NodeBox,handle:ResizeHandle,alt,square)=>{
      const refs=snapReferences(index,keys)
      if(hasTransform(n)||n.kind==='stroke'){
        const result=rotatedResizeSnap(n,box,handle,square,refs,getView().scale,{alt,grid,smart,previous:resizeMemory.current})
        resizeMemory.current=result.memory;setGuides(result.guides);return result.box
      }
      const hit=snapSelection(bounds(box),refs,getView().scale,{alt,grid,smart,previous:resizeMemory.current,handle})
      resizeMemory.current=hit.memory;setGuides(hit.guides)
      if(!hit.dx&&!hit.dy)return box
      const dx=handle.endsWith('l')?box.x-n.x:handle.endsWith('r')?box.x+box.width-n.x-n.width:0
      const dy=handle.startsWith('t')?box.y-n.y:handle.startsWith('b')?box.y+box.height-n.y-n.height:0
      return resizeBox(n,handle,{x:dx+hit.dx,y:dy+hit.dy},square)
    }
  }
  function layerSelect(k:SelectionKey,add:boolean){
    if(busy())return
    const key=k.startsWith('node:')?index.nodeKeys.get(k.slice(5)):k.startsWith('edge:')?index.edgeKeys.get(k.slice(5)):k
    if(!key||!index.selectable.includes(key)){notice('此图层被隐藏、锁定或不在当前编辑范围，可定位或解除限制。');return}
    choose(add?(keys.includes(key)?keys.filter(v=>v!==key):[...keys,key]):[key])
  }
  function layerAction(k:SelectionKey,action:'rename'|'locate'|'hide'|'lock'|'up'|'down'|'front'|'back'|'insert',value?:string){
    if(busy())return
    if(action==='locate'){
      let area=index.units.get(k)?.bounds
      if(!area&&k.startsWith('node:')){const n=scene.nodes.find(n=>n.id===k.slice(5));if(n)area=bounds(n)}
      if(area)locate(area);else notice('此图层当前没有可定位的可见内容。')
      return
    }
    try{
      const m=layerMutation(scene.nodes,scene.edges,groups,k,action,value)
      if(m.changes.length||m.edgeChanges?.length||m.groupChanges?.length)void scene.execute(m).then(ok=>{if(ok&&(action==='hide'||action==='lock'))choose([])})
    }catch(e){notice(e instanceof Error?e.message:'图层操作未完成。')}
  }
  const reasons=useMemo(()=>{
    const result:Record<string,string>={}
    // The transient marquee/drag does not render a command bar. Do not build
    // capability previews for each sampled frame or allocate future copy IDs.
    if(marquee||move||!composite)return result
    if(actualScope||keys.some(k=>k.startsWith('group:')))result.group='不支持嵌套编组，请先退出组内编辑或解组。'
    else if(keys.length<2)result.group='请至少选择两个对象。'
    if(!keys.every(k=>k.startsWith('group:')))result.ungroup='仅选中编组时可解组。'
    const chosenNodes=new Set<string>(),chosenEdges=new Set<string>(),members=new Map<string,number>()
    for(const k of keys){const u=index.units.get(k);u?.nodeIds.forEach(id=>chosenNodes.add(id));u?.edgeIds.forEach(id=>chosenEdges.add(id));if(k.startsWith('group:'))members.set(k.slice(6),0)}
    let copies=chosenNodes.size
    const countMember=(id?:string)=>{if(id&&members.has(id))members.set(id,members.get(id)!+1)}
    for(const id of chosenNodes)countMember(index.nodeMap.get(id)?.groupId)
    for(const e of index.edgeMap.values()){
      const ends=edgeNodeIds(e)
      if(ends.every(id=>chosenNodes.has(id))&&(chosenEdges.has(e.id)||ends.length===2&&index.editableEdgeIds.has(e.id))){copies++;countMember(e.groupId)}
    }
    if(!copies)result.copy='绑定线需连同两端节点一起复制。'
    else if([...members.values()].some(n=>n<2))result.copy='跨选区绑定线不会复制，余下成员不足以组成独立编组。'
    for(const a of ['left','centerX','right','top','centerY','bottom','distributeX','distributeY'] as const){
      const r=arrangeSelection(index,keys,a);if(r.reason)result[a]=r.reason;else if(composite){const p=buildSelectionCommand(index,keys,'move',{offsets:r.offsets});if(p.reason)result[a]=p.reason}
    }
    if(composite){
      const check=buildSelectionCommand(index,keys,'delete')
      if(check.reason&&!check.confirmTreeCount)result.delete=check.reason
    }
    return result
  },[index,keys,composite,actualScope,marquee,move])
  const mindCount=useMemo(()=>{
    let count=0
    for(const k of keys)for(const id of index.units.get(k)?.nodeIds??[])if(index.nodeMap.get(id)?.kind==='mind')count++
    return count
  },[keys,index])
  const area=selectionBounds(index,keys)
  return {mindCount,scope:actualScope,exitScope,enterGroup,index,groups,keys,choose,composite,editableNodes,editableEdges,visibleNodes,visibleEdges,previewNodes,previewEdges,
    pickNode,pickEdge,input,marquee,guides,move,area:move&&area?shiftedBounds(area,move.d):area,panel,setPanel,touch,setTouch,smart,setSmart,grid,setGrid,
    runAction,nudge,layerSelect,layerAction,reasons,confirmation,confirmDelete,cancelDelete:()=>{setConfirmation(null);focus()}}
}
