import { uniqueKey } from './model.ts'
import type { GeometryKind, GeometryNode, NodeBox } from './nodes.ts'
import {localToWorld, worldToLocal, reframeLocal, worldBox} from './nodeTransform.ts'
import type {Point} from './viewport.ts'

type Rect={left:number;top:number;right:number;bottom:number}
const TAU=Math.PI*2, EPS=1e-8, MAX=100_000
export const geometryKinds=['segment','line','ray','circle','ellipse','arc','polyline','bezier'] as const
export const maxGeometryPoints=4096
const mod=(a:number)=>((a%TAU)+TAU)%TAU
const dist=(a:Point,b:Point)=>Math.hypot(a.x-b.x,a.y-b.y)
const middle=(a:Point,b:Point):Point=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2})
function extent(points:readonly Point[]){
  let l=Infinity,t=Infinity,r=-Infinity,b=-Infinity
  for(const p of points){l=Math.min(l,p.x);r=Math.max(r,p.x);t=Math.min(t,p.y);b=Math.max(b,p.y)}
  return {left:l,top:t,right:r,bottom:b}
}
/** Fit the circumcircle around finite offsets instead of global coordinates,
 * then choose the signed sweep containing the supplied intermediate point. */
export function throughArc(a:Point,b:Point,c:Point){
  const x=b.x-a.x,y=b.y-a.y,u=c.x-a.x,v=c.y-a.y, cross=x*v-y*u
  const norm=Math.hypot(x,y)*Math.hypot(u,v)
  if(!norm||Math.abs(cross)<=norm*1e-10||dist(b,c)<=EPS)return null
  const r1=x*x+y*y,r2=u*u+v*v,h=(r1*v-r2*y)/(2*cross),k=(x*r2-u*r1)/(2*cross)
  const center={x:a.x+h,y:a.y+k},radius=Math.hypot(h,k)
  if(!Number.isFinite(radius)||radius<=EPS)return null
  const start=Math.atan2(-k,-h),mid=mod(Math.atan2(y-k,x-h)-start),end=mod(Math.atan2(v-k,u-h)-start)
  const sweep=mid<=end?end:end-TAU
  return {center,radius,start,sweep}
}
function swept(angle:number,start:number,sweep:number){return (sweep>=0?mod(angle-start):mod(start-angle))<=Math.abs(sweep)+1e-10}
const polar=(c:Point,r:number,a:number):Point=>({x:c.x+r*Math.cos(a),y:c.y+r*Math.sin(a)})
export function geometryFrame(kind:GeometryKind,pts:readonly Point[]):NodeBox|null{
  if(!geometryKinds.includes(kind)||!Array.isArray(pts)||pts.length<2||pts.length>maxGeometryPoints||
     pts.some(p=>!p||!Number.isFinite(p.x)||!Number.isFinite(p.y)))return null
  const [a,b,c]=pts
  if(kind==='bezier'?pts.length!==4:kind==='arc'?pts.length!==3:kind!=='polyline'&&pts.length!==2)return null
  if(kind==='polyline'?pts.some((p,i)=>i>0&&dist(pts[i-1],p)<=EPS):dist(a,kind==='bezier'?pts[3]:b)<=EPS)return null
  let e=extent(pts)
  if(kind==='circle'){
    const r=dist(a,b);e={left:a.x-r,right:a.x+r,top:a.y-r,bottom:a.y+r}
  }else if(kind==='ellipse'){
    if(e.right-e.left<=EPS||e.bottom-e.top<=EPS)return null
  }else if(kind==='arc'){
    const arc=throughArc(a,b,c);if(!arc)return null
    const corners=[0,Math.PI/2,Math.PI,3*Math.PI/2].filter(t=>swept(t,arc.start,arc.sweep)).map(t=>polar(arc.center,arc.radius,t))
    e=extent([...pts,...corners])
  }
  const w=Math.max(.25,e.right-e.left),h=Math.max(.25,e.bottom-e.top)
  if(w>MAX||h>MAX)return null
  return {x:(e.left+e.right-w)/2,y:(e.top+e.bottom-h)/2,width:w,height:h}
}
export function validGeometry(n:GeometryNode):boolean{
  if(!Array.isArray(n.points)||n.points.length>maxGeometryPoints||n.points.some(p=>!p||Object.keys(p).length!==2||!Object.hasOwn(p,'x')||!Object.hasOwn(p,'y')))return false
  const f=geometryFrame(n.geometryKind,n.points)
  // Endpoints and finite primitive extrema define the extent; arbitrary
  // boxes in imported data would cause hit/render/index disagreements.
  return !!f&&Math.abs(f.x)<1e-5&&Math.abs(f.y)<1e-5&&Math.abs(f.width-n.width)<1e-5&&Math.abs(f.height-n.height)<1e-5
}
export function createGeometry(kind:GeometryKind,worldPoints:readonly Point[],boardId:string,z=0):GeometryNode|null{
  const f=geometryFrame(kind,worldPoints)
  if(!f||Math.abs(f.x)>1e7||Math.abs(f.y)>1e7||!Number.isSafeInteger(z))return null
  return {...f,id:uniqueKey(),revision:uniqueKey(),boardId,z,kind:'geometry',geometryKind:kind,
    points:worldPoints.map(p=>({x:p.x-f.x,y:p.y-f.y})),stroke:'#4b85db',strokeWidth:2,opacity:1}
}
export function geometryControlPoints(n:GeometryNode):Point[]{return n.points.map(p=>localToWorld(n,p))}
export function editGeometryPoint(n:GeometryNode,index:number,world:Point):GeometryNode|null{
  if(!Number.isInteger(index)||index<0||index>=n.points.length)return null
  const next=n.points.map((p,i)=>i===index?worldToLocal(n,world):p)
  return replaceLocalGeometry(n,next)
}
export function replaceLocalGeometry(n:GeometryNode,next:readonly Point[]):GeometryNode|null{
  const f=geometryFrame(n.geometryKind,next)
  if(!f)return null
  const box=reframeLocal(n,f)
  if(Math.abs(box.x)>1e7||Math.abs(box.y)>1e7)return null
  return {...n,...box,points:next.map(p=>({x:p.x-f.x,y:p.y-f.y}))}
}
/** Liang–Barsky on the mathematical parameter interval. No fake far end. */
export function clipLinear(a:Point,b:Point,r:Rect,kind:'line'|'ray'|'segment'):Point[]{
  if(![r.left,r.right,r.top,r.bottom].every(Number.isFinite)||r.left>r.right||r.top>r.bottom)return []
  const dx=b.x-a.x,dy=b.y-a.y
  if(!dx&&!dy)return []
  let lo=kind==='line'?-Infinity:0,hi=kind==='segment'?1:Infinity
  for(const [v,d,min,max] of [[a.x,dx,r.left,r.right],[a.y,dy,r.top,r.bottom]]){
    if(d===0){if(v<min||v>max)return [];continue}
    const t=(min-v)/d,s=(max-v)/d
    lo=Math.max(lo,Math.min(t,s));hi=Math.min(hi,Math.max(t,s));if(lo>hi)return []
  }
  return [lo,hi].map(t=>({x:a.x+t*dx,y:a.y+t*dy}))
}
const fmt=(p:Point)=>p.x+' '+p.y
export function geometryPath(n:GeometryNode,worldClip:Rect):string{
  const ps=geometryControlPoints(n),[a,b,c,d]=ps
  switch(n.geometryKind){
    case 'bezier': return 'M '+fmt(a)+' C '+fmt(b)+' '+fmt(c)+' '+fmt(d)
    case 'arc':{
      const g=throughArc(a,b,c);if(!g)return ''
      return 'M '+fmt(a)+' A '+g.radius+' '+g.radius+' 0 '+(+ (Math.abs(g.sweep)>Math.PI))+' '+(+ (g.sweep>0))+' '+fmt(c)
    }
    case 'ellipse':case 'circle':{
      const ell=n.geometryKind==='ellipse',center=ell?middle(n.points[0],n.points[1]):n.points[0]
      const rx=ell?Math.abs(n.points[1].x-n.points[0].x)/2:dist(a,b),ry=ell?Math.abs(n.points[1].y-n.points[0].y)/2:rx
      const start=localToWorld(n,{x:center.x+rx,y:center.y}),end=localToWorld(n,{x:center.x-rx,y:center.y})
      const arc=' A '+rx+' '+ry+' '+(n.rotation??0)+' 0 1 '
      return 'M '+fmt(start)+arc+fmt(end)+arc+fmt(start)+' Z'
    }
    case 'line':case 'ray':{const clipped=clipLinear(a,b,worldClip,n.geometryKind);return clipped.length?'M '+clipped.map(fmt).join(' L '):''}
    default:return 'M '+ps.map(fmt).join(' L ')
  }
}
function segmentDistance(p:Point,a:Point,b:Point){
  const x=b.x-a.x,y=b.y-a.y,length=x*x+y*y
  const t=length?Math.min(1,Math.max(0,((p.x-a.x)*x+(p.y-a.y)*y)/length)):0
  return Math.hypot(p.x-a.x-t*x,p.y-a.y-t*y)
}
export function geometryPolyline(n:GeometryNode,clip:Rect,tolerance=.25):Point[]{
  const ps=geometryControlPoints(n),[a,b,c,d]=ps,k=n.geometryKind
  if(k==='line'||k==='ray')return clipLinear(a,b,clip,k)
  if(k==='segment'||k==='polyline')return ps
  const err=Math.max(.002,Math.min(10,Number.isFinite(tolerance)?tolerance:.25))
  if(k==='bezier'){
    const out:Point[]=[a]
    const flatten=(s:Point,h:Point,j:Point,e:Point,depth:number)=>{
      if(depth>=14||Math.max(segmentDistance(h,s,e),segmentDistance(j,s,e))<=err){out.push(e);return}
      const p=middle(s,h),q=middle(h,j),r=middle(j,e),u=middle(p,q),v=middle(q,r),m=middle(u,v)
      flatten(s,p,u,m,depth+1);flatten(m,v,r,e,depth+1)
    };flatten(a,b,c,d,0);return out
  }
  let rx:number,ry:number,center:Point,start=0,sweep=TAU
  if(k==='arc'){const arc=throughArc(n.points[0],n.points[1],n.points[2]);if(!arc)return [];({start,sweep,center}=arc);rx=ry=arc.radius}
  else {center=k==='circle'?n.points[0]:middle(n.points[0],n.points[1]);rx=k==='circle'?dist(a,b):Math.abs(n.points[1].x-n.points[0].x)/2;ry=k==='circle'?rx:Math.abs(n.points[1].y-n.points[0].y)/2}
  // Stable small-angle bound: sagitta <= r*angle²/8.
  const steps=Math.max(2,Math.min(8192,Math.ceil(Math.abs(sweep)*Math.sqrt(Math.max(rx,ry)/(8*err)))))
  return Array.from({length:steps+1},(_,i)=>{const angle=start+sweep*i/steps
    return localToWorld(n,{x:center.x+rx*Math.cos(angle),y:center.y+ry*Math.sin(angle)})})
}
export function geometryHit(n:GeometryNode,p:Point,tolerance:number){
  if(n.opacity===0)return false
  const t=tolerance+n.strokeWidth/2
  if(n.geometryKind!=='line'&&n.geometryKind!=='ray'){
    const box=worldBox(n)
    if(p.x<box.left-t||p.x>box.right+t||p.y<box.top-t||p.y>box.bottom+t)return false
  }
  const ps=geometryPolyline(n,{left:p.x-t,right:p.x+t,top:p.y-t,bottom:p.y+t},Math.min(.1,Math.max(t/20,.005)))
  return ps.some((b,i)=>i>0&&segmentDistance(p,ps[i-1],b)<=t+1e-7)
}
