import type {Point,Size} from './viewport'

// Position the real, measured floating action bar without obscuring the
// selected edge's two draggable endpoints (44px coarse-pointer hit areas)
// or its midpoint label. Keep the closest feasible position to the
// familiar above-the-edge layout, including when the view is clamped.
export function positionEdgeBar(anchor:Point,endpoints:readonly Point[],size:Size,bar:Size){
  const margin=8,clearance=28,maxX=Math.max(0,size.width-bar.width-margin),maxY=Math.max(0,size.height-bar.height-margin),minX=Math.min(margin,maxX),minY=Math.min(68,maxY)
  const x=(n:number)=>Math.min(maxX,Math.max(minX,n)),y=(n:number)=>Math.min(maxY,Math.max(minY,n))
  const preferred={left:x(anchor.x-100),top:y(Math.min(size.height-110,anchor.y-64))}
  const points=[anchor,...endpoints].filter(p=>p.x>=-clearance&&p.x<=size.width+clearance&&p.y>=-clearance&&p.y<=size.height+clearance)
  const xs=[preferred.left,minX,maxX,...points.flatMap(p=>[p.x-clearance-bar.width,p.x+clearance])].map(x)
  const ys=[preferred.top,minY,maxY,...points.flatMap(p=>[p.y-clearance-bar.height,p.y+clearance])].map(y)
  const cost=(left:number,top:number)=>{
    const overlap=points.reduce((n,p)=>n+Number(p.x>left-clearance&&p.x<left+bar.width+clearance&&p.y>top-clearance&&p.y<top+bar.height+clearance),0)
    return {overlap,distance:(left-preferred.left)**2+(top-preferred.top)**2}
  }
  let best=preferred,score=cost(best.left,best.top)
  for(const left of xs)for(const top of ys){const c=cost(left,top)
    if(c.overlap<score.overlap||c.overlap===score.overlap&&c.distance<score.distance){best={left,top};score=c}
  }
  return best
}
