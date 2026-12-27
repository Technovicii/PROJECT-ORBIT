import type { WorldBounds } from './nodeGeometry'
import type { Point, Size } from './viewport'

// All values are CSS pixels relative to the drawing surface, never world or device pixels.
// Reserve the full pointer target even on desktop, so switching pointer type cannot obscure it.
export const rotationTargetSize = 44
const half = rotationTargetSize / 2
const gap = 8, offset = 56
type Bounds = WorldBounds
type Side = 'top' | 'bottom' | 'right' | 'left'
const clamp = (n:number, min:number, max:number) => Math.max(min,Math.min(max,n))
const point = (x:number,y:number):Point => ({x,y})
const overlap = (a:Bounds,b:Bounds) => Math.max(0,Math.min(a.right,b.right)-Math.max(a.left,b.left))*Math.max(0,Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top))

export function rotationHandle(bounds:Bounds,size:Size,obstacles:readonly Bounds[],controls:readonly Point[]=[]) {
  const {width,height}=size
  if(width<rotationTargetSize||height<rotationTargetSize||bounds.right<0||bounds.left>width||bounds.bottom<0||bounds.top>height)return null
  const left=clamp(bounds.left,0,width),right=clamp(bounds.right,0,width)
  const top=clamp(bounds.top,0,height),bottom=clamp(bounds.bottom,0,height)
  const cx=(left+right)/2,cy=(top+bottom)/2
  const blockers=obstacles.filter(b=>b.right>=0&&b.left<=width&&b.bottom>=0&&b.top<=height)
  // A large or partially off-screen selection may have no visible edge midpoint.
  // Use the visible portion's edge; the rotation gesture itself always uses the real object pivot.
  const knots=[...controls,...[bounds.left,bounds.right].flatMap(x=>[bounds.top,bounds.bottom,(bounds.top+bounds.bottom)/2].map(y=>point(x,y))),
    ...[bounds.top,bounds.bottom].map(y=>point((bounds.left+bounds.right)/2,y))]
    .filter(p=>p.x>=-half&&p.x<=width+half&&p.y>=-half&&p.y<=height+half)
    .map(p=>({left:p.x-half,right:p.x+half,top:p.y-half,bottom:p.y+half}))
  let best:{center:Point;anchor:Point; score:number}|undefined
  function add(side:Side,x:number,y:number,base:number){
    const center=point(clamp(x,half+2,width-half-2),clamp(y,half+2,height-half-2))
    const target={left:center.x-half-gap,right:center.x+half+gap,top:center.y-half-gap,bottom:center.y+half+gap}
    const cover=blockers.reduce((n,b)=>n+overlap(target,b),0)+knots.reduce((n,b)=>n+overlap(target,b),0)
    const anchor=side==='top'||side==='bottom'?point(clamp(center.x,left,right),side==='top'?top:bottom):point(side==='left'?left:right,clamp(center.y,top,bottom))
    // Explicitly prefer an unobstructed target, even when it has to be docked inside the selection.
    const score=(cover>0?1e8+cover*1e3:0)+base+Math.hypot(center.x-x,center.y-y)*3+Math.hypot(anchor.x-center.x,anchor.y-center.y)*.05
    if(!best||score<best.score)best={center,anchor,score}
  }
  const sides:Side[]=['top','bottom','right','left']
  const variants=[cx,(left*3+right)/4,(left+right*3)/4,left,right]
  const heights=[cy,(top*3+bottom)/4,(top+bottom*3)/4,top,bottom]
  sides.forEach((s,i)=>{
    const horizontal=s==='top'||s==='bottom'
    const normal=s==='top'?bounds.top-offset:s==='bottom'?bounds.bottom+offset:s==='right'?bounds.right+offset:bounds.left-offset
    ;(horizontal?variants:heights).forEach((t,j)=>add(s,horizontal?t:normal,horizontal?normal:t,i*8+j*32))
  })
  // Dock along a viewport or panel edge only if all ordinary edge targets are blocked.
  if(best && best.score>=1e8){
    const xStops=[half+2,width-half-2,cx,...blockers.flatMap(b=>[b.left-half-gap,b.right+half+gap])]
    const yStops=[half+2,height-half-2,cy,...blockers.flatMap(b=>[b.top-half-gap,b.bottom+half+gap])]
    for(const x of new Set(xStops))for(const y of new Set(yStops)){
      const nearest=sides.reduce((s,t)=>edgeDist(t,x,y)<edgeDist(s,x,y)?t:s)
      add(nearest,x,y,400+Math.hypot(x-cx,y-cy)*.2)
    }
  }
  function edgeDist(side:Side,x:number,y:number){return Math.abs(side==='top'?y-top:side==='bottom'?y-bottom:side==='right'?x-right:x-left)}
  return best??null
}
