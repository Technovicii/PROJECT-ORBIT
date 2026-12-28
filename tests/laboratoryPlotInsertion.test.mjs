import test from 'node:test'
import assert from 'node:assert/strict'
import {insertFormulaToken,usualFunctions,otherFunctions,symbols} from '../src/laboratory/tools/plot/formulaInsertion.ts'
test('数学键盘在 DOM 选区替换或在光标插入，函数光标定位到括号内',()=>{
  assert.deepEqual(insertFormulaToken('1+x^2',2,3,'cos'),{value:'1+cos()^2',caret:6})
  assert.deepEqual(insertFormulaToken('sin(θ)',4,5,'π'),{value:'sin(π)',caret:5})
  assert.deepEqual(insertFormulaToken('x+2',2,2,'分数'),{value:'x+()/()2',caret:3})
  assert.deepEqual(insertFormulaToken('a',1,0,'()'),{value:'()',caret:1})
  for(const t of [...usualFunctions,...otherFunctions,...symbols])assert.notEqual(insertFormulaToken('',0,0,t),null)
})
test('输入上限拒绝整次插入，不覆盖或截断选区；未知键不生成语法',()=>{
  assert.equal(insertFormulaToken('x'.repeat(512),12,12,'sqrt'),null)
  assert.equal(insertFormulaToken('a',0,1,'arbitrary'),null)
  assert.deepEqual(insertFormulaToken('x'.repeat(512),512,506,'sqrt'),{value:'x'.repeat(506)+'sqrt()',caret:511})
})

import {parseDraft} from '../src/laboratory/tools/plot/planeDraft.ts'
const snapshot={version:1,mode:'plane',angle:'RAD',params:{a:{min:'-2',max:'3',value:'1',step:'0.1'}},curves:[
  {id:'apple',kind:'polar',expr:'5cosθ-cos5θ',color:'#308ce7',dash:false,visible:true,min:'',max:''}]}
test('刷新快照保留原文且仅限各模式有效字段；损坏载荷不能覆盖本次会话',()=>{
  const source=structuredClone(snapshot)
  source.curves[0].extra='not-saved'
  const restored=parseDraft(JSON.stringify(source),'plane')
  assert.equal(restored.curves[0].expr,'5cosθ-cos5θ');assert.ok(!('extra' in restored.curves[0]))
  assert.equal(parseDraft(JSON.stringify(source),'polar'),null)
  for(const change of [s=>s.curves.push(s.curves[0]),s=>s.curves[0].quality='unbounded',s=>s.params.constructor=s.params.a,
    s=>s.curves[0].expr='x'.repeat(513),s=>s.curves[0].kind='other',s=>s.curves[0].color='<svg>',s=>s.angle='foo']){
    const copy=structuredClone(snapshot);change(copy);assert.equal(parseDraft(JSON.stringify(copy),'plane'),null)
  }
  assert.equal(parseDraft('not JSON','plane'),null)
})
