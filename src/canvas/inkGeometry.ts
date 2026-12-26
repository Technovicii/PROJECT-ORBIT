import type { InkBrush, InkPoint, NodeBox, StrokeNode } from './nodes.ts'
import type { Point } from './viewport.ts'
import type { WorldBounds } from './nodeGeometry.ts'
import {worldToLocal,worldBox, type Orientation} from './nodeTransform.ts'
import { contactInterval } from './inkContact.ts'

export type InkGeometry = NodeBox & { paths:InkPoint[][]; basePaths?:InkPoint[][] }
export type InkShape = InkGeometry & Orientation & { brush:InkBrush }
export type InkPaths = {outline:string;texture:string}
const clamp=(n:number,l:number,h:number)=>Math.max(l,Math.min(h,n))
export const inkRadius = (brush:InkBrush,p:number) => brush.width*.5*
  (!brush.pressure||brush.kind==='highlighter'?1:1+(clamp(p,0,1)-.5)*1.6*brush.sensitivity)
const linePoint=(a:InkPoint,b:InkPoint,t:number):InkPoint=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,p:a.p+(b.p-a.p)*t})
export { linePoint }

// One pass over editable points, independent of CSS pixels, viewport or DPR.
export function frameInk(world:InkPoint[][],brush:InkBrush,baseline?:InkPoint[][]):InkGeometry|null {
  let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity
  if(!Number.isFinite(brush.width)||brush.width<.25||brush.width>128)return null
  const accumulate=(paths:InkPoint[][])=>{
    if(!paths.length||paths.length>4096)return false
    let count=0
    for(const path of paths){
      if(!path.length)return false
      for(const q of path){
        if(++count>65536||!Number.isFinite(q.x)||!Number.isFinite(q.y)||!Number.isFinite(q.p)||q.p<0||q.p>1)return false
        const r=inkRadius(brush,q.p)
        left=Math.min(left,q.x-r);top=Math.min(top,q.y-r);right=Math.max(right,q.x+r);bottom=Math.max(bottom,q.y+r)
      }
    }
    return true
  }
  if(!accumulate(world))return null
  if(baseline!==undefined&&(!accumulate(baseline)||baseline.length!==world.length||baseline.some((part,i)=>part.length!==world[i].length||
    part.some((q,j)=>q.p!==world[i][j].p)||
    [0,part.length-1].some(j=>Math.hypot(part[j].x-world[i][j].x,part[j].y-world[i][j].y)>1e-7))))return null
  if(Math.abs(left)>1e7||Math.abs(top)>1e7||right-left>1e5||bottom-top>1e5||!(right>left&&bottom>top))return null
  const local=(paths:InkPoint[][])=>paths.map(path=>path.map(q=>({x:q.x-left,y:q.y-top,p:q.p})))
  return {x:left,y:top,width:right-left,height:bottom-top,paths:local(world),...(baseline!==undefined?{basePaths:local(baseline)}:{})}
}

function sampleDistanceSquared(a:InkPoint,b:InkPoint,c:InkPoint,width:number) {
  const x=c.x-a.x,y=c.y-a.y,ds=x*x+y*y
  const t=ds?clamp(((b.x-a.x)*x+(b.y-a.y)*y)/ds,0,1):.5
  // Width extrema survive even when the centreline itself is perfectly straight.
  const rx=b.x-a.x-t*x,ry=b.y-a.y-t*y,rp=(b.p-(a.p+(c.p-a.p)*t))*width
  return Math.max(rx*rx+ry*ry,rp*rp)
}

// Bounded windows avoid quadratic worst cases from unrestricted RDP. Endpoints
// survive by construction. Sharp corners are explicitly pinned before filtering.
function simplify(points:InkPoint[],width:number,tolerance:number){
  if(points.length<3)return points
  const out:InkPoint[]=[points[0]]
  function reduce(lo:number,hi:number){
    if(hi-lo>1){
      let best=tolerance*tolerance,idx=-1
      for(let i=lo+1;i<hi;i++){const d=sampleDistanceSquared(points[lo],points[i],points[hi],width);if(d>best){idx=i;best=d}}
      if(idx>0){reduce(lo,idx);reduce(idx,hi);return}
    }
    out.push(points[hi])
  }
  for(let start=0;start<points.length-1;start+=96)reduce(start,Math.min(start+96,points.length-1))
  return out
}
/** One-to-one, absolute smoothing of effective baseline samples. Use an
 * axis-normalized metric from each island, independent of its frame or world
 * scale, so smooth → affine scale → smooth again never accumulates drift.
 * Endpoints, zero-length pressure changes and sharp reversals are pinned. */
