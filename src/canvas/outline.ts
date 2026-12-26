import type { MindNode, NodeBox } from './nodes.ts'
import type { Point } from './viewport.ts'

/** Persist only these controlled shape names, never arbitrary path data. */
export const outlineNames = {
  rectangle:'矩形',rounded:'圆角矩形',circle:'圆形',ellipse:'椭圆',triangle:'三角形',diamond:'菱形',
  parallelogram:'平行四边形',trapezoid:'梯形',pentagon:'五边形',hexagon:'六边形',capsule:'胶囊形',
  cloud:'云朵',star:'星形',bubble:'对话气泡',cylinder:'圆柱体',
} as const
export type MindShapeKind=keyof typeof outlineNames
export const mindShapes=Object.keys(outlineNames) as MindShapeKind[]
export function validOutline(v:unknown):v is MindShapeKind{return typeof v==='string'&&Object.hasOwn(outlineNames,v)}
export const customMindAppearance=(n:MindNode)=>n.mindShape!==undefined||n.fillEnabled!==undefined||n.fillOpacity!==undefined||
  n.stroke!==undefined||n.strokeWidth!==undefined||n.strokeOpacity!==undefined||n.textOpacity!==undefined
export const outlineShape=(n:MindNode)=>n.mindShape??'rounded'
type Cmd=['M'|'L',number,number]|['C',number,number,number,number,number,number]
const polygon=(pts:number[][]):Cmd[]=>pts.map(([x,y],i)=>[i?'L':'M',x,y])
const ellipse=(k:MindShapeKind)=>k==='ellipse'||k==='circle'
const kappa=.5522847498307936
/** Shared shape definition: coordinates normalized except rounded corner
 * radii derived from intrinsic dimensions. SVG and sampled outline are built
 * from this same table; no DOM or stylesheet geometry involved. */
function commands(kind:MindShapeKind,w:number,h:number):Cmd[]{
  switch(kind){
    case 'rectangle':return polygon([[0,0],[1,0],[1,1],[0,1]])
    case 'triangle':return polygon([[.5,0],[1,1],[0,1]])
    case 'diamond':return polygon([[.5,0],[1,.5],[.5,1],[0,.5]])
    case 'parallelogram':return polygon([[.2,0],[1,0],[.8,1],[0,1]])
    case 'trapezoid':return polygon([[.22,0],[.78,0],[1,1],[0,1]])
    case 'pentagon':return polygon([[.5,0],[1,.38],[.81,1],[.19,1],[0,.38]])
    case 'hexagon':return polygon([[.24,0],[.76,0],[1,.5],[.76,1],[.24,1],[0,.5]])
    case 'star':return polygon(Array.from({length:10},(_,i)=>{const a=i*Math.PI/5-Math.PI/2,r=i%2?.23:.5;return [.5+r*Math.cos(a),.5+r*Math.sin(a)]}))
    case 'cloud':return [
      ['M',.18,.27],['C',.19,.08,.35,.01,.45,.15],['C',.53,-.03,.79,.01,.81,.24],
      ['C',1.03,.21,1.04,.53,.93,.59],['C',1.02,.75,.85,.99,.65,.86],
      ['C',.56,1,.36,1,.27,.87],['C',.07,.99,-.05,.79,.07,.62],['C',-.06,.47,.01,.24,.18,.27],
    ]
    case 'bubble':return [
      ['M',.18,0],['L',.82,0],['C',.95,0,1,.08,1,.22],['L',1,.57],['C',1,.73,.92,.80,.78,.80],
      ['L',.39,.80],['L',.15,1],['L',.19,.80],['C',.06,.80,0,.72,0,.58],['L',0,.22],['C',0,.08,.05,0,.18,0],
    ]
    case 'cylinder':return [
      ['M',0,.18],['C',0,-.06,1,-.06,1,.18],['L',1,.82],['C',1,1.06,0,1.06,0,.82],['L',0,.18],
    ]
    case 'rounded':case 'capsule':{
      const radius=kind==='rounded'?Math.min(12,w/2,h/2):Math.min(w,h)/2
      const x=radius/w,y=radius/h,c=kappa
      return [
        ['M',x,0],['L',1-x,0],['C',1-x+c*x,0,1,y-c*y,1,y],['L',1,1-y],
        ['C',1,1-y+c*y,1-x+c*x,1,1-x,1],['L',x,1],['C',x-c*x,1,0,1-y+c*y,0,1-y],
        ['L',0,y],['C',0,y-c*y,x-c*x,0,x,0],
      ]
    }
    default:return []
  }
}
const xy=(x:number,y:number,w:number,h:number)=>(x*w)+' '+(y*h)
export function outlinePath(kind:MindShapeKind,w:number,h:number):string{
  if(ellipse(kind))return 'M '+xy(0,.5,w,h)+' A '+w/2+' '+h/2+' 0 1 0 '+xy(1,.5,w,h)+' A '+w/2+' '+h/2+' 0 1 0 '+xy(0,.5,w,h)+' Z'
  return commands(kind,w,h).map(cmd=>cmd[0]==='C'?'C '+xy(cmd[1],cmd[2],w,h)+' '+xy(cmd[3],cmd[4],w,h)+' '+xy(cmd[5],cmd[6],w,h):cmd[0]+' '+xy(cmd[1],cmd[2],w,h)).join(' ')+' Z'
}
/** Internal accents are part of the same geometry but not separate hit bodies. */
export function outlineDetails(kind:MindShapeKind,w:number,h:number):string{
  return kind==='cylinder'?'M '+xy(0,.18,w,h)+' C '+xy(0,.42,w,h)+' '+xy(1,.42,w,h)+' '+xy(1,.18,w,h):''
}
const midpoint=(a:Point,b:Point)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2})
const segmentDistance=(p:Point,a:Point,b:Point)=>{
  const dx=b.x-a.x,dy=b.y-a.y,l=dx*dx+dy*dy,t=l?Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/l)):0
  return Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy)
}
const cache=new Map<string,Point[]>()
/** Flatten to 0.025 canvas unit error (0.1 CSS px at 400% zoom).
 * Bounded recursion + a small size-keyed cache keep repeated hit/port queries
 * cheap even for large rounded shapes. Vertices exclude duplicate closing point. */
