import {compilePlotFormula} from './formula.ts'
import type {AngleMode} from '../math/calculator.ts'

export type V3 = [number, number, number]
export type Box = [number, number, number, number, number, number]
export const DEFAULT_BOX: Box = [-4, 4, -4, 4, -4, 4]
export const MAX_SURFACES = 3
export const MESH_LIMIT = 7500
export type SurfaceQuality = 'low' | 'normal' | 'high'
export type SurfaceSpec = {kind:'explicit'|'implicit'; expr:string}
export type SurfaceArgs = SurfaceSpec & {angle:AngleMode; box:Box; quality:SurfaceQuality}
export type Mesh = {triangles:Float64Array; cells:number; evaluations:number; note:string}
export type SurfacePair = {fast:Mesh; fine:Mesh; normalized:string}
type Evaluator = (x:number,y:number,z:number)=>number

export function checkBox(box:Box) {
  if (box.length !== 6) throw Error('空间范围需要三组起止值。')
  for (let i=0;i<6;i+=2) {
    const a=box[i],b=box[i+1]
    if (![a,b].every(n=>Number.isFinite(n)&&Math.abs(n)<=10000)||b-a<0.0001)
      throw Error('各轴范围须在 ±10000 内，终点应比起点至少大 0.0001。')
  }
}

const pt = (a:number,b:number,i:number,n:number) => i===n?b:a+(b-a)*i/n
const mix = (a:V3,b:V3,t:number):V3 => [a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t]
function explicitMesh(box:Box, n:number, value:Evaluator, put:(a:V3,b:V3,c:V3)=>void, check:()=>void) {
  const [x0,x1,y0,y1,z0,z1]=box,step=n+1, points:V3[]=[]
  for(let j=0;j<=n;j++)for(let i=0;i<=n;i++){
    const x=pt(x0,x1,i,n),y=pt(y0,y1,j,n);points.push([x,y,value(x,y,0)])
  }
  // Clip polygons to the z interval, not the input: intersections at the rim are
  // interpolated on each edge, never flat shelves made by clamping z values.
  function clip(poly:V3[],level:number,above:boolean) {
    const result:V3[]=[];let a=poly.at(-1)!
    for(const b of poly){
      const ina=above?a[2]>=level:a[2]<=level,inb=above?b[2]>=level:b[2]<=level
      if(ina!==inb){const t=(level-a[2])/(b[2]-a[2]),p=mix(a,b,t);p[2]=level;result.push(p)}
      if(inb)result.push(b);a=b
    }
    return result
  }
  const edgeStatus=new Map<number,boolean>()
  function smooth(i:number,j:number) {
    const key=Math.min(i,j)*points.length+Math.max(i,j),saved=edgeStatus.get(key)
    if(saved!==undefined)return saved
    const a=points[i],b=points[j],m=mix(a,b,.5),z=value(m[0],m[1],0)
    const ok=Number.isFinite(z)&&Math.abs(z-m[2])<=.04*(z1-z0)+.35*Math.abs(a[2]-b[2])
    edgeStatus.set(key,ok);return ok
  }
  function tri(i:number,j:number,k:number) {
    let poly=[points[i],points[j],points[k]],zs=poly.map(p=>p[2])
    if(!zs.every(Number.isFinite)||Math.max(...zs)<z0||Math.min(...zs)>z1)return
    if(!smooth(i,j)||!smooth(j,k)||!smooth(k,i))return
    if(Math.min(...zs)<z0)poly=clip(poly,z0,true)
    if(poly.length&&Math.max(...zs)>z1)poly=clip(poly,z1,false)
    for(let t=1;t+1<poly.length;t++)put(poly[0],poly[t],poly[t+1])
  }
  for(let j=0;j<n;j++){check();for(let i=0;i<n;i++){const a=j*step+i;tri(a,a+1,a+step+1);tri(a,a+step+1,a+step)}}
}

