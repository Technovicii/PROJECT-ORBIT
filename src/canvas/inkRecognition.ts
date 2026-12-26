import type { NodeBox } from './nodes.ts'
import type { Point } from './viewport.ts'

export type InkCandidate = {kind:'line';from:Point;to:Point;confidence:number} |
  ({kind:'rectangle'|'ellipse';confidence:number}&NodeBox)
const dist=(a:Point,b:Point)=>Math.hypot(a.x-b.x,a.y-b.y)
function arcSamples(p:Point[],length:number,n:number):Point[]{
  const out:Point[]=[p[0]]
  let i=1,cumulative=0
  for(let k=1;k<n-1;k++){
    const goal=k*length/(n-1)
    while(i<p.length-1&&cumulative+dist(p[i-1],p[i])<goal)cumulative+=dist(p[i-1],p[i++])
    const a=p[i-1],b=p[i],len=dist(a,b),t=len?Math.max(0,Math.min(1,(goal-cumulative)/len)):0
    out.push({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t})
  }
  out.push(p.at(-1)!);return out
}
// Recognition never mutates or replaces a stroke. Supported V4 shapes are
// axis-aligned; a rotated quadrilateral is NOT silently snapped into a box.
export function recognizeInk(points:readonly Point[]):InkCandidate|null{
  if(points.length<2||points.length>65536)return null
  const p:Point[]=[]
  let length=0,x=Infinity,y=Infinity,r=-Infinity,b=-Infinity
  for(const q of points){
    if(!Number.isFinite(q.x)||!Number.isFinite(q.y))return null
    if(p.length){const d=dist(p.at(-1)!,q);if(!d)continue;length+=d}
    p.push(q);x=Math.min(x,q.x);y=Math.min(y,q.y);r=Math.max(r,q.x);b=Math.max(b,q.y)
  }
  if(p.length<2||length<12)return null
  const first=p[0],last=p.at(-1)!,chord=dist(first,last),width=r-x,height=b-y
  if(chord>=12&&length/chord<1.045){
    let peak=0,sq=0
    const dx=last.x-first.x,dy=last.y-first.y,uniform=arcSamples(p,length,65)
    for(const q of uniform){
      const v=Math.abs((q.x-first.x)*dy-(q.y-first.y)*dx)/(chord*chord)
      peak=Math.max(peak,v);sq+=v*v
    }
    if(peak<.035&&Math.sqrt(sq/uniform.length)<.018)
      return {kind:'line',from:{x:first.x,y:first.y},to:{x:last.x,y:last.y},confidence:Math.max(.85,1-peak*3)}
  }
  if(Math.min(width,height)<12||width/height>12||height/width>12||chord>Math.min(width,height)*.22)return null
  const samples=arcSamples(p,length,97),normalized=samples.map(q=>({x:2*(q.x-x)/width-1,y:2*(q.y-y)/height-1}))
  let turn=0,absTurn=0,rectErr=0,ellipseErr=0,rectPeak=0,ellipsePeak=0
  const corners=[{x:-1,y:-1},{x:1,y:-1},{x:1,y:1},{x:-1,y:1}],nearest=[Infinity,Infinity,Infinity,Infinity]
  for(let i=0;i<normalized.length;i++){
    const q=normalized[i],a=Math.abs(q.x),b=Math.abs(q.y)
    const re=Math.min(1-a,1-b),ee=Math.abs(Math.hypot(a,b)-1)
    rectErr+=re;ellipseErr+=ee;rectPeak=Math.max(rectPeak,re);ellipsePeak=Math.max(ellipsePeak,ee)
    corners.forEach((c,j)=>{nearest[j]=Math.min(nearest[j],dist(c,q))})
    if(i){const prev=normalized[i-1],angle=Math.atan2(prev.x*q.y-prev.y*q.x,prev.x*q.x+prev.y*q.y)
      turn+=angle;absTurn+=Math.abs(angle)}
  }
  // Reject self-crossings, backtracking, and repeated loops/letters.
  if(Math.abs(turn)<5.9||Math.abs(turn)>6.7||absTurn-Math.abs(turn)>.28)return null
  rectErr/=normalized.length;ellipseErr/=normalized.length
  if(rectPeak<.15&&rectErr<.048&&nearest.every(d=>d<.20))
    return {kind:'rectangle',x,y,width,height,confidence:Math.max(.85,1-rectErr*2-rectPeak*.2)}
  if(ellipsePeak<.18&&ellipseErr<.055&&p.length>=8)
    return {kind:'ellipse',x,y,width,height,confidence:Math.max(.85,1-ellipseErr*1.6-ellipsePeak*.18)}
  return null
}
