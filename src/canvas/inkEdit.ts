import { checkedNode, maxNodeCoordinate, maxNodeSize, type InkBrush, type InkPoint, type NodeBox, type StrokeNode } from './nodes.ts'
import { frameInk, smoothInkPaths } from './inkGeometry.ts'
import { nodeMatrix, reframeLocal } from './nodeTransform.ts'
import type { ResizeHandle } from './nodeGeometry.ts'
import type { Point } from './viewport.ts'

export type StrokeStylePatch=Partial<Pick<InkBrush,'color'|'width'|'opacity'|'smoothing'|'kind'>>
export type StrokeResizeOptions={scaleWidth?:boolean}
const finiteBox=(b:NodeBox)=>[b.x,b.y,b.width,b.height].every(Number.isFinite)&&
  Math.abs(b.x)<=maxNodeCoordinate&&Math.abs(b.y)<=maxNodeCoordinate&&b.width>0&&b.height>0&&b.width<=maxNodeSize&&b.height<=maxNodeSize
function valid(n:StrokeNode):boolean{
  try{checkedNode(n,n.boardId);return true}catch{return false}
}
const localShift=(paths:InkPoint[][],x:number,y:number)=>!x&&!y?paths:paths.map(part=>part.map(q=>({...q,x:q.x-x,y:q.y-y})))
/** Keep the candidate intrinsic frame if both pressure envelopes fit. If
 * wider ink or a changed curve extends beyond it, expand only necessary sides
 * and rebase both path arrays together about the same world material points. */
function containStroke(n:StrokeNode):StrokeNode|null{
  if(valid(n))return n
  const frame=frameInk(n.paths,n.brush,n.basePaths)
  if(!frame)return null
  const x=Math.min(0,frame.x),y=Math.min(0,frame.y)
  const box={x,y,width:Math.max(n.width,frame.x+frame.width)-x,height:Math.max(n.height,frame.y+frame.height)-y}
  const result:StrokeNode={...n,...reframeLocal(n,box),paths:localShift(n.paths,x,y)}
  if(n.basePaths!==undefined)result.basePaths=localShift(n.basePaths,x,y)
  return valid(result)?result:null
}
const allowed=new Set(['kind','color','width','opacity','smoothing'])
/** No pressure points/settings, brush version or random seed may be replaced
 * by an appearance command. Old rows lazily establish a baseline only when
 * smoothing is explicitly changed. Invalid/oversized edits do not mutate. */
export function editStrokeBrush(n:StrokeNode,patch:StrokeStylePatch):StrokeNode|null{
  const entries=Object.entries(patch)
  if(entries.some(([k])=>!allowed.has(k)))return null
  const brush={...n.brush,...Object.fromEntries(entries.filter(([,v])=>v!==undefined))} as InkBrush
  if(!['pen','pencil','highlighter'].includes(brush.kind)||!/^#[\da-f]{6}$/i.test(brush.color)||
    !Number.isFinite(brush.width)||brush.width<.25||brush.width>128||
    !Number.isFinite(brush.opacity)||brush.opacity<0||brush.opacity>1||
    !Number.isFinite(brush.smoothing)||brush.smoothing<0||brush.smoothing>1)return null
  if(entries.every(([k,v])=>v===undefined||n.brush[k as keyof InkBrush]===v))return n
  const result:StrokeNode={...n,brush}
  if(n.brush.smoothing!==brush.smoothing){
    const base=n.basePaths??n.paths
    result.basePaths=base
    result.paths=smoothInkPaths(base,brush.smoothing)
  }
  return containStroke(result)
}
/** Intrinsic target frame (not a world AABB), retaining its original
 * rotation/reflection. Scale both corresponding arrays affinely exactly once.
 * Stroke width is independent by default; explicit anisotropic width scaling
 * uses the geometric-mean factor (uniform scaling uses the exact factor). */
export function resizeStroke(n:StrokeNode,target:NodeBox,options:StrokeResizeOptions={}):StrokeNode|null{
  if(!finiteBox(target))return null
  if(target.x===n.x&&target.y===n.y&&target.width===n.width&&target.height===n.height)return n
  const sx=target.width/n.width,sy=target.height/n.height
  const width=options.scaleWidth?n.brush.width*Math.sqrt(sx*sy):n.brush.width
  // Width scaling outside the model limits is invalid, not silently clamped.
  if(!Number.isFinite(width)||width<.25-1e-10||width>128+1e-10)return null
  const brush=width===n.brush.width?n.brush:{...n.brush,width:Math.min(128,Math.max(.25,width))}
  const mapped=(paths:InkPoint[][])=>paths.map(part=>part.map(q=>({x:q.x*sx,y:q.y*sy,p:q.p})))
  const paths=mapped(n.paths),basePaths=n.basePaths&&n.basePaths!==n.paths?mapped(n.basePaths):paths
  return containStroke({...n,x:target.x,y:target.y,width:target.width,height:target.height,paths,basePaths,brush})
}
const clamp=(v:number,min:number,max:number)=>Math.min(max,Math.max(min,v))
/** Map the world handle drag into intrinsic axes. Uniform scaling preserves
 * the opposite corner/side centre and the local aspect ratio even at a
 * reflected/rotated grip. Incompatible world bounds are rejected on apply. */
export function resizeStrokeBox(n:StrokeNode,handle:ResizeHandle,delta:Point,uniform=true):NodeBox{
  const [a,b,c,d]=nodeMatrix(n),dx=a*delta.x+b*delta.y,dy=c*delta.x+d*delta.y
  const left=handle.endsWith('l'),right=handle.endsWith('r'),top=handle.startsWith('t'),bottom=handle.startsWith('b')
  const dw=(left?-dx:right?dx:0),dh=(top?-dy:bottom?dy:0),minW=Math.min(.25,n.width),minH=Math.min(.25,n.height)
  let w=clamp(n.width+dw,minW,maxNodeSize),h=clamp(n.height+dh,minH,maxNodeSize)
  if(uniform){
    const fx=(n.width+dw)/n.width,fy=(n.height+dh)/n.height
    const f=left||right?(top||bottom)&&Math.abs(fy-1)>Math.abs(fx-1)?fy:fx:fy
    const scale=clamp(f,Math.max(minW/n.width,minH/n.height),Math.min(maxNodeSize/n.width,maxNodeSize/n.height))
    w=n.width*scale;h=n.height*scale
  }
  return reframeLocal(n,{x:left?n.width-w:right?0:(n.width-w)/2,y:top?n.height-h:bottom?0:(n.height-h)/2,width:w,height:h})
}
