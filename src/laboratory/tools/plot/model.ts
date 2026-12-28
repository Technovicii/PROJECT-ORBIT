import type {AngleMode} from '../math/calculator.ts'
import {compilePlotFormula} from './formula.ts'
import {sampleContour} from './contour.ts'

export const COLORS=['#308ce7','#c76826','#ac51bd','#268c78','#bf5064','#7474bd']
export const MAX_CURVES=6
export type Quality='low'|'standard'|'high'
export type Curve={id:string;kind:'explicit'|'polar'|'inverse'|'parametric'|'implicit';expr:string;exprY?:string;angle?:AngleMode;quality?:Quality;color:string;dash:boolean;visible:boolean;min:string;max:string}
export type Param={min:string;max:string;step:string;value:string}
export type Point=[number,number]
export type View={left:number;right:number;bottom:number;top:number;width:number;height:number}
export const parameterDefault:Param={min:'-5',max:'5',step:'0.1',value:'1'}
export function newCurve(i:number):Curve{return {id:crypto.randomUUID(),expr:i?'2*x':'x^2',kind:'explicit',color:COLORS[i%COLORS.length],dash:!!(i%2),visible:true,min:'',max:''}}
export const defaults:Curve[]=[{id:'first',expr:'x^2',kind:'explicit',color:COLORS[0],dash:false,visible:true,min:'',max:''},{id:'second',expr:'2*x',kind:'explicit',color:COLORS[1],dash:true,visible:true,min:'',max:''}]
export const numberText=(n:number)=>Number(n.toPrecision(7)).toString()
export const normalize=(s:string)=>s.replaceAll('θ','theta').replaceAll('²','^2').replaceAll('³','^3')
export const axisVariable=(c:Curve)=>({explicit:'x',inverse:'y',parametric:'t',polar:'theta',implicit:'x'}[c.kind])
const axes=['x','y','z','t','theta']
function formulas(c:Curve,angle:AngleMode){
  const subject={explicit:'y',inverse:'x',polar:'r',implicit:'implicit',parametric:'x'} as const
  const f=compilePlotFormula(c.expr,angle,subject[c.kind])
  const g=c.kind==='parametric'?compilePlotFormula(c.exprY??'',angle,'y'):undefined
  const independent=c.kind==='implicit'?['x','y']:[axisVariable(c)]
  const names=[...new Set([...f.names,...(g?.names??[])])]
  const wrong=names.find(n=>(axes.includes(n)&&!independent.includes(n))||(c.kind==='polar'&&n==='r'))
  if(wrong)throw Error('当前模式不使用 '+wrong+'；自变量为 '+independent.join('、')+'。请修改公式或切换类型。')
  if(names.length>8)throw Error('每条曲线最多 8 个不同变量。')
  return {f,g,names:names.filter(n=>!independent.includes(n))}
}
export function variableNames(c:Curve,angle:AngleMode){return formulas(c,c.angle??angle).names}
export function curvePreview(c:Curve,angle:AngleMode){
  const {f,g}=formulas(c,c.angle??angle)
  if(g)return 'x='+f.normalized+', y='+g.normalized
  if(c.kind==='implicit')return f.normalized+'=0'
  return (c.kind==='inverse'?'x=':c.kind==='polar'?'r=':'y=')+f.normalized
}
function numeric(s:string){return s.trim()!==''?Number(s):NaN}
export function checkParam(p:Param){
  const [lo,hi,by,value]=[p.min,p.max,p.step,p.value].map(numeric)
  if(![lo,hi,by,value].every(Number.isFinite)||lo>=hi||!Number.isFinite(hi-lo)||by<=0||by>hi-lo||value<lo||value>hi)throw Error('参数上下界、步长或当前值无效。')
  return value
}
function bound(text:string,automatic:number,angle:AngleMode){
  if(!text.trim())return automatic
  const expr=compilePlotFormula(text,angle)
  if(expr.names.length)throw Error('区间端点须为不含变量的有限数。')
  return expr.run(new Map())
}
export function compileCurve(c:Curve,angle:AngleMode,params:Record<string,Param>,_view:View){
  angle=c.angle??angle
  const {f,g,names}=formulas(c,angle), variable=axisVariable(c), bindings=new Map<string,number>()
  for(const name of names)bindings.set(name,checkParam(Object.hasOwn(params,name)?params[name]:parameterDefault))
  const polar=c.kind==='polar',finiteDomain=polar||c.kind==='parametric'
  const min=bound(c.min,finiteDomain?0:-Infinity,angle), max=bound(c.max,finiteDomain?(angle==='RAD'?2*Math.PI:360):Infinity,angle)
  if(!(max>min)||(finiteDomain&&!Number.isFinite(max-min)))throw Error('定义区间须从小到大，且长度有限。')
  const val=(t:number)=>{bindings.set(variable,t);try{return f.run(bindings)}catch{return NaN}}
  const field=(x:number,y:number)=>{bindings.set('x',x);bindings.set('y',y);try{return f.run(bindings)}catch{return NaN}}
  const at=(t:number):Point|null=>{
    const r=val(t)
    if(!Number.isFinite(r))return null
    if(g){try{return [r,g.run(bindings)]}catch{return null}}
    const theta=angle==='RAD'?t:t*(Math.PI/180)
    return polar?[r*Math.cos(theta),r*Math.sin(theta)]:c.kind==='inverse'?[r,t]:[t,r]
  }
  return {min,max,at,val,field,kind:c.kind,quality:c.quality??'standard',polar,finiteDomain}
}
type Compiled=ReturnType<typeof compileCurve>
export type Row={id:string; paths:Point[][]; error?:string; note?:string; limited?:boolean}
export type PlotRequest={curves:Curve[];angle:AngleMode;params:Record<string,Param>;view:View;pair:[string,string]|null;quick:boolean}
export type PlotResult={rows:Row[];roots:Point[];overlap:boolean;message:string;evals:number}
export function screen(p:Point,v:View):Point{return [(p[0]-v.left)/(v.right-v.left)*v.width,(v.top-p[1])/(v.top-v.bottom)*v.height]}
export function world(p:Point,v:View):Point{return [v.left+(v.right-v.left)*p[0]/v.width,v.top-(v.top-v.bottom)*p[1]/v.height]}
// Flatten only segments verified by an internal sample: at maximum depth an unresolved
// discontinuity is a break, not a straight line between unrelated values.
function sample(c:Compiled,v:View,quick:boolean,budget:()=>boolean){
  const inverse=c.kind==='inverse'
  const min=c.finiteDomain?c.min:Math.max(c.min,inverse?v.bottom:v.left),max=c.finiteDomain?c.max:Math.min(c.max,inverse?v.top:v.right)
  const paths:Point[][]=[];let stroke:Point[]|null=null,limited=false,continuityBreak=false,hasValue=false
  if(!(min<max))return {paths,limited}
  const factor=c.quality==='high'?1.55:c.quality==='low'?.65:1
  const strips=Math.max(32,Math.min(700,Math.ceil((inverse?v.height:v.width)*factor/(quick?14:5)))),tolerance=(quick?2.7:.65)/factor
  function visit(a:number,b:number,pa:Point|null,pb:Point|null,d:number){
    if(!budget()){limited=true;stroke=null;return}
    const m=a+(b-a)/2,pm=c.at(m)
    if(pa||pm||pb)hasValue=true
    if(!pa&&!pb&&!pm){stroke=null;return}
    let err=Infinity
    if(pa&&pb&&pm){
      const [xa,ya]=screen(pa,v),[xb,yb]=screen(pb,v),[xm,ym]=screen(pm,v)
      err=Math.max(Math.abs(xm-(xa/2+xb/2)),Math.abs(ym-(ya/2+yb/2)))
      // All three off the same edge: omit invisible geometry rather than burning the budget.
      if((Math.min(ya,yb,ym)>v.height+3)||(Math.max(ya,yb,ym)<-3)||(Math.min(xa,xb,xm)>v.width+3)||(Math.max(xa,xb,xm)<-3)){stroke=null;return}
    }
    if(err>tolerance||!pa||!pb){
      if(d>=(quick?5:10)||m===a||m===b){continuityBreak=true;stroke=null;return}
      visit(a,m,pa,pm,d+1);if(!limited)visit(m,b,pm,pb,d+1);return
    }
    if(!stroke){stroke=[pa];paths.push(stroke)}
    stroke.push(pb)
  }
  let t=min,pt=c.at(min)
  for(let i=1;i<=strips&&!limited;i++){const b=i===strips?max:min+(max-min)*(i/strips),pb=c.at(b);visit(t,b,pt,pb,0);t=b;pt=pb}
  return {paths,limited,note:!hasValue&&!limited?'当前区间没有采到有限实数值。':continuityBreak?'未能解析的局部区间已断开。':undefined}
}
function intersections(a:Compiled,b:Compiled,v:View,budget:()=>boolean){
  const left=Math.max(v.left,a.min,b.min),right=Math.min(v.right,a.max,b.max)
  const roots:Point[]=[];let overlap=false,limited=false
  const none=()=>({roots,overlap,limited})
  if(left>right||a.kind!=='explicit'||b.kind!=='explicit')return none()
  const f=(x:number)=>{if(!budget()){limited=true;return NaN}return a.val(x)-b.val(x)}
  const keep=(x:number,neighbourResidual=0)=>{
    const y=a.val(x),z=b.val(x),err=Math.abs(y-z)
    if(!Number.isFinite(y)||!Number.isFinite(z)||y<v.bottom||y>v.top)return
    const tol=Math.max(2*Number.EPSILON*Math.max(Math.abs(y),Math.abs(z)),1e-12*Math.min(1,neighbourResidual))
    if(err>tol||roots.some(([u])=>Math.abs(u-x)<=Math.max(16*Number.EPSILON*Math.abs(x),(v.right-v.left)*1e-8)))return
    if(roots.length<64)roots.push([x,y]);else limited=true
  }
  if(left===right){keep(left);return none()}
  if(left<0&&right>0&&f(0)===0){const probe=(right-left)*1e-7;if(f(-probe)!==0&&f(probe)!==0)keep(0)}
  const n=Math.max(180,Math.min(900,Math.floor(v.width))), xs=Array.from({length:n+1},(_,i)=>left+(right-left)*i/n), ys=xs.map(f)
  for(let i=0;i<=n&&!limited;i++){
    const y=ys[i];if(!Number.isFinite(y))continue
    if(y===0){
      let j=i+1;while(j<=n&&ys[j]===0)j++
      if(j-i>=3){overlap=true;i=j-1;continue}
      keep(xs[i]);continue
    }
    if(i&&Number.isFinite(ys[i-1])&&Math.sign(y)===-Math.sign(ys[i-1])){
      let lo=xs[i-1],hi=xs[i],sign=Math.sign(ys[i-1]),valid=true
      for(let k=0;k<64;k++){const mid=lo+(hi-lo)/2,r=f(mid);if(!Number.isFinite(r)){valid=false;break}if(r===0){lo=hi=mid;break}if(mid===lo||mid===hi)break;if(Math.sign(r)===sign)lo=mid;else hi=mid}
      if(valid){const x=Math.abs(f(lo))<=Math.abs(f(hi))?lo:hi;keep(x,Math.min(Math.abs(ys[i-1]),Math.abs(y)))}
    }
    if(i<n&&i>0&&Number.isFinite(ys[i-1])&&Number.isFinite(ys[i+1])&&Math.abs(y)<=Math.abs(ys[i-1])&&Math.abs(y)<Math.abs(ys[i+1])){
      // Minimize |f-g| around a local minimum to catch tangencies without a sign change.
      let l=xs[i-1],r=xs[i+1]
      for(let k=0;k<55;k++){const m=l+(r-l)/3,h=r-(r-l)/3,fm=Math.abs(f(m)),fh=Math.abs(f(h));if(!Number.isFinite(fm)||!Number.isFinite(fh)){l=r=NaN;break}if(fm<fh)r=h;else l=m}
      if(Number.isFinite(l))keep((l+r)/2,Math.min(Math.abs(ys[i-1]),Math.abs(ys[i+1])))
    }
  }
  roots.sort((u,w)=>u[0]-w[0]);return none()
}
export function computePlot(q:PlotRequest):PlotResult{
  const {view:v,quick}=q,rows:Row[]=[],compiled=new Map<string,Compiled>();let evals=0
  if(![v.left,v.right,v.bottom,v.top,v.width,v.height].every(Number.isFinite)||!Number.isFinite(v.right-v.left)||!Number.isFinite(v.top-v.bottom)||v.right<=v.left||v.top<=v.bottom||v.width<=0||v.height<=0||v.width>4096||v.height>4096)throw Error('绘图范围无效。')
  const started=performance.now(),deadline=started+(quick?180:850)
  const curves=q.curves.slice(0,MAX_CURVES)
  let visibleLeft=curves.filter(c=>c.visible).length
  for(const c of curves){
    const shares=visibleLeft
    if(c.visible)visibleLeft--
    try{
      const parsed=compileCurve(c,q.angle,q.params,v);compiled.set(c.id,parsed)
      if(c.visible){
        let count=0
        // Reserve a time slice for later valid rows even if the first row is expensive.
        const now=performance.now(),rowDeadline=now+Math.max(0,deadline-now)/(shares+(q.pair&&!quick?.5:0))
        const cap=quick?2300:c.kind==='implicit'?22000:11000
        const budget=()=>{if(count>=cap||performance.now()>=rowDeadline)return false;count++;evals++;return true}
        const shape=c.kind==='implicit'
          ?sampleContour(parsed.field,v,parsed.min,parsed.max,parsed.quality,quick,budget)
          :sample(parsed,v,quick,budget)
        rows.push({id:c.id,...shape})
      }
    }catch(e){rows.push({id:c.id,paths:[],error:e instanceof Error?e.message:'表达式无效。'})}
  }
  let message='',roots:Point[]=[],overlap=false
  if(q.pair&&!quick){const a=compiled.get(q.pair[0]),b=compiled.get(q.pair[1])
    if(a&&b&&a!==b&&a.kind==='explicit'&&b.kind==='explicit'&&q.pair.every(id=>q.curves.some(c=>c.id===id&&c.visible))){
      let count=0;const out=intersections(a,b,v,()=>{evals++;return ++count<20000&&performance.now()<deadline})
      roots=out.roots;overlap=out.overlap
      message=(overlap?'检测到重合区段，不能列举其中的交点。':'')+(out.limited?'交点搜索已达到预算。':'')+(roots.length?'找到 '+roots.length+' 个候选交点。':'未确认孤立交点。')
    }else message='请选择两条不同、有效且可见的显函数。'
  }
  return {rows,roots,overlap,message,evals}
}
