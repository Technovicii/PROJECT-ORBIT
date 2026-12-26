import { maxNodeCoordinate, type CanvasNode } from './nodes.ts'
import type { CanvasEdge, Endpoint } from './edges.ts'
import {nodeMatrix} from './nodeTransform.ts'
import { bounds, nodeHit, nodePorts } from './nodeGeometry.ts'
import type { WorldBounds } from './nodeGeometry.ts'
import type { Point } from './viewport.ts'

export type Side='top'|'right'|'bottom'|'left'
export type AnchorMemory={fromAnchor?:Side;toAnchor?:Side}
export type ResolvedEndpoint={point:Point;side?:Side;node?:CanvasNode}
export type EdgeGeometry=AnchorMemory & { d:string;from:Point;to:Point;label:Point;bounds:WorldBounds;points:Point[];startTangent:Point;endTangent:Point }
export const sides:readonly Side[]=['top','right','bottom','left']
const direction:Record<Side,Point>={top:{x:0,y:-1},right:{x:1,y:0},bottom:{x:0,y:1},left:{x:-1,y:0}}
const outward=(side:Side,n?:CanvasNode)=>{
  const v=direction[side]
  if(!n)return v
  const [a,b,c,d]=nodeMatrix(n)
  return {x:a*v.x+c*v.y,y:b*v.x+d*v.y}
}
const sub=(a:Point,b:Point):Point=>({x:a.x-b.x,y:a.y-b.y})
const dist=(a:Point,b:Point)=>Math.hypot(a.x-b.x,a.y-b.y)
const add=(a:Point,b:Point,t=1):Point=>({x:a.x+b.x*t,y:a.y+b.y*t})
const center=(n:CanvasNode):Point=>({x:n.x+n.width/2,y:n.y+n.height/2})
const midpoint=(a:Point,b:Point):Point=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2})
const fmt=(p:Point)=>`${p.x} ${p.y}`
const norm=(p:Point):Point=>{const d=Math.hypot(p.x,p.y);return d>0?{x:p.x/d,y:p.y/d}:{x:1,y:0}}
const asMap=(nodes:readonly CanvasNode[]|ReadonlyMap<string,CanvasNode>):ReadonlyMap<string,CanvasNode> =>
  Array.isArray(nodes)?new Map(nodes.map(n=>[n.id,n])):nodes as ReadonlyMap<string,CanvasNode>
const actualPoint=(e:Endpoint,map:ReadonlyMap<string,CanvasNode>):Point|null=>{
  if(e.kind==='point')return {x:e.x,y:e.y}
  const n=map.get(e.nodeId)
  return !n||n.kind==='stroke'?null:e.anchor==='auto'?center(n):nodePorts(n)[e.anchor]
}