export function outlinePolyline(kind:MindShapeKind,w:number,h:number):Point[]{
  const key=kind+':'+w+':'+h,old=cache.get(key);if(old)return old
  const out:Point[]=[]
  if(ellipse(kind)){
    // Uniform angle step, based on curvature/sagitta at the larger axis.
    const steps=Math.ceil(Math.max(64,Math.ceil(2*Math.PI*Math.sqrt(Math.max(w,h)/(.025*16))))/4)*4
    for(let i=0;i<steps;i++){const a=i*2*Math.PI/steps;out.push({x:w*(1+Math.cos(a))/2,y:h*(1+Math.sin(a))/2})}
  }else {
    const p=(x:number,y:number)=>({x:x*w,y:y*h})
    const flatten=(a:Point,c:Point,d:Point,b:Point,depth:number)=>{
      if(depth>=16||Math.max(segmentDistance(c,a,b),segmentDistance(d,a,b))<=.025){out.push(b);return}
      const ac=midpoint(a,c),cd=midpoint(c,d),db=midpoint(d,b),ad=midpoint(ac,cd),cb=midpoint(cd,db),m=midpoint(ad,cb)
      flatten(a,ac,ad,m,depth+1);flatten(m,cb,db,b,depth+1)
    }
    for(const cmd of commands(kind,w,h)){
      if(cmd[0]==='C')flatten(out.at(-1)!,p(cmd[1],cmd[2]),p(cmd[3],cmd[4]),p(cmd[5],cmd[6]),0)
      else out.push(p(cmd[1],cmd[2]))
    }
    if(out.length>1&&Math.hypot(out[0].x-out.at(-1)!.x,out[0].y-out.at(-1)!.y)<1e-8)out.pop()
  }
  if(cache.size>=128)cache.delete(cache.keys().next().value!)
  cache.set(key,out)
  return out
}
export function outlineContains(kind:MindShapeKind,w:number,h:number,p:Point):boolean{
  if(ellipse(kind))return ((p.x-w/2)/(w/2))**2+((p.y-h/2)/(h/2))**2<=1
  const ps=outlinePolyline(kind,w,h)
  let hit=false
  for(let i=0;i<ps.length;i++){
    const a=ps[i],b=ps[(i+1)%ps.length]
    if(segmentDistance(p,a,b)<1e-8)return true
    if((a.y>p.y)!==(b.y>p.y)&&p.x<(b.x-a.x)*(p.y-a.y)/(b.y-a.y)+a.x)hit=!hit
  }
  return hit
}
export function outlineDistance(kind:MindShapeKind,w:number,h:number,p:Point):number{
  const ps=outlinePolyline(kind,w,h)
  return ps.reduce((d,a,i)=>Math.min(d,segmentDistance(p,a,ps[(i+1)%ps.length])),Infinity)
}
export function outlinePorts(kind:MindShapeKind,w:number,h:number){
  if(ellipse(kind))return {top:{x:w/2,y:0},right:{x:w,y:h/2},bottom:{x:w/2,y:h},left:{x:0,y:h/2}}
  const ps=outlinePolyline(kind,w,h),cx=w/2,cy=h/2
  // Intersect four axes through the centre; use the outermost crossing of
  // nonconvex contours (star/cloud), not the bounding box or first vertex.
  const crossings=(vertical:boolean)=>{
    const axis=vertical?'x':'y',other=vertical?'y':'x',value=vertical?cx:cy,values:number[]=[]
    for(let i=0;i<ps.length;i++){
      const a=ps[i],b=ps[(i+1)%ps.length]
      if(value<Math.min(a[axis],b[axis])||value>Math.max(a[axis],b[axis]))continue
      if(a[axis]===b[axis])values.push(a[other],b[other])
      else values.push(a[other]+(value-a[axis])*(b[other]-a[other])/(b[axis]-a[axis]))
    }
    return [Math.min(...values),Math.max(...values)]
  }
  const ys=crossings(true),xs=crossings(false)
  return {top:{x:cx,y:ys[0]},right:{x:xs[1],y:cy},bottom:{x:cx,y:ys[1]},left:{x:xs[0],y:cy}}
}
/** Fractions define a rectangle wholly inside each controlled shape.
 * Text never occupies a pointed corner, bubble tail or cylinder's top ring. */