export function smoothInkPaths(base:readonly InkPoint[][],strength:number):InkPoint[][]{
  if(!strength)return base.map(part=>part.map(q=>({...q})))
  return base.map(part=>{
    let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity
    for(const p of part){left=Math.min(left,p.x);right=Math.max(right,p.x);top=Math.min(top,p.y);bottom=Math.max(bottom,p.y)}
    const sx=right-left||1,sy=bottom-top||1
    return part.map((q,i)=>{
      if(!i||i===part.length-1)return {...q}
      const a=part[i-1],b=part[i+1],ax=(q.x-a.x)/sx,ay=(q.y-a.y)/sy,bx=(b.x-q.x)/sx,by=(b.y-q.y)/sy
      const la=Math.hypot(ax,ay),lb=Math.hypot(bx,by)
      if(!la||!lb||(ax*bx+ay*by)/(la*lb)<.78)return {...q}
      // A convex weighted point on the neighbouring secant. Uneven collinear
      // sampling does not move the sample; strength 0 is the exact baseline.
      const wa=lb/(la+lb),wb=la/(la+lb),w=clamp(strength,0,1)*.48
      return {x:q.x+w*((a.x-q.x)*wa+(b.x-q.x)*wb),y:q.y+w*((a.y-q.y)*wa+(b.y-q.y)*wb),p:q.p}
    })
  })
}
export function finalizeInk(samples:readonly InkPoint[],brush:InkBrush,pointerType='pen',keepBase=true):InkGeometry|null{
  if(!samples.length||samples.length>65536)return null
  const pts:InkPoint[]=[]
  let min=1,max=0
  for(const s of samples){
    if(!Number.isFinite(s.x)||!Number.isFinite(s.y))continue
    const p=Number.isFinite(s.p)?clamp(s.p,0,1):.5
    const prev=pts.at(-1)
    if(prev&&s.x===prev.x&&s.y===prev.y&&p===prev.p)continue
    pts.push({x:s.x,y:s.y,p})
  }
  if(!pts.length)return null
  // A release at zero is not a pressure reading. Treat endpoints as their
  // nearest contact pressure, not an artificial width spike for fixed devices.
  if(pts.length>1){if(pts[0].p===0)pts[0].p=pts[1].p;if(pts.at(-1)!.p===0)pts.at(-1)!.p=pts.at(-2)!.p}
  for(const q of pts){min=Math.min(min,q.p);max=Math.max(max,q.p)}
  if(pointerType!=='pen'||!brush.pressure||brush.kind==='highlighter'||max-min<.025)for(const q of pts)q.p=.5
  const distinct=pts.filter((q,i)=>!i||q.x!==pts[i-1].x||q.y!==pts[i-1].y||q.p!==pts[i-1].p)
  // The effective sample baseline is independent of the original smoothing
  // selection: simplify under a fixed geometric/pressure error, then space.
  const src=simplify(distinct,brush.width,.09),spaced:InkPoint[]=[src[0]]
  for(let i=1;i<src.length;i++){
    const a=src[i-1],b=src[i],steps=Math.max(1,Math.ceil(Math.hypot(b.x-a.x,b.y-a.y)/16))
    if(spaced.length+steps>65536)return null
    for(let j=1;j<steps;j++)spaced.push(linePoint(a,b,j/steps))
    spaced.push(b)
  }
  const base=[spaced],paths=smoothInkPaths(base,brush.smoothing)
  return frameInk(paths,brush,keepBase?base:undefined)
}

