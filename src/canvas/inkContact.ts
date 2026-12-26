import type { Point } from './viewport.ts'

export type Interval = [number, number]
const clamp = (v:number,l:number,h:number) => Math.max(l,Math.min(h,v))

// Interval along P(t) = A + t(B−A), 0≤t≤1, where its linearly varying disk
// touches the fixed segment CD. Projection onto CD has three linear regimes:
// the near endpoint, the infinite line, and the far endpoint. In each regime
// the squared distance minus squared radius is only a quadratic. No stepping,
// sampling-density assumptions, or tunnelling at high eraser velocities.
export function contactInterval(a:Point,b:Point,ra:number,rb:number,c:Point,d:Point):Interval|null {
  const r=Math.max(ra,rb)
  if(Math.max(a.x,b.x)+r<Math.min(c.x,d.x)||Math.min(a.x,b.x)-r>Math.max(c.x,d.x)||
     Math.max(a.y,b.y)+r<Math.min(c.y,d.y)||Math.min(a.y,b.y)-r>Math.max(c.y,d.y))return null
  const x=b.x-a.x,y=b.y-a.y,ex=d.x-c.x,ey=d.y-c.y,ee=ex*ex+ey*ey,dr=rb-ra
  const ax=a.x-c.x,ay=a.y-c.y
  const h0=ee?(ax*ex+ay*ey)/ee:0, hd=ee?(x*ex+y*ey)/ee:0
  const cuts=[0,1]
  if(hd){ for(const h of [0,1]){const t=(h-h0)/hd;if(t>0&&t<1)cuts.push(t)} }
  cuts.sort((i,j)=>i-j)
  let first=Infinity,last=-Infinity
  for(let i=1;i<cuts.length;i++){
    const left=cuts[i-1],right=cuts[i],h=h0+hd*(left+right)/2
    let px=ax,py=ay,vx=x,vy=y
    if(h>=1){px-=ex;py-=ey}
    else if(h>0){px-=ex*h0;py-=ey*h0;vx-=ex*hd;vy-=ey*hd}
    // Translate the polynomial to this short interval to avoid unnecessary
    // cancellation when coordinates are large; q-form retains the small root.
    px+=vx*left;py+=vy*left
    const radius=ra+dr*left,k=vx*vx+vy*vy-dr*dr,l=2*(vx*px+vy*py-radius*dr),m=px*px+py*py-radius*radius
    const span=right-left, bounds=[0,span]
    if(k===0){if(l)bounds.push(clamp(-m/l,0,span))}
    else {
      const det=l*l-4*k*m
      const epsilon=Number.EPSILON*16*(l*l+Math.abs(4*k*m))
      if(det>=-epsilon){
        const q=-.5*(l+(l<0?-1:1)*Math.sqrt(Math.max(0,det)))
        if(q!==0)bounds.push(clamp(q/k,0,span),clamp(m/q,0,span))
        else bounds.push(clamp(-l/(2*k),0,span))
      }
    }
    bounds.sort((u,v)=>u-v)
    const inside=(t:number)=>{
      const dx=px+vx*t,dy=py+vy*t,r0=radius+dr*t
      // Relative geometric tolerance (not a fixed tolerance in parameter space).
      return dx*dx+dy*dy<=r0*r0+1e-10*Math.max(1,r0*r0)
    }
    for(let j=0;j<bounds.length;j++){
      const lo=bounds[j],hi=bounds[j+1]??lo
      if(inside(lo)){first=Math.min(first,left+lo);last=Math.max(last,left+lo)}
      if(hi>lo&&inside((lo+hi)/2)){first=Math.min(first,left+lo);last=Math.max(last,left+hi)}
    }
  }
  return first===Infinity?null:[clamp(first,0,1),clamp(last,0,1)]
}
