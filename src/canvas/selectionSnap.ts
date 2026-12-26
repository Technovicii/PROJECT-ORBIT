import type { ResizeHandle, WorldBounds } from './nodeGeometry.ts'
import type { SelectionUnit } from './selectionGeometry.ts'

type Axis='x'|'y'
export type SnapGuide={axis:Axis;value:number;from:number;to:number;kind:'edge'|'center'|'gap'|'grid';gap?:number}
export type SnapMemory=Partial<Record<Axis,string>>
export type SnapOptions={smart?:boolean;grid?:boolean;gridSize?:number;alt?:boolean;previous?:SnapMemory;handle?:ResizeHandle}
type Candidate={id:string;correction:number;priority:number;distance:number;guide:SnapGuide}
const epsilon=1e-8
const lesser=(a:Candidate,b:Candidate)=>{
  const delta=Math.abs(a.correction)-Math.abs(b.correction)
  if(Math.abs(delta)>epsilon)return delta<0
  return a.priority!==b.priority?a.priority<b.priority:a.distance!==b.distance?a.distance<b.distance:a.id<b.id
}
const intervalDistance=(a:number,b:number,c:number,d:number)=>Math.max(0,c-b,a-d)
/** The input bounds are always derived from the unsnapped pointer, never from last
 * frame's adjusted position. The result is a correction to that raw move/resize. */
export function snapSelection(moving:WorldBounds,refs:readonly SelectionUnit[],scale:number,o:SnapOptions={}) {
  const guides:SnapGuide[]=[],memory:SnapMemory={}
  let dx=0,dy=0
  if(o.alt||!Number.isFinite(scale)||scale<=0)return {dx,dy,guides,memory}
  for(const axis of ['x','y'] as const){
    const x=axis==='x',lo=x?'left':'top',hi=x?'right':'bottom',p=x?'top':'left',q=x?'bottom':'right'
    const m=[moving[lo],(moving[lo]+moving[hi])/2,moving[hi]]
    const active=o.handle?(x?o.handle.endsWith('l')?[0]:o.handle.endsWith('r')?[2]:[]:
      o.handle.startsWith('t')?[0]:o.handle.startsWith('b')?[2]:[]):[0,1,2]
    if(!active.length)continue
    const enter=6/scale,leave=10/scale
    let best:Candidate|undefined,held:Candidate|undefined
    function accept(id:string,i:number,value:number,kind:SnapGuide['kind'],from:number,to:number,distance:number,gap?:number){
      const correction=value-m[i]
      if(Math.abs(correction)>leave+epsilon)return
      const priority=kind==='gap'?2:(kind==='grid'?3:1)
      const candidate:Candidate={id,correction,priority,distance,guide:{axis,value,from,to,kind,...(gap!==undefined?{gap}:{})}}
      if(id===o.previous?.[axis])held=candidate
      if(Math.abs(correction)<=enter+epsilon&&(!best||lesser(candidate,best)))best=candidate
    }
    // Keep two nearby neighbours on each side to infer equal gaps without
    // enumerating O(n²) pairs. References may be visible, locked objects.
    const before:SelectionUnit[]=[],after:SelectionUnit[]=[]
    function addNeighbour(a:SelectionUnit[],u:SelectionUnit,side:'before'|'after'){
      a.push(u);a.sort((i,j)=>(side==='before'?j.bounds[hi]-i.bounds[hi]:i.bounds[lo]-j.bounds[lo])||
        (i.key<j.key?-1:i.key>j.key?1:0));a.length=Math.min(2,a.length)
    }
    if(o.smart!==false)for(const u of refs){
      const b=u.bounds,perpendicular=intervalDistance(moving[p],moving[q],b[p],b[q])
      if(perpendicular*scale>160)continue
      const t=[b[lo],(b[lo]+b[hi])/2,b[hi]],from=Math.min(moving[p],b[p]),to=Math.max(moving[q],b[q])
      for(const i of active)for(const j of [0,1,2]){
        if(Math.abs(t[j]-m[i])>leave+epsilon)continue
        accept(JSON.stringify([u.key,i,j]),i,t[j],i===1||j===1?'center':'edge',from,to,perpendicular)
      }
      if(!o.handle&&perpendicular===0){
        if(b[hi]<=moving[lo]+leave)addNeighbour(before,u,'before')
        else if(b[lo]>=moving[hi]-leave)addNeighbour(after,u,'after')
      }
    }
    const sameGap=(id:string,i:number,value:number,u:SelectionUnit,v:SelectionUnit,gap:number)=>{
      if(gap<0)return
      accept(JSON.stringify([id,u.key,v.key]),i,value,'gap',Math.min(moving[p],u.bounds[p],v.bounds[p]),
        Math.max(moving[q],u.bounds[q],v.bounds[q]),0,gap)
    }
    if(before[0]&&after[0]){
      const gap=(after[0].bounds[lo]-before[0].bounds[hi]-(moving[hi]-moving[lo]))/2
      sameGap('between',0,before[0].bounds[hi]+gap,before[0],after[0],gap)
    }
    if(before[1]){
      const gap=before[0].bounds[lo]-before[1].bounds[hi]
      sameGap('after',0,before[0].bounds[hi]+gap,before[1],before[0],gap)
    }
    if(after[1]){
      const gap=after[1].bounds[lo]-after[0].bounds[hi]
      sameGap('before',2,after[0].bounds[lo]-gap,after[0],after[1],gap)
    }
    if(o.grid&&!best&&!held){
      const size=o.gridSize??24*2**Math.ceil(Math.log2(16/(24*scale)))
      if(Number.isFinite(size)&&size>0){
        const i=active[0],value=Math.round(m[i]/size)*size
        accept('grid:'+value,i,value,'grid',moving[p],moving[q],0)
      }
    }
    const winner=held??best
    if(winner){if(x)dx=winner.correction;else dy=winner.correction
      guides.push(winner.guide);memory[axis]=winner.id}
  }
  return {dx,dy,guides,memory}
}
