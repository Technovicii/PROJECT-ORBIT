import type { Point } from './viewport.ts'
import type { InkPoint } from './nodes.ts'
import {hasTransform,localToWorld,worldToLocal,worldBox,reframeLocal} from './nodeTransform.ts'
import { contactInterval, type Interval } from './inkContact.ts'
import { frameInk, inkRadius, linePoint, type InkShape, type InkGeometry } from './inkGeometry.ts'

type Box = { left:number;top:number;right:number;bottom:number }
type Sweep = Box & { a:Point;b:Point }
type Index = Box & ({ segments:Sweep[] }|{leftChild:Index;rightChild:Index})
const overlap=(a:Box,b:Box)=>a.left<=b.right&&a.top<=b.bottom&&a.right>=b.left&&a.bottom>=b.top
const box=(a:Point,b:Point,r=0):Box=>({left:Math.min(a.x,b.x)-r,top:Math.min(a.y,b.y)-r,
  right:Math.max(a.x,b.x)+r,bottom:Math.max(a.y,b.y)+r})
const empty=():Box=>({left:Infinity,top:Infinity,right:-Infinity,bottom:-Infinity})
function grow(b:Box,c:Box){b.left=Math.min(b.left,c.left);b.top=Math.min(b.top,c.top);b.right=Math.max(b.right,c.right);b.bottom=Math.max(b.bottom,c.bottom)}
function tree(parts:Sweep[],lo:number,hi:number):Index {
  const bounds=empty()
  for(let i=lo;i<hi;i++)grow(bounds,parts[i])
  if(hi-lo<=8)return {...bounds,segments:parts.slice(lo,hi)}
  // Preserve input order: contiguous eraser segments usually occupy the same
  // screen region, and grouping without spatial sorting bounds build cost.
  const mid=(hi+lo)>>>1
  return {...bounds,leftChild:tree(parts,lo,mid),rightChild:tree(parts,mid,hi)}
}
export function makeInkSweep(points:readonly Point[]):Index|null{
  if(!points.length||points.some(p=>!Number.isFinite(p.x)||!Number.isFinite(p.y)))return null
  const segments:Sweep[]=[]
  for(let i=0;i<Math.max(1,points.length-1);i++){
    const a=points[i],b=points[Math.min(i+1,points.length-1)]
    segments.push({...box(a,b),a,b})
  }
  return tree(segments,0,segments.length)
}
function visit<T>(index:Index,area:Box,fn:(s:Sweep)=>T|undefined):T|undefined{
  if(!overlap(index,area))return
  if('segments' in index){
    for(const s of index.segments)if(overlap(s,area)){const result=fn(s);if(result!==undefined)return result}
  } else return visit(index.leftChild,area,fn)??visit(index.rightChild,area,fn)
}
const union=(ranges:Interval[]):Interval[]=>{
  ranges.sort((a,b)=>a[0]-b[0]||a[1]-b[1])
  const out:Interval[]=[]
  for(const [l,h] of ranges){const last=out.at(-1);if(last&&l<=last[1]+1e-12)last[1]=Math.max(last[1],h);else out.push([l,h])}
  return out
}
const asWorld=(s:InkShape,q:InkPoint):InkPoint=>({...localToWorld(s,q),p:q.p})