// Six face-consistent tetrahedra around the same body diagonal in every cube.
const TETS = [[0,1,2,6],[0,2,3,6],[0,3,7,6],[0,7,4,6],[0,4,5,6],[0,5,1,6]]
function implicitMesh(box:Box,n:number,value:Evaluator,put:(a:V3,b:V3,c:V3)=>void,check:()=>void) {
  const k=n+1,layer=k*k,count=layer*k, field=new Float64Array(count)
  const coords=[0,1,2].map(axis=>Array.from({length:k},(_,i)=>pt(box[2*axis],box[2*axis+1],i,n)))
  const point=(idx:number):V3=>[coords[0][idx%k],coords[1][Math.floor(idx/k)%k],coords[2][Math.floor(idx/layer)]]
  let anyFinite=false,anyNonzero=false
  for(let z=0,idx=0;z<=n;z++){check();for(let y=0;y<=n;y++)for(let x=0;x<=n;x++,idx++){
    const v=value(coords[0][x],coords[1][y],coords[2][z]);field[idx]=v
    if(Number.isFinite(v)){anyFinite=true;if(v!==0)anyNonzero=true}
  }}
  if(!anyFinite)return '此范围内未采到有限实数值。'
  if(!anyNonzero)return '全部有效采样值均为零，无法分辨单一曲面。'
  const cuts=new Map<number,V3|null>()
  function crossing(i:number,j:number):V3|null{
    const key=Math.min(i,j)*count+Math.max(i,j)
    const cached=cuts.get(key);if(cached!==undefined)return cached
    let a=point(i),b=point(j),fa=field[i],fb=field[j],result:V3|null=null
    if(!fa)result=a
    else if(!fb)result=b
    else{
      const target=Math.min(Math.abs(fa),Math.abs(fb))*.15
      // Require an actual residual improvement, not merely a change of sign:
      // a pole such as 1/x cannot be reconstructed as a fake zero surface.
      for(let attempt=0;attempt<5;attempt++){
        const max=Math.max(Math.abs(fa),Math.abs(fb)),w=Math.abs(fa)/max,p=mix(a,b,w/(w+Math.abs(fb)/max))
        const f=value(p[0],p[1],p[2])
        if(!Number.isFinite(f))break
        if(Math.abs(f)<=target){result=p;break}
        if(Math.sign(f)===Math.sign(fa)){a=p;fa=f}else{b=p;fb=f}
      }
    }
    cuts.set(key,result);return result
  }
  for(let z=0;z<n;z++){check();for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const a=z*layer+y*k+x,ix=[a,a+1,a+1+k,a+k,a+layer,a+1+layer,a+1+k+layer,a+k+layer]
    let positive=false,negative=false
    for(const i of ix){const f=field[i];if(!Number.isFinite(f))continue;if(f<0)negative=true;else positive=true}
    if(!positive||!negative)continue
    for(const tet of TETS){
      const inside:number[]=[],outside:number[]=[]
      for(const local of tet){const i=ix[local],f=field[i];if(Number.isFinite(f))(f<0?inside:outside).push(i)}
      if(inside.length+outside.length!==4||!inside.length||!outside.length)continue
      if(inside.length===2){
        const [s,t]=inside,[u,v]=outside,p=crossing(s,u),q=crossing(s,v),r=crossing(t,v),w=crossing(t,u)
        if(p&&q&&r)put(p,q,r);if(p&&r&&w)put(p,r,w)
      }else{
        const [s]=inside.length===1?inside:outside,rest=inside.length===1?outside:inside
        const p=crossing(s,rest[0]),q=crossing(s,rest[1]),r=crossing(s,rest[2]);if(p&&q&&r)put(p,q,r)
      }
    }
  }}
  return ''
}

export function buildSurfacePair(input:SurfaceArgs,now=()=>performance.now()):SurfacePair {
  checkBox(input.box)
  if(!['explicit','implicit'].includes(input.kind)||!['low','normal','high'].includes(input.quality)||!['RAD','DEG'].includes(input.angle))
    throw Error('曲面模式或质量档位无效。')
  const implicit=input.kind==='implicit',f=compilePlotFormula(input.expr,input.angle,implicit?'implicit':'z')
  const allowed=implicit?['x','y','z']:['x','y'],other=f.names.find(v=>!allowed.includes(v))
  if(other)throw Error('此曲面只允许自变量 '+allowed.join('、')+'；无法使用 '+other+'。')
  const bindings=new Map<string,number>()
  const span=Math.max(input.box[1]-input.box[0],input.box[3]-input.box[2],input.box[5]-input.box[4])
  function build(n:number,budgetMs:number,limit:number):Mesh {
    const deadline=now()+budgetMs,buf:number[]=[];let evaluations=0,note=''
    const check=()=>{if(now()>deadline)throw Error('此曲面采样超时，请降低质量、缩小范围或简化表达式后重试。')}
    const value:Evaluator=(x,y,z)=>{
      if(++evaluations>70000)throw Error('此曲面已到 70000 次求值上限，请降低质量。')
      if(!(evaluations%128))check()
      bindings.set('x',x);bindings.set('y',y);if(implicit)bindings.set('z',z)
      try{const v=f.run(bindings);return Math.abs(v)>1e100?NaN:v}catch{return NaN}
    }
    const capped=Symbol('triangle budget')
    const put=(a:V3,b:V3,c:V3)=>{
      const ux=(b[0]-a[0])/span,uy=(b[1]-a[1])/span,uz=(b[2]-a[2])/span
      const vx=(c[0]-a[0])/span,vy=(c[1]-a[1])/span,vz=(c[2]-a[2])/span
      if(Math.hypot(uy*vz-uz*vy,uz*vx-ux*vz,ux*vy-uy*vx)<1e-17)return
      if(buf.length>=limit*9)throw capped
      buf.push(...a,...b,...c)
    }
    try {
      if(implicit)note=implicitMesh(input.box,n,value,put,check)
      else explicitMesh(input.box,n,value,put,check)
    }catch(e){if(e!==capped)throw e;note='已达三角形预算，仅显示部分曲面。'}
    if(!buf.length&&!note)note='此范围和网格内未解析到曲面；请调整范围、质量或表达式。'
    return {triangles:new Float64Array(buf),cells:n,evaluations,note}
  }
  const qualityIndex={low:0,normal:1,high:2}[input.quality]
  const fast=build(implicit?7:10,450,1400)
  const fine=build((implicit?[12,17,20]:[18,30,46])[qualityIndex],1250,MESH_LIMIT)
  return {fast,fine,normalized:f.normalized}
}
