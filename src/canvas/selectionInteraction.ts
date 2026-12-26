import { localPoint, panBy, screenToWorld, type CanvasView, type Point, type Size } from './viewport'
import { bounds, type NodeBox, type ResizeHandle, type WorldBounds } from './nodeGeometry'
import type { CanvasNode } from './nodes'
import type { SelectionKey } from './selectionGeometry'

export interface SelectionHit { key:SelectionKey; branch?:boolean }
export interface SelectionInput {
  keys():readonly SelectionKey[]
  touchMode():boolean
  hit(world:Point, e:PointerEvent):SelectionHit|null
  doubleClick(world:Point,e:MouseEvent):boolean
  choose(keys:SelectionKey[]):void
  marquee(area:WorldBounds):SelectionKey[]
  beginMove(keys:SelectionKey[]):unknown
  previewMove(start:unknown, delta:Point, alt:boolean):Point
  finishMove(start:unknown, delta:Point):void
  previewBox(box:WorldBounds|null):void
  clear():void
  snapResize?(node:CanvasNode,box:NodeBox,handle:ResizeHandle,alt:boolean,square:boolean):NodeBox
}
interface Live {
  kind:'marquee'|'move'|'tap'|'touchpan'; start:Point; local:Point; latest:Point; previous:Point
  prior:SelectionKey[]; keys:SelectionKey[]; append:boolean; coarse:boolean; dragged:boolean
  pending:unknown; delta:Point; alt:boolean; initialView:CanvasView; autoPanned:boolean; moveKeys:SelectionKey[]
}
export const orderedBox=(a:Point,b:Point):WorldBounds=>({left:Math.min(a.x,b.x),top:Math.min(a.y,b.y),right:Math.max(a.x,b.x),bottom:Math.max(a.y,b.y)})
export function selectionController(surface:HTMLElement, adapter:()=>SelectionInput|undefined, view:()=>CanvasView,
  change:(v:CanvasView)=>void, active:(v:boolean)=>void) {
  let live:Live|null=null,frame=0, movedFrame=false
  function rect(){return surface.getBoundingClientRect()}
  function step(auto:boolean){
    const g=live,a=adapter();if(!g||!a||!g.dragged)return
    const size=rect()
    if(auto && (g.kind==='marquee'||g.kind==='move')){
      const edge=(n:number,max:number)=>n<22?Math.min(12,(22-n)*.45):n>max-22?-Math.min(12,(n-max+22)*.45):0
      const dx=edge(g.latest.x,size.width),dy=edge(g.latest.y,size.height)
      if(dx||dy){g.autoPanned=true;change(panBy(view(),{x:dx,y:dy}));movedFrame=true}
    }
    const w=screenToWorld(g.latest,view(),size);if(!w)return
    if(g.kind==='marquee'){
      const r=orderedBox(g.start,w);a.previewBox(r)
      a.choose([...new Set([...(g.append?g.prior:[]),...a.marquee(r)])])
    }else if(g.kind==='move')g.delta=a.previewMove(g.pending,{x:w.x-g.start.x,y:w.y-g.start.y},g.alt)
  }
  const paint=()=>{frame=0;movedFrame=false;step(true);if(movedFrame&&live)frame=requestAnimationFrame(paint)}
  function start(e:PointerEvent, local:Point, v:CanvasView, size:Size, forceHand:boolean) {
    const a=adapter(),w=screenToWorld(local,v,size)
    if(!a||!w||forceHand)return false
    const el=e.target instanceof Element?e.target:null
    if(el?.closest('[data-canvas-resize],[data-canvas-edge-endpoint],[data-canvas-anchor],[data-canvas-tree-edge-id],[data-canvas-tree-hit-id]'))return false
    const hit=a.hit(w,e),coarse=e.pointerType==='touch',append=e.shiftKey||coarse&&a.touchMode()
    const prior=[...a.keys()]
    if(hit?.branch&&!append&&prior.length<=1&&!coarse)return false // Keep V3 reparenting for an individual branch.
    let keys:SelectionKey[]=[],kind:Live['kind']='marquee'
    if(hit){
      keys=append?(prior.includes(hit.key)?prior.filter(k=>k!==hit.key):[...prior,hit.key]):prior.includes(hit.key)?prior:[hit.key]
      kind=append?'tap':'move'
    }
    if(coarse&&!a.touchMode())kind='touchpan'
    const moveKeys=hit&&prior.includes(hit.key)?prior:keys
    live={initialView:{...v},autoPanned:false,moveKeys,kind,start:w,local,latest:local,previous:local,prior,keys,append,coarse,dragged:false,pending:null,delta:{x:0,y:0},alt:e.altKey}
    if(kind==='move'){live.pending=a.beginMove(keys);a.choose(keys)}
    else if(kind==='tap'&&hit){
      // A tap toggles membership on release. Dragging an already-selected
      // member instead translates the existing selection (touch or Shift).
      live.pending=a.beginMove(moveKeys)
    }
    active(true)
    return true
  }
  function move(e:PointerEvent) {
    const g=live;if(!g)return
    const p=localPoint({x:e.clientX,y:e.clientY},rect());if(!p)return
    g.latest=p;g.alt=e.altKey
    g.dragged ||= Math.hypot(p.x-g.local.x,p.y-g.local.y)>=(g.coarse?7:4)
    if(!g.dragged)return
    if(g.kind==='tap'){g.kind='move';adapter()?.choose([...g.moveKeys])}
    if(g.kind==='touchpan'){change(panBy(view(),{x:p.x-g.previous.x,y:p.y-g.previous.y}));g.previous=p;return}
    if(!frame)frame=requestAnimationFrame(paint)
  }
  function end(cancel:boolean,e?:PointerEvent){
    const g=live,a=adapter();if(!g||!a)return false
    if(e)move(e)
    if(frame){cancelAnimationFrame(frame);frame=0}
    if(!cancel)step(false)
    live=null;active(false);a.clear()
    if(cancel){if(g.autoPanned)change(g.initialView);a.choose(g.prior)}
    else if(g.kind==='tap')a.choose(g.keys)
    else if(g.kind==='move'&&g.dragged&&g.pending&&(g.delta.x||g.delta.y))a.finishMove(g.pending,g.delta)
    else if(!g.dragged&&(g.kind==='marquee'||g.kind==='touchpan'))a.choose(g.kind==='touchpan'?g.keys:g.append?g.prior:[])
    return g.dragged
  }
  return {start,move,finish:(e:PointerEvent)=>end(false,e),cancel:()=>end(true),active:()=>!!live}
}
export const shiftedBounds=(b:WorldBounds,p:Point):WorldBounds=>({left:b.left+p.x,top:b.top+p.y,right:b.right+p.x,bottom:b.bottom+p.y})
export { bounds }
