import test from 'node:test'
import assert from 'node:assert/strict'
import {compilePlotFormula} from '../src/laboratory/tools/plot/formula.ts'
import {compileFormula,evaluate} from '../src/laboratory/tools/math/calculator.ts'
import {compileCurve,computePlot,curvePreview,defaults,variableNames} from '../src/laboratory/tools/plot/model.ts'

const view={left:-4,right:4,bottom:-4,top:4,width:720,height:540}
const cv=(kind,expr,extra={})=>({...defaults[0],kind,expr,...extra})
const run=(...curves)=>computePlot({curves,pair:null,params:{},angle:'RAD',view,quick:false})
const near=(a,b,t=1e-9)=>assert.ok(Number.isFinite(a)&&Math.abs(a-b)<=t, a+' ≠ '+b)

test('θ 为参数而非文本：手写、函数与系数简写、ASCII/Unicode 及 r= 的同一语法树语义',()=>{
  for(const source of ['5cos(θ)-cos(5θ)','5cosθ-cos5θ','r=5cos(θ)-cos(5θ)','5cos(theta)-cos(5theta)','5costheta-cos5theta']){
    const curve=Object.freeze(cv('polar',source)),formula=compilePlotFormula(source,'RAD','r')
    assert.equal(curve.expr,source);assert.equal(formula.normalized,'5*cos(theta)-cos(5*theta)')
    assert.deepEqual(formula.names,['theta']);assert.deepEqual(variableNames(curve,'RAD'),[])
    const prepared=compileCurve(curve,'RAD',{},view)
    for(const t of [0,.12,1,2.375,Math.PI,6.28]){
      const r=5*Math.cos(t)-Math.cos(5*t)
      near(prepared.val(t),r);near(prepared.at(t)[0],r*Math.cos(t));near(prepared.at(t)[1],r*Math.sin(t))
    }
    assert.equal(curve.expr,source)
  }
  const f=compilePlotFormula('cos(5θ)','DEG','r')
  near(f.run(new Map([['theta',36]])),-1)
  for(const [s,n] of [['r=1+cos(θ)',1],['r=2sin(3θ)',-2],['r=θ',90]]){
    const g=compileCurve(cv('polar',s),'DEG',{},view);near(g.val(90),n)
  }
})
test('同一优先级 AST：绘图完整函数表、角度回转、负指数、规范预览与旧计算器隔离',()=>{
  const f=(s)=>compilePlotFormula(s,'RAD').run(new Map())
  for(const [s,n] of [['cot(π/4)',1],['sec(π)',-1],['csc(π/2)',1],['asin(1)+acos(0)',Math.PI],['atan(1)',Math.PI/4],
    ['sinh(1)+cosh(1)',Math.E],['tanh(1)',Math.tanh(1)],['exp(1)',Math.E],['floor(1.9)+ceil(2.1)',4],
    ['log(100)+ln(e)+sqrt(4)+abs(-3)',8],['2(1+2)(1+1)',12],['-2²+2^-3',-3.875],['2^3^2',512]])near(f(s),n)
  near(compilePlotFormula('asin(1)+atan(1)','DEG').run(new Map()),135)
  for(const x of ['cot(0)','csc(0)','sec(π/2)','ln(-1)','log(0)','asin(2)','1/0','exp(1000)'])assert.throws(()=>f(x))
  assert.throws(()=>evaluate('2π','RAD'));assert.throws(()=>compileFormula('sinθ','RAD'))
  assert.equal(curvePreview(cv('implicit','x^2+3y^2=2y-1'),'RAD'),'(x^2+3*y^2)-(2*y-1)=0')
})
test('方程规范化保持两侧与字符定位；拒绝未知语法、歧义、复杂度超限与错误模式',()=>{
  const g=compilePlotFormula('x^2+3y^2=2z^2-1','RAD','implicit')
  near(g.run(new Map([['x',1],['y',2],['z',3]])),-4)
  for(const [source,mode,pos] of [['y=x','r',2],['z=x=y','z',4],['r=cos(θ)+@','r',10],['r=cosθ^2','r',7],['bad(1)','value',1],['r=','r',2]]){
    assert.throws(()=>compilePlotFormula(source,'RAD',mode),e=>e.message.includes('第 '+pos+' 个字符'),source)
  }
  for(const s of ['x'.repeat(513),Array(180).fill('x').join('+'),'('.repeat(40)+'x'+')'.repeat(40),'x+y+z+t+a+b+c+d+f','1..2','(x))','x²³','__proto__','1e999'])assert.throws(()=>compilePlotFormula(s,'RAD'),s)
  assert.throws(()=>compilePlotFormula('(x=2)+3','RAD','implicit'),/等号须在括号外/)
  assert.throws(()=>compileCurve(cv('polar','r=r+1'),'RAD',{},view),/不使用 r/)
  assert.throws(()=>compileCurve(cv('polar','x^2'),'RAD',{},view),/不使用 x/)
  assert.throws(()=>compileCurve(cv('explicit','y^2'),'RAD',{},view),/不使用 y/)
  assert.throws(()=>compileCurve(cv('inverse','y=x^2'),'RAD',{},view),/模式/)
  assert.deepEqual(variableNames(cv('parametric','a*cos(t)',{exprY:'b*sin(t)+a'}),'RAD'),['a','b'])
})
test('教材二维四式与横向函数：数值、定义域、切断所有可见 cot 渐近线',()=>{
  const kinds=['y=log(x)','y=e^x','y=x+sin(x)','y=cot(x)']
  for(const [i,expr] of kinds.entries()){
    const f=compileCurve(cv('explicit',expr),'RAD',{},view)
    near(f.val(.75),[Math.log10(.75),Math.exp(.75),.75+Math.sin(.75),1/Math.tan(.75)][i])
    const [row]=run(cv('explicit',expr)).rows;assert.ok(!row.error&&row.paths.length)
    if(i===0)assert.ok(row.paths.flat().every(([x])=>x>0))
    if(i===3)for(const pole of [-Math.PI,0,Math.PI])for(const path of row.paths)assert.ok(path.every(([x])=>x<pole)||path.every(([x])=>x>pole))
  }
  const inv=cv('inverse','x=y^2',{min:'0',max:'1'}),g=compileCurve(inv,'RAD',{},view)
  assert.deepEqual(g.at(.5),[.25,.5]);const pts=run(inv).rows[0].paths.flat()
  assert.ok(pts.length>4);for(const [x,y] of pts){assert.ok(y>=0&&y<=1);near(x,y*y)}
})
test('参数圆作为单行双表达式、改 t 区间与段精度，局部错误隔离',()=>{
  const row=cv('parametric','x=cos(t)',{exprY:'y=sin(t)',min:'0',max:'π/2'})
  const q=run(row,cv('implicit','x=',{id:'second'}))
  assert.ok(!q.rows[0].error&&q.rows[1].error)
  const pts=q.rows[0].paths.flat()
  near(pts[0][0],1);near(pts.at(-1)[1],1);for(const [x,y] of pts){near(x*x+y*y,1);assert.ok(x>=-1e-9&&y>=-1e-9)}
  assert.ok(run({...row,quality:'high'}).rows[0].paths.flat().length>run({...row,quality:'low'}).rows[0].paths.flat().length)
  const bad=run({...row,exprY:'cos('},cv('explicit','2x',{id:'second'}));assert.ok(bad.rows[0].error&&bad.rows[1].paths.length)
})
test('有界隐式二维采样：圆、椭圆、双曲线和双边方程；与视窗及区间相交',()=>{
  for(const [expr,residual] of [['x^2+y^2=4',(x,y)=>x*x+y*y-4],['x^2/4+y^2=1',(x,y)=>x*x/4+y*y-1],['x^2-y^2=1',(x,y)=>x*x-y*y-1],['x^2+y^2=2y+1',(x,y)=>x*x+y*y-2*y-1]]){
    const result=run(cv('implicit',expr,{min:'-1.1',max:'1.7'})),row=result.rows[0]
    assert.ok(!row.error&&!row.limited&&row.paths.length>=20,expr)
    for(const [x,y] of row.paths.flat()){assert.ok(x>=-1.10000001&&x<=1.70000001&&y>=-4.00000001&&y<=4.00000001);near(residual(x,y),0,.021)}
    assert.ok(result.evals<22001)
  }
  for(const s of ['1/(x-.0145)=0','0=0','sqrt(-x^2-1)=0','x^2+y^2=-1']){
    const row=run(cv('implicit',s)).rows[0];assert.ok(!row.error&&row.note);assert.equal(row.paths.length,0,s)
  }
})
