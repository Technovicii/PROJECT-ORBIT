// Samples are world coordinates. The capture/gesture arbiter in input.ts owns pointer IDs.
import type { InkPoint } from './nodes'
import { localPoint,screenToWorld,type CanvasView, type Point } from './viewport'
export interface InkInput {
  finger():boolean
  start(point:InkPoint,pointerType:string):boolean
  sample(points:InkPoint[],end:boolean):void
  hover(point:Point|null):void
  cancel():void
}
type Rect=Pick<DOMRect,'left'|'top'|'width'|'height'>
export function inkPoint(e:PointerEvent,view:CanvasView,rect:Rect):InkPoint|null{
  const local=localPoint({x:e.clientX,y:e.clientY},rect),w=local&&screenToWorld(local,view,rect)
  return w?{...w,p:Number.isFinite(e.pressure)?e.pressure:.5}:null
}
export function inkSamples(e:PointerEvent,view:CanvasView,rect:Rect):InkPoint[] {
  let events:PointerEvent[]=[]
  if(e.type==='pointermove')try{events=e.getCoalescedEvents?.()??[]}catch{/* browser/device fallback */}
  const out:InkPoint[]=[]
  for(const sample of [...events,e]){
    const p=inkPoint(sample,view,rect),last=out.at(-1)
    if(p&&(!last||p.x!==last.x||p.y!==last.y||p.p!==last.p))out.push(p)
  }
  return out
}