export function resolveEndpoint(ep:Endpoint,other:Point,map:ReadonlyMap<string,CanvasNode>,scale=1,previous?:Side):ResolvedEndpoint|null{
  if(ep.kind==='point')return {point:{x:ep.x,y:ep.y}}
  const node=map.get(ep.nodeId)
  if(!node||node.kind==='stroke')return null
  const ports=nodePorts(node)
  let side:Side
  if(ep.anchor!=='auto')side=ep.anchor
  else{
    const v=sub(other,center(node))
    const score=(s:Side)=>{const d=outward(s,node);return v.x*d.x+v.y*d.y}
    side=sides.reduce((best,s)=>score(s)>score(best)?s:best,'right')
    // Auto sides don't flicker near a diagonal; explicit sides never change.
    if(previous&&score(side)-score(previous)<=18/Math.max(.1,scale))side=previous
  }
  return {point:ports[side],side,node}
}
function pathBounds(ps:readonly Point[]):WorldBounds{
  return {left:Math.min(...ps.map(p=>p.x)),right:Math.max(...ps.map(p=>p.x)),top:Math.min(...ps.map(p=>p.y)),bottom:Math.max(...ps.map(p=>p.y))}
}
function clean(ps:Point[]):Point[]{return ps.filter((p,i)=>!i||dist(p,ps[i-1])>1e-8)}
function pathLength(ps:Point[]):number{return ps.slice(1).reduce((s,p,i)=>s+dist(ps[i],p),0)}
function lineMid(ps:Point[]):Point{
  let half=pathLength(ps)/2
  for(let i=1;i<ps.length;i++){const a=ps[i-1],b=ps[i],d=dist(a,b);if(d>=half)return add(a,sub(b,a),d?half/d:0);half-=d}
  return ps[0]
}
function interiorCross(a:Point,b:Point,r:WorldBounds){
  const e=1e-7
  return a.x===b.x?a.x>r.left+e&&a.x<r.right-e&&Math.max(a.y,b.y)>r.top+e&&Math.min(a.y,b.y)<r.bottom-e:
    a.y===b.y&&a.y>r.top+e&&a.y<r.bottom-e&&Math.max(a.x,b.x)>r.left+e&&Math.min(a.x,b.x)<r.right-e
}
function elbows(a:ResolvedEndpoint,b:ResolvedEndpoint):Point[]{
  const p=a.point,q=b.point,lead=24
  const start=a.side?add(p,outward(a.side,a.node),lead):p,end=b.side?add(q,outward(b.side,b.node),lead):q
  const rects=[a.node,b.node].filter((n):n is CanvasNode=>!!n).map(bounds)
  const xs=[(start.x+end.x)/2,start.x,end.x,...rects.flatMap(r=>[r.left-lead,r.right+lead])]
  const ys=[(start.y+end.y)/2,start.y,end.y,...rects.flatMap(r=>[r.top-lead,r.bottom+lead])]
  const candidates=[
    ...xs.map(x=>clean([start,{x,y:start.y},{x,y:end.y},end])),
    ...ys.map(y=>clean([start,{x:start.x,y},{x:end.x,y},end])),
  ]
  const cost=(ps:Point[])=>pathLength(ps)+ps.length*.1+ps.slice(1).reduce((sum,t,i)=>
    sum+rects.filter(r=>interiorCross(ps[i],t,r)).length*1e12,0)
  const best=candidates.reduce((prev,next)=>cost(next)<cost(prev)?next:prev)
  return clean([p,...best,q])
}
function cubic(a:Point,c:Point,d:Point,b:Point,t:number):Point{
  const k=1-t
  return {x:k*k*k*a.x+3*k*k*t*c.x+3*k*t*t*d.x+t*t*t*b.x,
    y:k*k*k*a.y+3*k*k*t*c.y+3*k*t*t*d.y+t*t*t*b.y}
}
export function edgeGeometry(edge:Pick<CanvasEdge,'from'|'to'|'path'>,nodes:readonly CanvasNode[]|ReadonlyMap<string,CanvasNode>,scale=1,previous:AnchorMemory={}):EdgeGeometry|null{
  const map=asMap(nodes),first=actualPoint(edge.from,map),last=actualPoint(edge.to,map)
  if(!first||!last)return null
  const a=resolveEndpoint(edge.from,last,map,scale,previous.fromAnchor),b=resolveEndpoint(edge.to,first,map,scale,previous.toAnchor)
  if(!a||!b)return null
  const p=a.point,q=b.point
  let ps=clean([p,q]),d='M '+fmt(p)+' L '+fmt(q),bbox=pathBounds([p,q])
  let startTangent=norm(sub(q,p)),endTangent=startTangent
  if(edge.path==='elbow'){
    ps=elbows(a,b);d='M '+ps.map(fmt).join(' L ');bbox=pathBounds(ps)
    startTangent=norm(sub(ps[1]??p,p));endTangent=norm(sub(q,ps[ps.length-2]??q))
  }else if(edge.path==='curve'){
    const t=Math.max(24,Math.min(480,dist(p,q)*.42))
    const ua=a.side?outward(a.side,a.node):norm(sub(q,p)),ub=b.side?outward(b.side,b.node):norm(sub(p,q))
    const c=add(p,ua,t),r=add(q,ub,t)
    d='M '+fmt(p)+' C '+fmt(c)+' '+fmt(r)+' '+fmt(q)
    // Subdivide to an error budget in screen pixels, including large curvature.
    const samples=Math.max(12,Math.min(96,Math.ceil(Math.sqrt(Math.max(1,t*scale))*2)))
    ps=Array.from({length:samples+1},(_,i)=>cubic(p,c,r,q,i/samples))
    bbox=pathBounds([p,c,r,q]);startTangent=norm(sub(c,p));endTangent=norm(sub(q,r))
  }
  return {d,from:p,to:q,label:lineMid(ps.length?ps:[p]),bounds:bbox,points:ps,fromAnchor:a.side,toAnchor:b.side,startTangent,endTangent}
}
function distanceSegment(p:Point,a:Point,b:Point){
  const v=sub(b,a),w=sub(p,a),l=v.x*v.x+v.y*v.y
  const t=l?Math.min(1,Math.max(0,(w.x*v.x+w.y*v.y)/l)):0
  return dist(p,add(a,v,t))
}
export const edgeVisible=(g:EdgeGeometry,area:WorldBounds,pad=0)=>
  g.bounds.left<=area.right+pad&&g.bounds.right>=area.left-pad&&g.bounds.top<=area.bottom+pad&&g.bounds.bottom>=area.top-pad
