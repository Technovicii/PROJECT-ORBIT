import type { ElementInput } from './elementInteraction'
import type { CanvasEdge, Endpoint } from './edges'
import { edgeGeometry, hitEdge, nearestPort, sameEndpoint, snapEndpoint, validEdgePlacement } from './edgeGeometry'
import type { Side } from './edgeGeometry'
import { hitNode } from './nodeGeometry'
import { screenToWorld } from './viewport'
import type { Point, Size, CanvasView } from './viewport'

export type EdgeGesture=
  |{type:'create';from:Endpoint;to:Endpoint}
  |{type:'reattach';edge:CanvasEdge;side:'from'|'to';endpoint:Endpoint}
export type EdgePreview={from:Endpoint;to:Endpoint;edge?:CanvasEdge;snapNodeId?:string|null}
type Live={
  mode:'create'|'reattach';fixed:Endpoint;side:'from'|'to';edge?:CanvasEdge;origin:Point;threshold:number;
  second:boolean;dragged:boolean;target?:Endpoint
}
const attr=(e:Event,selector:string,key:string)=>e.target instanceof Element?e.target.closest<HTMLElement>(selector)?.dataset[key]:undefined

export function edgeController(adapter:()=>ElementInput|undefined,indicate:(active:boolean,preview:EdgePreview|null,hoverNodeId:string|null)=>void){
  let live:Live|null=null,pending:Endpoint|null=null,preview:EdgePreview|null=null,hover:string|null=null
  const emit=()=>indicate(!!live||!!pending,preview,hover)
  function clear(){live=null;pending=null;preview=null;hover=null;emit()}
  function explicit(e:Event,a:ElementInput):Endpoint|null{
    const anchor=attr(e,'[data-canvas-anchor]','canvasAnchor') as Side|undefined
    const id=attr(e,'[data-canvas-anchor]','canvasNodeId')
    if(anchor&&id&&['top','right','bottom','left'].includes(anchor)&&a.nodes().some(n=>n.id===id))return {kind:'node',nodeId:id,anchor}
    return null
  }
  function edgeAt(e:Event,p:Point,a:ElementInput,v:CanvasView,touch=false){
    const list=a.edges?.()??[]
    const id=attr(e,'[data-canvas-edge-id]','canvasEdgeId')??attr(e,'[data-canvas-edge-hit-id]','canvasEdgeHitId')
    return (id&&list.find(x=>x.id===id))||hitEdge(list,a.nodes(),p,v.scale,touch)
  }
  function start(e:PointerEvent,local:Point,v:CanvasView,size:Size,forceHand:boolean){
    const a=adapter(),p=screenToWorld(local,v,size)
    if(!a?.edges||!p||forceHand||a.getTool()==='hand'){if(pending)clear();return 'none'}
    if(a.canStart?.()===false)return 'ignore'
    const touch=e.pointerType==='touch',domAnchor=explicit(e,a)
    // A coarse pointer can land inside overlapping 44px DOM hitboxes even
    // exactly at a different port's center. In line mode or the second tap,
    // give distance precedence; selection-mode offset handles stay explicit.
    const startAnchor=(a.getTool()==='line'||pending)?
      nearestPort(a.nodes(),p,v.scale,touch?(domAnchor?31:22):12)?.endpoint??domAnchor:domAnchor
    const side=attr(e,'[data-canvas-edge-endpoint]','canvasEdgeEndpoint')
    const edgeId=attr(e,'[data-canvas-edge-endpoint]','canvasEdgeId')
    const edge=(side==='from'||side==='to')?a.edges().find(x=>x.id===edgeId):undefined
    if(edge&&(side==='from'||side==='to')&&a.getTool()==='select'&&!pending){
      live={mode:'reattach',side,edge,fixed:edge[side==='from'?'to':'from'],origin:local,threshold:touch?7:4,second:false,dragged:false,target:edge[side]}
      a.onSelectEdge?.(edge.id);emit();return 'edge'
    }
    if(pending||startAnchor||a.getTool()==='line'){
      const fixed=pending??startAnchor??snapEndpoint(a.nodes(),p,v.scale,touch).endpoint
      live={mode:'create',side:'to',fixed,origin:local,threshold:touch?7:4,second:!!pending,dragged:false}
      const target=pending?(startAnchor??snapEndpoint(a.nodes(),p,v.scale,touch).endpoint):fixed
      live.target=target
      preview={from:fixed,to:target,snapNodeId:target.kind==='node'?target.nodeId:null};emit();return 'edge'
    }
    if(a.getTool()==='select'&&(attr(e,'[data-canvas-tree-edge-id]','canvasTreeEdgeId')||attr(e,'[data-canvas-tree-hit-id]','canvasTreeHitId'))){
      a.onEdgeError?.('思维导图树边由父子层级生成。请通过节点移动或调整层级。');return 'selectedEdge'
    }
    if(a.getTool()==='select'&&(attr(e,'[data-canvas-edge-label]','canvasEdgeId')||!hitNode(a.nodes(),p,v.scale,touch))){
      const hit=edgeAt(e,p,a,v,touch)
      if(hit){a.onSelectEdge?.(hit.id);return 'selectedEdge'}
    }
    return 'none'
  }
  function move(e:PointerEvent,local:Point,v:CanvasView,size:Size){
    const a=adapter(),p=screenToWorld(local,v,size);if(!a?.edges||!p)return
    if(live||pending){
      if(live)live.dragged ||= Math.hypot(local.x-live.origin.x,local.y-live.origin.y)>=live.threshold
      const fixed=live?.fixed??pending!
      const explicitTarget=explicit(e,a)
      const touch=e.pointerType==='touch'
      const geometric=snapEndpoint(a.nodes(),p,v.scale,touch,live?.target??preview?.to)
      const nearest=explicitTarget&&nearestPort(a.nodes(),p,v.scale,touch?31:12)
      const winner=nearest?.endpoint??explicitTarget
      const target=winner?.kind==='node'?{endpoint:winner,nodeId:winner.nodeId}:geometric
      if(live)live.target=target.endpoint
      preview=live?.side==='from'?{from:target.endpoint,to:fixed,edge:live.edge,snapNodeId:target.nodeId}:{from:fixed,to:target.endpoint,edge:live?.edge,snapNodeId:target.nodeId}
      emit()
    }else{
      const next=a.getTool()==='select'||a.getTool()==='line'?attr(e,'[data-canvas-anchor]','canvasNodeId')??hitNode(a.nodes(),p,v.scale,e.pointerType==='touch')?.id??null:null
      if(next!==hover){hover=next;emit()}
    }
  }
  function finish(e:PointerEvent,local:Point,v:CanvasView,size:Size){
    const a=adapter();if(!a||!live)return false
    // A stationary tap uses the endpoint identified at pointerdown, before
    // pointer capture changed the event target to the surface.
    if(live.dragged||Math.hypot(local.x-live.origin.x,local.y-live.origin.y)>=live.threshold)move(e,local,v,size)
    const action=live,target=live.target
    if(action.mode==='create'&&!action.dragged&&!action.second){
      pending=action.fixed;live=null;preview={from:pending,to:pending,snapNodeId:pending.kind==='node'?pending.nodeId:null};emit();return false
    }
    clear()
    if(!target||action.mode==='reattach'&&!action.dragged)return action.dragged
    const from=action.side==='from'?target:action.fixed,to=action.side==='to'?target:action.fixed
    if(!validEdgePlacement(from,to,a.nodes(),v.scale)){a.onEdgeError?.('连线不能自连或长度为零，请选择不同端点。');return action.dragged}
    if(action.mode==='reattach'&&action.edge){
      if(!sameEndpoint(action.edge[action.side],target))a.commitEdge?.({type:'reattach',edge:action.edge,side:action.side,endpoint:target})
    }else a.commitEdge?.({type:'create',from,to})
    return action.dragged
  }
  function doubleClick(e:Event,local:Point,v:CanvasView,size:Size){
    const a=adapter(),p=screenToWorld(local,v,size)
    if(!a?.edges||!p||a.getTool()!=='select'||a.canStart?.()===false)return false
    const literal=attr(e,'[data-canvas-edge-label]','canvasEdgeId')
    if(!literal&&hitNode(a.nodes(),p,v.scale))return false
    const hit=edgeAt(e,p,a,v);if(!hit)return false
    a.onSelectEdge?.(hit.id);a.editEdge?.(hit.id);return true
  }
  function menu(e:Event,local:Point,v:CanvasView,size:Size){
    const a=adapter(),p=screenToWorld(local,v,size)
    if(!a?.edges||!p||hitNode(a.nodes(),p,v.scale))return false
    const hit=edgeAt(e,p,a,v);if(!hit)return false
    a.onSelectEdge?.(hit.id);a.edgeContextMenu?.(hit.id,local);return true
  }
  function leave(){if(!live&&!pending&&hover){hover=null;emit()}}
  function focusLabel(id:string){
    const a=adapter(),edge=a?.edges?.().find(e=>e.id===id)
    if(a&&edge&&edgeGeometry(edge,a.nodes()))a.onSelectEdge?.(id)
  }
  return {start,move,finish,cancel:clear,active:()=>!!live||!!pending,doubleClick,menu,leave,focusLabel}
}