// null = untouched; [] = remove; otherwise one geometry per surviving island.
// Caller retains source layer/group/style and commits ONE command for all
// fragments of the entire eraser gesture. Accept a prebuilt sweep to amortize
// the broad-phase across thousands of candidate strokes.
export function eraseInk(s:InkShape,points:readonly Point[]|ReturnType<typeof makeInkSweep>,radius:number,mode:'whole'|'partial'):InkGeometry[]|null{
  const sweep=Array.isArray(points)?makeInkSweep(points):points as Index|null
  const bounds=worldBox(s)
  if(!sweep||s.brush.opacity<=0||!Number.isFinite(radius)||radius<0||!overlap(sweep,{left:bounds.left-radius,top:bounds.top-radius,right:bounds.right+radius,bottom:bounds.bottom+radius}))return null
  const survivors:InkPoint[][]=[],baseline:InkPoint[][]=[]
  const keepBase=s.basePaths!==undefined
  let hit=false,total=0
  const exceeds=()=>{throw new Error('擦除后的片段超出画布坐标或容量限制；未删除原笔迹。')}
  if(keepBase&&s.basePaths!.length!==s.paths.length)return exceeds()
  for(let pi=0;pi<s.paths.length;pi++){
    const path=s.paths[pi],base=s.basePaths?.[pi]
    if(base&&base.length!==path.length)return exceeds()
    let current:InkPoint[]=[],raw:InkPoint[]=[]
    const flush=()=>{
      if(current.length){
        total+=current.length
        if(total>65536||survivors.length>=4096)exceeds()
        survivors.push(current)
        if(keepBase){
          // A new island starts/ends at the exact rendered cut, not at a
          // potentially displaced historical sample. Future smoothing pins
          // these endpoints and cannot join another island.
          raw[0]={...current[0]};raw[raw.length-1]={...current.at(-1)!}
          baseline.push(raw)
        }
      }
      current=[];raw=[]
    }
    const append=(q:InkPoint,r?:InkPoint)=>{
      const p=current.at(-1)
      if(!p||Math.abs(q.x-p.x)>1e-9||Math.abs(q.y-p.y)>1e-9||q.p!==p.p){
        if(total+current.length>=65536)exceeds()
        current.push(q);if(keepBase)raw.push({...r??q,p:q.p})
      }
    }
    for(let i=0;i<Math.max(1,path.length-1);i++){
      const j=Math.min(i+1,path.length-1)
      const a=asWorld(s,path[i]),b=asWorld(s,path[j]),u=base?asWorld(s,base[i]):a,v=base?asWorld(s,base[j]):b
      const ra=inkRadius(s.brush,a.p)+radius,rb=inkRadius(s.brush,b.p)+radius
      const cuts:Interval[]=[]
      const match=visit(sweep,box(a,b,Math.max(ra,rb)),seg=>{
        const cut=contactInterval(a,b,ra,rb,seg.a,seg.b)
        if(cut){if(mode==='whole')return true;cuts.push(cut)}
      })
      if(match)return []
      if(!cuts.length){
        if(mode==='partial'){append(a,u);append(b,v)}
        continue
      }
      hit=true
      if(path.length===1){flush();continue}
      let t=0
      for(const [lo,hi] of union(cuts)){
        if(lo>t+1e-12){append(linePoint(a,b,t),linePoint(u,v,t));append(linePoint(a,b,lo),linePoint(u,v,lo))}
        flush();t=hi
      }
      if(t<1-1e-12){append(linePoint(a,b,t),linePoint(u,v,t));append(b,v)}
    }
    flush()
  }
  if(!hit)return null
  // Slice frames only; never re-smooth or reclassify leftover pressure.
  const rotated=hasTransform(s),material=(p:InkPoint[])=>rotated?p.map(q=>({...worldToLocal(s,q),p:q.p})):p
  return survivors.map((p,i)=>{
    const frame=frameInk([material(p)],s.brush,keepBase?[material(baseline[i])]:undefined)
    if(!frame)return exceeds()
    const result=rotated?{...frame,...reframeLocal(s,frame)}:frame
    if(Math.abs(result.x)>1e7||Math.abs(result.y)>1e7)return exceeds()
    return result
  })
}

/** Publish fragments as one selectable stroke with disconnected subpaths.
 * Re-express their world points in the original material coordinate system;
 * adding rotated fragment x/y directly would skew multi-island cuts. */
export function joinErasedInk(s:InkShape,parts:InkGeometry[]):InkGeometry|null{
  if(!parts.length)return null
  const keepBase=s.basePaths!==undefined||parts.some(part=>part.basePaths!==undefined)
  if(keepBase&&parts.some(part=>part.basePaths===undefined))return null
  if(parts.length===1)return parts[0]
  const transformed=hasTransform(s)
  const material=(part:InkGeometry,paths:InkPoint[][])=>paths.map(path=>path.map(q=>{
    if(!transformed)return {x:q.x+part.x,y:q.y+part.y,p:q.p}
    const world=localToWorld({...part,rotation:s.rotation,flipX:s.flipX,flipY:s.flipY},q)
    return {...worldToLocal(s,world),p:q.p}
  }))
  const paths=parts.flatMap(part=>material(part,part.paths)),base=keepBase?parts.flatMap(part=>material(part,part.basePaths!)):undefined
  const frame=frameInk(paths,s.brush,base)
  if(!frame)return null
  const result=transformed?{...frame,...reframeLocal(s,frame)}:frame
  return Math.abs(result.x)>1e7||Math.abs(result.y)>1e7?null:result
}
