import test from 'node:test'
import assert from 'node:assert/strict'
import {compileFormula,evaluate,applyFormula} from '../src/laboratory/tools/math/calculator.ts'
import {computePlot,defaults,compileCurve,checkParam,parameterDefault,world} from '../src/laboratory/tools/plot/model.ts'
import {cameraView,home,transform} from '../src/laboratory/tools/plot/view.ts'
const v={left:-6,right:6,bottom:-10,top:10,width:787,height:478}
const cv=(expr,id='first',extra={})=>({...defaults[0],expr,id,...extra})
const run=(a,b,extra={})=>computePlot({curves:[cv(a),cv(b,'second')],params:{},angle:'RAD',pair:['first','second'],view:v,quick:false,...extra})
const near=(a,b,t=1e-7)=>assert.ok(Math.abs(a-b)<t,JSON.stringify([a,b]))
test('共享白名单语法树重复计算：优先级、角度、百分数、根号和公式原始区间一致；不执行未知语法',()=>{
  for(const mode of ['RAD','DEG'])for(const expr of ['3^2^2','sin(x°)+log(10)+abs(-x)','√(x^2)+25%*x','1e-2*x+π×x','-x^2','2^-x']){
    const formula=compileFormula(expr,mode)
    for(let i=-6;i<=6;i++){const values=new Map(formula.names.map(n=>[n,i]));const point=applyFormula(expr,mode,values);assert.equal(formula.run(values),evaluate(point.preview,mode))}
  }
  for(const src of ['window.a','new Math()', 'x=1','x[0]','console(1)','1e999','('.repeat(38)+'x'+')'.repeat(38)])assert.throws(()=>compileFormula(src,'RAD'))
  assert.throws(()=>compileFormula('1/x','DEG').run(new Map([['x',0]])))
})
test('端点、普通和相切交点，重合区段不生成伪离散交点；极值残差不足不误报',()=>{
  const roots=run('x^2','2*x').roots;assert.equal(roots.length,2);near(roots[0][0],0);near(roots[1][0],2);near(roots[1][1],4)
  const touching=run('(x-.12345)^2','0');assert.equal(touching.roots.length,1);near(touching.roots[0][0],.12345)
  assert.deepEqual(run('x','x').roots,[]);assert.ok(run('x','x').overlap)
  assert.deepEqual(run('x+6','0').roots,[[-6,0]])
  assert.deepEqual(run('1e10+(x-.1234567)^2','1e10-0.00009',{view:{...v,bottom:1e10-1,top:1e10+6}}).roots,[])
})
test('定义区间与断点切开路径，单行语法失败不影响其余可见曲线',()=>{
  for(const d of ['0','.12345']){
    const o=run('1/(x-'+d+')','0');assert.deepEqual(o.roots,[])
    assert.ok(o.rows[0].paths.length>=2);for(const p of o.rows[0].paths)assert.ok(p.every(([x])=>x<+d)||p.every(([x])=>x>+d))
  }
  const o=run('1+(x','sqrt(x)');assert.match(o.rows[0].error,/括号/);assert.ok(!o.rows[1].error&&o.rows[1].paths.flat().every(([x])=>x>=0))
  assert.deepEqual(run('x','x',{curves:[cv('x','first',{min:'-1',max:'0'}),cv('x','second',{min:'0',max:'1'})]}).roots,[[0,0]])
})
test('共享参数、负半径及绘图预算和摄像机锚点',()=>{
  const args={a:{...parameterDefault,value:'2.5'}}
  assert.equal(compileCurve(cv('a*x^2'),'DEG',args,v).val(2),10)
  assert.throws(()=>checkParam({...parameterDefault,step:'0'}));assert.throws(()=>compileCurve(cv('x','a',{min:'1',max:'0'}),'RAD',{},v))
  for(const mode of ['DEG','RAD']){const pol=compileCurve(cv('1+cos(θ)','p',{kind:'polar'}),mode,{},v);assert.deepEqual(pol.at(0),[2,0]);const neg=compileCurve(cv('-2','p',{kind:'polar'}),mode,{},v);near(neg.at(mode==='DEG'?90:Math.PI/2)[1],-2)}
  const req={curves:Array.from({length:6},(_,i)=>cv('sin(12345*x)',String(i))),pair:null};const out=run('','',{...req,quick:true});assert.ok(out.evals<=6*2301);assert.equal(out.rows.length,6)
  const b=cameraView(home,880,492,true),a=[740,360],c=cameraView(transform(home,b,a,a,.4),880,492,true)
  near(world(a,b)[0],world(a,c)[0]);near(world(a,b)[1],world(a,c)[1]);near((c.right-c.left)/880,(c.top-c.bottom)/492)
})
