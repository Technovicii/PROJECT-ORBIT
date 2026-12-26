import {resizeStrokeBox} from './inkEdit.ts'
import {resizeBox, type ResizeHandle} from './nodeGeometry.ts'
import type {CanvasNode,NodeBox} from './nodes.ts'
import type {Point} from './viewport.ts'
import {localToWorld,nodeMatrix} from './nodeTransform.ts'
import {snapSelection,type SnapOptions,type SnapGuide} from './selectionSnap.ts'
import type {SelectionUnit} from './selectionGeometry.ts'
const grip=(n:CanvasNode,h:ResizeHandle)=>localToWorld(n,{
  x:h.endsWith('l')?0:h.endsWith('r')?n.width:n.width/2,
  y:h.startsWith('t')?0:h.startsWith('b')?n.height:n.height/2,
})
/** At a rotated/reflected handle, snap the *displayed* grip rather than an
 * unrotated bounding corner. On constrained resizes only publish guides the
 * resulting grip actually satisfies, keeping the opposite point fixed. */
export function rotatedResizeSnap(n:CanvasNode,raw:NodeBox,handle:ResizeHandle,square:boolean,refs:SelectionUnit[],scale:number,options:SnapOptions){
  const shape={...n,...raw},a=grip(n,handle),p=grip(shape,handle),dx=p.x-a.x,dy=p.y-a.y
  const hit=snapSelection({left:p.x,right:p.x,top:p.y,bottom:p.y},refs,scale,{...options,handle:'br'})
  const candidates:Point[]=[{x:hit.dx,y:hit.dy}], [m,b,c,d]=nodeMatrix(n)
  const x=handle.endsWith('l')?-1:handle.endsWith('r')?1:0, y=handle.startsWith('t')?-1:handle.startsWith('b')?1:0
  if(!x||!y||square||n.kind==='image'){
    const squareShape=square&&n.kind!=='stroke',vx=x*(squareShape?1:shape.width),vy=y*(squareShape?1:shape.height),ux=m*vx+c*vy,uy=b*vx+d*vy
    if(Math.abs(ux)>1e-7)candidates.push({x:hit.dx,y:hit.dx*uy/ux})
    if(Math.abs(uy)>1e-7)candidates.push({x:hit.dy*ux/uy,y:hit.dy})
  }
  let box=raw,guides:SnapGuide[]=[],best=Infinity
  for(const q of candidates){
    const distance=Math.hypot(q.x,q.y)
    if(distance*scale>15)continue
    const delta={x:dx+q.x,y:dy+q.y},next=n.kind==='stroke'?resizeStrokeBox(n,handle,delta,square):resizeBox(n,handle,delta,square),end=grip({...n,...next},handle)
    const reached=hit.guides.filter(g=>Math.abs(end[g.axis]-g.value)*scale<1e-5)
    if(reached.length&&(reached.length>guides.length||reached.length===guides.length&&distance<best)){
      box=next;guides=reached;best=distance
    }
  }
  const memory={...hit.memory}
  for(const axis of ['x','y'] as const)if(!guides.some(g=>g.axis===axis))delete memory[axis]
  return {box,guides,memory}
}
