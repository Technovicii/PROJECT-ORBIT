import type { CanvasNode } from './nodes.ts'
import { bounds, nodeHit, outlinePoints, type WorldBounds } from './nodeGeometry.ts'
import type { Point } from './viewport.ts'
import {hasTransform, boxCorners, localToWorld} from './nodeTransform.ts'
import {geometryPolyline} from './preciseGeometry.ts'
import {customMindAppearance,outlineShape,outlinePolyline} from './outline.ts'
import { inkIntersectsBox } from './inkGeometry.ts'

export function boxesIntersect(a: WorldBounds, b: WorldBounds) {
  return a.left <= b.right && a.right >= b.left && a.top <= b.bottom && a.bottom >= b.top
}
export function unionBounds(a: WorldBounds, b: WorldBounds): WorldBounds {
  return { left: Math.min(a.left,b.left), right: Math.max(a.right,b.right),
    top: Math.min(a.top,b.top), bottom: Math.max(a.bottom,b.bottom) }
}
export function growBounds(b: WorldBounds, size: number): WorldBounds {
  return { left:b.left-size, right:b.right+size, top:b.top-size, bottom:b.bottom+size }
}
const corners = (r: WorldBounds): Point[] => [
  {x:r.left,y:r.top}, {x:r.right,y:r.top}, {x:r.right,y:r.bottom}, {x:r.left,y:r.bottom},
]
const clamp=(n:number,lo:number,hi:number)=>Math.min(hi,Math.max(lo,n))
const pointBoxDistance=(p:Point,b:WorldBounds)=>Math.hypot(
  p.x-clamp(p.x,b.left,b.right),p.y-clamp(p.y,b.top,b.bottom))
function pointSegmentDistance(p:Point,a:Point,b:Point) {
  const x=b.x-a.x,y=b.y-a.y,len=x*x+y*y
  const t=len?clamp(((p.x-a.x)*x+(p.y-a.y)*y)/len,0,1):0
  return Math.hypot(p.x-a.x-t*x,p.y-a.y-t*y)
}
/** Slab clipping against a closed rectangle, including degenerate/lasso-point rectangles. */
function clipSegment(a:Point,b:Point,r:WorldBounds) {
  let min=0,max=1
  for(const [start,delta,lo,hi] of [[a.x,b.x-a.x,r.left,r.right],[a.y,b.y-a.y,r.top,r.bottom]]){
    if(delta===0){if(start<lo||start>hi)return false;continue}
    let t1=(lo-start)/delta,t2=(hi-start)/delta
    if(t1>t2)[t1,t2]=[t2,t1]
    min=Math.max(min,t1);max=Math.min(max,t2)
    if(min>max)return false
  }
  return true
}
export function segmentHitsBox(a:Point,b:Point,r:WorldBounds,radius=0) {
  if(!boxesIntersect(growBounds(r,radius),{left:Math.min(a.x,b.x),right:Math.max(a.x,b.x),
    top:Math.min(a.y,b.y),bottom:Math.max(a.y,b.y)}))return false
  if(clipSegment(a,b,r))return true
  if(radius<=0)return false
  return pointBoxDistance(a,r)<=radius||pointBoxDistance(b,r)<=radius||
    corners(r).some(p=>pointSegmentDistance(p,a,b)<=radius)
}
export function nodeHitsBox(n:CanvasNode,r:WorldBounds):boolean {
  if(n.kind==='geometry'){
    const stroke=n.strokeWidth/2
    return n.opacity>0&&pathHitsBox(geometryPolyline(n,growBounds(r,stroke),.05),r,stroke)
  }
  if(n.kind==='mind'&&customMindAppearance(n)){
    const stroke=(n.strokeWidth??1)/2
    if(!boxesIntersect(growBounds(bounds(n),stroke),r))return false
    if(corners(r).some(p=>nodeHit(n,p)))return true
    const ps=outlinePolyline(outlineShape(n),n.width,n.height).map(p=>localToWorld(n,p))
    return ps.some((p,i)=>segmentHitsBox(p,ps[(i+1)%ps.length],r,stroke))
  }
  if(n.kind!=='stroke' && hasTransform(n)){
    const shape=n.kind==='shape',stroke=shape&&n.stroke!=='transparent'?n.strokeWidth/2:0
    if(!boxesIntersect(growBounds(bounds(n),stroke),r))return false
    if((!shape||n.fill!=='transparent')&&corners(r).some(p=>nodeHit(n,p)))return true
    if(shape&&n.fill==='transparent'&&!stroke)return false
    let ps:Point[]
    if(shape&&n.shape==='ellipse'){
      // Centreline sagitta < .05 world units, even for a 100k bounding box
      // (the maximum zoom is 4×). Fixed 96-gon edges miss large rotated ovals.
      const steps=Math.max(32,Math.ceil(2*Math.PI*Math.sqrt(Math.max(n.width,n.height)/(.05*16))))
      ps=Array.from({length:steps},(_,i)=>{const a=i*2*Math.PI/steps;return localToWorld(n,{x:n.width*(1+Math.cos(a))/2,y:n.height*(1+Math.sin(a))/2})})
    }else ps=shape?outlinePoints({...n,x:0,y:0}).map(p=>localToWorld(n,p)):boxCorners(n)
    return ps.some((p,i)=>segmentHitsBox(p,ps[(i+1)%ps.length],r,stroke))
  }
  if(n.kind==='stroke')return boxesIntersect(bounds(n),r)&&inkIntersectsBox(n,r)
  if(n.kind!=='shape')return boxesIntersect(bounds(n),r)
  const solid=n.fill!=='transparent', stroke=n.stroke!=='transparent'?n.strokeWidth/2:0
  if(!solid&&!stroke||!boxesIntersect(growBounds(bounds(n),stroke),r))return false
  const pts=corners(r)
  if(n.shape==='ellipse') {
    const a=n.width/2,b=n.height/2,x=n.x+a,y=n.y+b
    const normalized=(u:number,v:number)=>((u-x)/a)**2+((v-y)/b)**2
    // The min and max quadratic over this rectangle tell us if it crosses
    // the mathematical perimeter without approximating large ellipses by chords.
    const min=normalized(clamp(x,r.left,r.right),clamp(y,r.top,r.bottom))
    if(min<=1&&(solid||pts.some(p=>normalized(p.x,p.y)>=1)))return true
    if(!stroke)return false
    return pts.some(p=>nodeHit(n,p))||[
      {x:x-a,y},{x:x+a,y},{x,y:y-b},{x,y:y+b},
    ].some(p=>pointBoxDistance(p,r)<=stroke)
  }
  if(solid&&pts.some(p=>nodeHit(n,p)))return true
  const outline=outlinePoints(n)
  return outline.some((p,i)=>segmentHitsBox(p,outline[(i+1)%outline.length],r,stroke))
}
export function pathHitsBox(points:readonly Point[],r:WorldBounds,radius:number) {
  if(points.length===1)return pointBoxDistance(points[0],r)<=radius
  for(let i=1;i<points.length;i++)if(segmentHitsBox(points[i-1],points[i],r,radius))return true
  return false
}
