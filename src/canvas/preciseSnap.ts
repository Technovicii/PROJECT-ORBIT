import type { CanvasNode } from './nodes.ts'
import type { Point } from './viewport.ts'
import { geometryControlPoints, throughArc } from './preciseGeometry.ts'
import { localToWorld } from './nodeTransform.ts'
import {customMindAppearance,outlineShape,outlinePolyline,outlinePorts} from './outline.ts'

export type PrecisionMark={id:string;point:Point;label:string}
type Options={origin?:Point;shift?:boolean;alt?:boolean;enabled?:boolean;previous?:string;exclude?:string;numeric?:Point}
export const constrainDirection=(p:Point,origin:Point)=>{
  const dx=p.x-origin.x,dy=p.y-origin.y,len=Math.hypot(dx,dy),r=Math.round(Math.atan2(dy,dx)/(Math.PI/4))*Math.PI/4
  return {x:origin.x+Math.cos(r)*len,y:origin.y+Math.sin(r)*len}
}
const center=(a:Point,b:Point)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2})
export function snapPoints(n:CanvasNode):PrecisionMark[]{
  const marks:PrecisionMark[]=[]
  const add=(point:Point,label:string)=>marks.push({point,label,id:n.id+':'+marks.length})
  if(n.kind==='geometry'){
    const ps=geometryControlPoints(n),k=n.geometryKind
    if(k==='circle'){add(ps[0],'圆心');add(ps[1],'半径端点')}
    else if(k==='ellipse'){add(center(ps[0],ps[1]),'中心');add(ps[0],'角点');add(ps[1],'角点')}
    else if(k==='arc'){
      add(ps[0],'端点');add(ps[2],'端点');add(ps[1],'途经点')
      const a=throughArc(ps[0],ps[1],ps[2]);if(a)add(a.center,'圆心')
    }else if(k==='bezier'){
      add(ps[0],'端点');add(ps[3],'端点')
      add({x:(ps[0].x+3*ps[1].x+3*ps[2].x+ps[3].x)/8,y:(ps[0].y+3*ps[1].y+3*ps[2].y+ps[3].y)/8},'中点')
    }else{ps.forEach((p,i)=>{add(p,k==='line'||k==='ray'&&i===1?'方向点':'端点');if(i)add(center(ps[i-1],p),'中点')})}
  }else if(n.kind==='stroke'){
    for(const part of n.paths){if(part.length){add(localToWorld(n,part[0]),'端点');if(part.length>1)add(localToWorld(n,part.at(-1)!),'端点')}}
  }else if(n.kind==='mind'&&customMindAppearance(n)){
    const {width:w,height:h}=n,kind=outlineShape(n)
    const at=(p:Point,label:string)=>{const world=localToWorld(n,p);if(!marks.some(m=>Math.hypot(m.point.x-world.x,m.point.y-world.y)<1e-8))add(world,label)}
    at({x:w/2,y:h/2},kind==='circle'?'圆心':'中心')
    for(const p of Object.values(outlinePorts(kind,w,h)))at(p,'轮廓交点')
    // Only actual polygon vertices are endpoints. Curve flatten samples are
    // approximation data, not thousands of independent precision snap marks.
    if(['rectangle','triangle','diamond','parallelogram','trapezoid','pentagon','hexagon','star'].includes(kind))
      for(const p of outlinePolyline(kind,w,h))at(p,'端点')
  }else{
    const {width:w,height:h}=n
    const at=(x:number,y:number,label:string)=>add(localToWorld(n,{x,y}),label)
    at(w/2,h/2,n.kind==='shape'&&n.shape==='ellipse'?'圆心':'中心')
    for(const [x,y] of [[0,h/2],[w,h/2],[w/2,0],[w/2,h]])at(x,y,'中点')
    if(n.kind!=='shape'||n.shape==='rectangle')for(const [x,y] of [[0,0],[w,0],[w,h],[0,h]])at(x,y,'端点')
  }
  return marks
}
type Tree={left:number;top:number;right:number;bottom:number;marks?:PrecisionMark[];a?:Tree;b?:Tree}
function tree(marks:PrecisionMark[]):Tree|null{
  if(!marks.length)return null
  let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity
  for(const {point:p} of marks){left=Math.min(left,p.x);right=Math.max(right,p.x);top=Math.min(top,p.y);bottom=Math.max(bottom,p.y)}
  const box={left,top,right,bottom}
  if(marks.length<=16)return {...box,marks}
  const axis=right-left>=bottom-top?'x':'y',mid=marks.length>>1
  marks.sort((a,b)=>a.point[axis]-b.point[axis]);return {...box,a:tree(marks.slice(0,mid))!,b:tree(marks.slice(mid))!}
}
const cache=new WeakMap<readonly CanvasNode[],Tree|null>()
export function precisionSnap(p:Point,nodes:readonly CanvasNode[],scale:number,o:Options={}):{point:Point;mark?:PrecisionMark}{
  if(o.numeric&&Number.isFinite(o.numeric.x)&&Number.isFinite(o.numeric.y))return {point:{...o.numeric}}
  const q=o.shift&&o.origin?constrainDirection(p,o.origin):p
  if(o.alt||o.enabled===false||!(scale>0))return {point:q}
  let idx=cache.get(nodes)
  if(idx===undefined){idx=tree(nodes.flatMap(n=>n.hidden?[]:snapPoints(n)));cache.set(nodes,idx)}
  const radius=14/scale,ux=q.x-(o.origin?.x??q.x),uy=q.y-(o.origin?.y??q.y),len=Math.hypot(ux,uy)
  let best:PrecisionMark|undefined,held:PrecisionMark|undefined,distance=8/scale
  function scan(t:Tree|undefined|null){
    if(!t||q.x+radius<t.left||q.x-radius>t.right||q.y+radius<t.top||q.y-radius>t.bottom)return
    if(!t.marks){scan(t.a);scan(t.b);return}
    for(const m of t.marks){
      if(o.exclude&&m.id.startsWith(o.exclude+':'))continue
      if(o.shift&&o.origin&&len>0&&Math.abs(ux*(m.point.y-o.origin.y)-uy*(m.point.x-o.origin.x))/len>1e-7)continue
      const d=Math.hypot(m.point.x-q.x,m.point.y-q.y)
      if(m.id===o.previous&&d<=radius)held=m
      if(d<distance||d===distance&&(!best||m.id<best.id)){distance=d;best=m}
    }
  }
  scan(idx);const mark=held??best
  return mark?{point:{...mark.point},mark}:{point:q}
}