const zones:Record<MindShapeKind,[number,number,number,number]>={
  rectangle:[0,0,1,1],rounded:[0,0,1,1],circle:[.17,.17,.66,.66],ellipse:[.17,.17,.66,.66],
  triangle:[.29,.58,.42,.37],diamond:[.26,.26,.48,.48],parallelogram:[.21,.03,.58,.94],
  trapezoid:[.23,.03,.54,.94],pentagon:[.24,.34,.52,.60],hexagon:[.25,.03,.50,.94],
  capsule:[.17,.16,.66,.68],cloud:[.23,.29,.54,.43],star:[.35,.36,.30,.27],bubble:[.10,.09,.80,.62],
  cylinder:[.06,.39,.88,.40],
}
export function outlineTextBox(kind:MindShapeKind,w:number,h:number):NodeBox{
  const [x,y,width,height]=zones[kind]
  return {x:x*w,y:y*h,width:width*w,height:height*h}
}
export const mindStyleDefaults={stroke:'#536e83',strokeWidth:1,strokeOpacity:1,fillOpacity:1,textOpacity:1}
export const textStyleDefaults={borderColor:'#536e83',borderWidth:1,borderOpacity:1,backgroundColor:'#ffffff',backgroundOpacity:1,textOpacity:1}
export function mindTextFrame(n:MindNode):NodeBox{
  const b=outlineTextBox(outlineShape(n),n.width,n.height)
  const stroke=customMindAppearance(n)?(n.strokeWidth??1)/2:0
  const px=Math.min(14+stroke,Math.max(0,(b.width-1)/2)),py=Math.min(10+stroke,Math.max(0,(b.height-1)/2))
  return {x:b.x+px,y:b.y+py,width:b.width-2*px,height:b.height-2*py}
}
export function outlineMinimum(kind:MindShapeKind,fontSize:number,strokeWidth=1){
  const [, , w,h]=zones[kind],width=Math.max(24,(fontSize*4+28+strokeWidth)/w),height=Math.max(24,(fontSize*1.4+20+strokeWidth)/h)
  return kind==='circle'?{width:Math.max(width,height),height:Math.max(width,height)}:{width,height}
}