export function edgeHit(g:EdgeGeometry,p:Point,tolerance:number):boolean{
  if(p.x<g.bounds.left-tolerance||p.x>g.bounds.right+tolerance||p.y<g.bounds.top-tolerance||p.y>g.bounds.bottom+tolerance)return false
  return g.points.length===1?dist(p,g.points[0])<=tolerance:g.points.some((b,i)=>i>0&&distanceSegment(p,g.points[i-1],b)<=tolerance)
}
export function hitEdge(edges:readonly CanvasEdge[],nodes:readonly CanvasNode[],p:Point,scale:number,touch=false):CanvasEdge|null{
  const map=asMap(nodes)
  for(let i=edges.length-1;i>=0;i--){
    const e=edges[i],g=edgeGeometry(e,map,scale)
    if(g&&(edgeHit(g,p,(touch?15:7)/scale+e.strokeWidth/2)||e.label&&dist(g.label,p)<(touch?24:14)/scale))return e
  }
  return null
}
export type Snap={endpoint:Endpoint;nodeId:string|null}
export type NearestPort={endpoint:Extract<Endpoint,{kind:'node'}>;distancePx:number}
// Resolve overlapping touch hitboxes geometrically rather than by DOM stacking order.
// Coordinates are world units, but ranking/tolerance are always in CSS screen pixels.
export function nearestPort(nodes:readonly CanvasNode[],p:Point,scale:number,radiusPx:number):NearestPort|null{
  let best:NearestPort|null=null,bestNode:CanvasNode|null=null
  for(const n of nodes)if(n.kind!=='stroke')for(const side of sides){
    const d=dist(nodePorts(n)[side],p)*scale
    if(d>radiusPx)continue
    const higher=bestNode&&(n.z>bestNode.z||n.z===bestNode.z&&n.id.localeCompare(bestNode.id)>0)
    if(!best||d<best.distancePx-1e-7||Math.abs(d-best.distancePx)<=1e-7&&higher){
      best={endpoint:{kind:'node',nodeId:n.id,anchor:side},distancePx:d};bestNode=n
    }
  }
  return best
}
export function snapEndpoint(nodes:readonly CanvasNode[],p:Point,scale:number,touch=false,previous?:Endpoint):Snap{
  const map=asMap(nodes),leave=(touch?28:18)/scale
  const nearest=nearestPort(nodes,p,scale,touch?20:12)
  // Hysteresis keeps the current snap stable except when the user deliberately
  // points at the visible center of another port. This matters below 50% zoom.
  if(nearest&&nearest.distancePx<=5)return {endpoint:nearest.endpoint,nodeId:nearest.endpoint.nodeId}
  if(previous?.kind==='node'){
    const n=map.get(previous.nodeId)
    if(n&&n.kind!=='stroke'&&previous.anchor!=='auto'&&dist(nodePorts(n)[previous.anchor],p)<=leave)return {endpoint:previous,nodeId:n.id}
    if(n&&n.kind!=='stroke'&&previous.anchor==='auto'&&nodeHit(n,p,leave))return {endpoint:previous,nodeId:n.id}
  }
  if(nearest)return {endpoint:nearest.endpoint,nodeId:nearest.endpoint.nodeId}
  // Body targeting is an automatic side, independent of the specific fixed anchor circles.
  const top=[...nodes].sort((a,b)=>b.z-a.z||b.id.localeCompare(a.id)).find(n=>n.kind!=='stroke'&&nodeHit(n,p,0))
  return top?{endpoint:{kind:'node',nodeId:top.id,anchor:'auto'},nodeId:top.id}:{endpoint:{kind:'point',x:Math.max(-maxNodeCoordinate,Math.min(maxNodeCoordinate,p.x)),y:Math.max(-maxNodeCoordinate,Math.min(maxNodeCoordinate,p.y))},nodeId:null}
}
export function sameEndpoint(a:Endpoint,b:Endpoint):boolean{
  return a.kind==='node'&&b.kind==='node'?a.nodeId===b.nodeId&&a.anchor===b.anchor:a.kind==='point'&&b.kind==='point'&&a.x===b.x&&a.y===b.y
}
export function validEdgePlacement(from:Endpoint,to:Endpoint,nodes:readonly CanvasNode[],scale=1):boolean{
  if(from.kind==='node'&&to.kind==='node'&&from.nodeId===to.nodeId)return false
  const g=edgeGeometry({from,to,path:'straight'},nodes,scale)
  return !!g&&dist(g.from,g.to)>1e-8
}
export function treeCurve(from:Point,to:Point):string{
  const m=midpoint(from,to).x
  return 'M '+fmt(from)+' C '+fmt({x:m,y:from.y})+' '+fmt({x:m,y:to.y})+' '+fmt(to)
}
