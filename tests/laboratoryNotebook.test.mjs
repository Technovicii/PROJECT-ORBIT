import test from 'node:test'
import assert from 'node:assert/strict'
import {applyFormula,evaluate,formulaNames} from '../src/laboratory/tools/math/calculator.ts'
import {addCalculation,configureHistory,emptyNotebook,HISTORY_MAX,notebookKey,readNotebook,saveFormula,storeNotebook} from '../src/laboratory/tools/math/notebook.ts'
const disk=()=>{const data=new Map();return {data,getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)}}
const formula={id:'abc',name:'圆截面积',expression:'π×(d/2)^2',angle:'DEG'}
test('单一语法：公式只替换变量 token，保留科学计数、常量、函数和负数优先级',()=>{
  assert.deepEqual(formulaNames('π×(d/2)^2'),['d'])
  assert.deepEqual(applyFormula(formula.expression,'DEG',new Map([['d',10]])),{raw:25*Math.PI,preview:'π×((10)/2)^2'})
  for(const expr of ['sqrt(x-55)','1/d','sin(d)','1e-2*a+B−b','(-r)^2+r^2','√(x)']) {
    const values=new Map(formulaNames(expr).map(n=>[n,n==='x'?81:-7]))
    for(const mode of ['DEG','RAD']){
      const {raw,preview}=applyFormula(expr,mode,values)
      assert.equal(evaluate(preview,mode),raw)
    }
  }
  assert.deepEqual(formulaNames('sin(π/2)+E'),[])
  assert.notEqual(applyFormula('sin(x)','RAD',new Map([['x',30]])).raw,applyFormula('sin(x)','DEG',new Map([['x',30]])).raw)
})
test('变量拒绝内置覆盖、表达式作为数值、无穷、缺值或未用值；语法与复杂度有界',()=>{
  for(const [n,v] of [['pi',1],['e',0],['sin',3],['x',Infinity],['x',NaN],['x','1+2'],['constructor',1],['__proto__',2],['y',3]]){
    assert.throws(()=>applyFormula('π+x','RAD',new Map([['x',4],[n,v]])))
  }
  assert.throws(()=>applyFormula('sin(theta)','RAD',new Map()),/变量/)
  for(const s of ['x(y)','alert(1)','x.y','x=1','x;2','A+B+C+D+F+G+H+I+J','('.repeat(41)+'x'+')'.repeat(41),'x+'.repeat(300)+'x','abcdefghijklmnopq','1e999+x'])assert.throws(()=>formulaNames(s),s)
  assert.throws(()=>applyFormula('1/d','DEG',new Map([['d',0]])),/除以零/)
})
test('计算器存储默认无写入，只存显式收藏和开启时写入的计算；验证编辑、重名与记录上限',()=>{
  const s=disk(),add=(b,h)=>b.enabled?{...b,history:addCalculation(b.history,h,b.limit)}:b
  const h={expression:'123+4',angle:'DEG',raw:127}
  storeNotebook(s,b=>add(b,h));assert.equal(s.data.size,0)
  storeNotebook(s,b=>saveFormula(b,{...formula,unknownPrivate:'secret'}));assert.doesNotMatch(s.data.get(notebookKey),/secret|123\+4/)
  assert.throws(()=>storeNotebook(s,b=>saveFormula(b,{...formula,id:'new'})),/同名/)
  storeNotebook(s,b=>saveFormula(b,{...formula,name:'面积一'},true));assert.equal(readNotebook(s).formulas[0].name,'面积一')
  assert.throws(()=>storeNotebook(s,b=>saveFormula(b,{...formula,id:'gone'},true)),/删除/)
  for(const bad of [0,2.2,NaN,HISTORY_MAX+1])assert.throws(()=>configureHistory(emptyNotebook(),bad,true))
  storeNotebook(s,b=>configureHistory(b,2,true));storeNotebook(s,b=>add(b,h))
  for(const expression of ['1','2','2'])storeNotebook(s,b=>add(b,{expression,angle:'RAD',raw:Number(expression)}))
  assert.deepEqual(readNotebook(s).history.map(h=>h.raw),[2,1])
  storeNotebook(s,b=>configureHistory(b,2,false));const before=s.data.get(notebookKey)
  storeNotebook(s,b=>add(b,h));assert.equal(s.data.get(notebookKey),before)
  storeNotebook(s,b=>configureHistory(b,2,false,true));assert.deepEqual(readNotebook(s).history,[])
})
test('损坏数据不写回；配额失败传播，既有收藏保留',()=>{
  const s=disk();s.setItem(notebookKey,'{"version":2}')
  assert.throws(()=>storeNotebook(s,b=>saveFormula(b,formula)),/未被覆盖/);assert.equal(s.getItem(notebookKey),'{"version":2}')
  s.data.clear();storeNotebook(s,b=>saveFormula(b,formula))
  assert.throws(()=>storeNotebook({...s,setItem(){throw new DOMException('full','QuotaExceededError')}},b=>saveFormula(b,{...formula,name:'未存入'},true)),/full/)
  assert.equal(readNotebook(s).formulas[0].name,formula.name)
})