const n=(x:number)=>String(Math.round(x*10000)/10000)
function disk(a:Point,r:number){
  return 'M'+n(a.x-r)+' '+n(a.y)+'a'+n(r)+' '+n(r)+' 0 1 0 '+n(r*2)+' 0a'+n(r)+' '+n(r)+' 0 1 0 '+n(-r*2)+' 0Z'
}
// Exact convex hull of two discs. Consistent winding across ALL subpaths
// permits a single nonzero fill: ink does not double-darken at joins or loops.
function capsule(a:InkPoint,b:InkPoint,ra:number,rb:number) {
  const dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy),dr=rb-ra
  if(len<=Math.abs(dr)+1e-9)return ra>=rb?disk(a,ra):disk(b,rb)
  const slope=-dr/len,perp=Math.sqrt(Math.max(0,1-slope*slope)),u=dx/len,v=dy/len
  const nx=u*slope-v*perp,ny=v*slope+u*perp,mx=u*slope+v*perp,my=v*slope-u*perp
  const xy=(a:Point,r:number,x:number,y:number)=>n(a.x+r*x)+' '+n(a.y+r*y)
  return 'M'+xy(a,ra,nx,ny)+'L'+xy(b,rb,nx,ny)+'A'+n(rb)+' '+n(rb)+' 0 '+(dr>0?1:0)+' 0 '+xy(b,rb,mx,my)+
    'L'+xy(a,ra,mx,my)+'A'+n(ra)+' '+n(ra)+' 0 '+(dr<0?1:0)+' 0 '+xy(a,ra,nx,ny)+'Z'
}
let cache=new WeakMap<InkPoint[][],{brush:InkBrush;value:InkPaths}>()
export function clearInkPathCache(){cache=new WeakMap()}
export function inkPaths(s:Pick<StrokeNode,'paths'|'brush'>):InkPaths{
  const old=cache.get(s.paths)
  if(old&&old.brush===s.brush)return old.value
  const {brush}=s,outline:string[]=[],texture:string[]=[]
  let state=(brush.seed^0x9e3779b9)>>>0
  const rand=()=>{state=Math.imul(state,1664525)+1013904223>>>0;return state/4294967296}
  for(const path of s.paths){
    if(path.length===1){const q=path[0],r=inkRadius(brush,q.p);outline.push(disk(q,r))
      if(brush.kind==='pencil')texture.push(disk({x:q.x+(rand()-.5)*r,y:q.y+(rand()-.5)*r},r*.16))
    }
    for(let i=1;i<path.length;i++){
      const a=path[i-1],b=path[i],ra=inkRadius(brush,a.p),rb=inkRadius(brush,b.p)
      outline.push(capsule(a,b,ra,rb))
      if(brush.kind!=='pencil'||texture.length>=8192)continue
      const dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy)
      if(!len)continue
      const count=Math.min(128,8192-texture.length,Math.max(1,Math.ceil(len/Math.max(1,(ra+rb)*.45))))
      for(let j=0;j<count;j++){
        const t=(j+rand())/count,r=ra+(rb-ra)*t,offset=(rand()-.5)*r*1.5
        const pos={x:a.x+dx*t-offset*dy/len,y:a.y+dy*t+offset*dx/len}
        texture.push(disk(pos,r*(.06+rand()*.13)))
      }
    }
  }
  const value={outline:outline.join(''),texture:texture.join('')}
  cache.set(s.paths,{brush,value});return value
}

export function inkHit(s:InkShape,p:Point,tolerance=0){
  const q=worldToLocal(s,p)
  if(s.brush.opacity<=0||q.x < -tolerance||q.y < -tolerance||q.x>s.width+tolerance||q.y>s.height+tolerance)return false
  return s.paths.some(path=>path.some((a,i)=>{
    const b=path[Math.min(i+1,path.length-1)]
    return contactInterval(a,b,inkRadius(s.brush,a.p)+tolerance,inkRadius(s.brush,b.p)+tolerance,q,q)!==null
  }))
}
export function inkIntersectsBox(s:InkShape,box:WorldBounds){
  const bounds=worldBox(s)
  if(s.brush.opacity<=0||bounds.left>box.right||bounds.top>box.bottom||bounds.right<box.left||bounds.bottom<box.top)return false
  const x=box.left,y=box.top,r=box.right,b=box.bottom
  const corners=[{x,y},{x:r,y},{x:r,y:b},{x,y:b}].map(p=>worldToLocal(s,p))
  const [origin,u,,v]=corners,ux=u.x-origin.x,uy=u.y-origin.y,vx=v.x-origin.x,vy=v.y-origin.y,ulen=ux*ux+uy*uy,vlen=vx*vx+vy*vy
  return s.paths.some(path=>path.some((a,i)=>{
    const ax=a.x-origin.x,ay=a.y-origin.y,du=ax*ux+ay*uy,dv=ax*vx+ay*vy
    if(ulen>0&&vlen>0&&du>=0&&du<=ulen&&dv>=0&&dv<=vlen)return true
    const c=path[Math.min(i+1,path.length-1)],ra=inkRadius(s.brush,a.p),rc=inkRadius(s.brush,c.p)
    return corners.some((q,j)=>contactInterval(a,c,ra,rc,q,corners[(j+1)%4])!==null)
  }))
}
