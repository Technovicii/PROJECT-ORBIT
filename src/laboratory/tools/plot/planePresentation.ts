import type {Curve} from './model.ts'
export type PlaneMode='plane'|'polar'
export type StudioMode=PlaneMode|'surface'
export const curveLabels:Record<Curve['kind'],{type:string;prefix:string;axis:string}>={
  explicit:{type:'显函数 y=f(x)',prefix:'y =',axis:'自变量 x'},
  inverse:{type:'横向显函数 x=f(y)',prefix:'x =',axis:'自变量 y'},
  polar:{type:'极坐标 r=f(θ)',prefix:'r =',axis:'极角 θ（可写 theta）'},
  parametric:{type:'参数曲线 x(t), y(t)',prefix:'x(t) =',axis:'参数 t'},
  implicit:{type:'隐式曲线 F(x,y)=0',prefix:'F(x,y)',axis:'变量 x、y'},
}
export function curveLegend(c:Curve){
  const raw=c.expr
  if(c.kind==='parametric')return (raw.includes('=')?raw:'x(t) = '+raw)+'，'+((c.exprY??'').includes('=')?c.exprY:'y(t) = '+(c.exprY??''))
  if(raw.includes('=')||c.kind==='implicit')return raw
  return (c.kind==='polar'?'r(θ) = ':c.kind==='inverse'?'x = ':'y = ')+raw
}
export type PlaneExample={name:string;draft:Pick<Curve,'kind'|'expr'>&Partial<Pick<Curve,'min'|'max'|'exprY'>>}
export const planeExamples:PlaneExample[]=[
  {name:'对数',draft:{kind:'explicit',expr:'y=log(x)'}},
  {name:'指数',draft:{kind:'explicit',expr:'y=e^x'}},
  {name:'斜线与正弦',draft:{kind:'explicit',expr:'y=x+sin(x)'}},
  {name:'余切',draft:{kind:'explicit',expr:'y=cot(x)'}},
  {name:'横向抛物线',draft:{kind:'inverse',expr:'x=y^2'}},
  {name:'单位圆',draft:{kind:'parametric',expr:'cos(t)',exprY:'sin(t)'}},
  {name:'隐式圆',draft:{kind:'implicit',expr:'x^2+y^2=4'}},
  {name:'双曲线',draft:{kind:'implicit',expr:'x^2-y^2=1'}},
]
export const polarExamples:PlaneExample[]=[
  {name:'心形线',draft:{kind:'polar',expr:'r=1+cos(θ)'}},
  {name:'三叶玫瑰',draft:{kind:'polar',expr:'r=2sin(3θ)'}},
  {name:'阿基米德螺线',draft:{kind:'polar',expr:'r=θ'}},
  {name:'教材极坐标',draft:{kind:'polar',expr:'5cos(θ)-cos(5θ)'}},
]
