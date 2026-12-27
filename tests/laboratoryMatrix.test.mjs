import assert from 'node:assert/strict'
import test from 'node:test'
import {compute,formatted,identity,lostCells,numberCell,pasteGrid,resize,strings,tsv} from '../src/laboratory/tools/matrix/model.ts'
const A=[['1','2'],['3','4']], B=[['2','3'],['4','5']]
const result=(op,a=A,b=B,k='2')=>compute(op,a,b,k).values
test('所有基础运算按 A/B 顺序，单矩阵运算不要求填写另一矩阵',()=>{
  assert.deepEqual(result('add'),[[3,5],[7,9]])
  assert.deepEqual(result('sub'),[[-1,-1],[-1,-1]])
  assert.deepEqual(result('scaleA',A,[['']],'-2'),[[-2,-4],[-6,-8]])
  assert.deepEqual(result('scaleB'),[[4,6],[8,10]])
  assert.deepEqual(result('ab'),[[10,13],[22,29]])
  assert.deepEqual(result('ba'),[[11,16],[19,28]])
  assert.deepEqual(result('transA'),[[1,3],[2,4]])
  assert.deepEqual(result('transB',[['']],B),[[2,4],[3,5]])
  assert.throws(()=>result('ab',A,[['1','2']]),/A 的列数/)
  assert.throws(()=>result('ba',[['1','2']],B),/B 的列数/)
  assert.throws(()=>result('sub',A,[['1']]),/行数相同/)
  for(const op of ['detA','invA'])assert.throws(()=>result(op,[['1','2']]),/方阵/)
})
test('行交换和有界消元，行列式、逆矩阵、步骤与同精度写回，奇异保护',()=>{
  assert.equal(result('detA')[0][0],-2)
  assert.equal(result('detB')[0][0],-2)
  assert.equal(result('detA',[['0','2'],['1','2']])[0][0],-2)
  assert.equal(result('detB',[['']],identity(10))[0][0],1)
  assert.equal(result('invB',[['']],B).length,2)
  const inv=compute('invA',A,[['']],'')
  assert.equal(inv.steps.some(s=>s.includes('交换')),true)
  const product=result('ab',A,strings(inv.values))
  for(const [r,row] of product.entries())for(const [c,v] of row.entries())assert.ok(Math.abs(v-+(r===c))<1e-12)
  for(const g of [[['0']],[['1','2'],['2','4']]]){
    assert.deepEqual(result('detA',g),[[0]])
    assert.throws(()=>result('invA',g),/奇异/)
  }
  const near=[['1','1'],['1','1.0000000001']]
  assert.match(compute('invA',near,B,'').warning,/接近奇异/)
  assert.match(compute('detA',near,B,'').warning,/接近奇异/)
  assert.throws(()=>result('invA',[['1','1'],['1','1.0000000000000002']]),/精度/)
  const chain=Array.from({length:6},(_,i)=>Array.from({length:6},(_,j)=>i===j?'0.01':j===i+1?'1':'0'))
  assert.match(compute('detA',chain,B,'').warning,/接近奇异/)
  assert.match(compute('invA',chain,B,'').warning,/接近奇异/)
  assert.equal(compute('invA',[['1e-100','0'],['0','1e-100']],A,'').warning,'')
  assert.equal(compute('detA',[['1e200','0','0'],['0','1e200','0'],['0','0','1e-200']],A,'').values[0][0],1e200)
})
test('三角矩阵与其逆在 1–10 阶内相乘，乘积误差 <1e-11；不修改源网格',()=>{
  for(let n=1;n<=10;n++){
    const g=Array.from({length:n},(_,r)=>Array.from({length:n},(_,c)=>String(r===c?r+2:r<c?(3*r+7*c)%5-2:0)))
    const prior=structuredClone(g),swapped=n>1?[g[n-1],...g.slice(1,-1),g[0]]:g
    for(const a of [g,swapped]){
      const inverse=compute('invA',a,[['']],'')
      for(const [r,row] of result('ab',a,strings(inverse.values)).entries())for(const [c,x] of row.entries())assert.ok(Math.abs(x-+(r===c))<1e-11)
      assert.equal(inverse.steps.length>0,n<=3)
    }
    assert.deepEqual(g,prior)
  }
})
test('TSV 解析可扩张，CRLF、从选中格粘贴及错误坐标，超限原子拒绝',()=>{
  const initial=[['0']]
  assert.deepEqual(pasteGrid(initial,'A',0,0,'1\t2\r\n3\t4\r\n'),A)
  assert.deepEqual(pasteGrid(A,'B',1,1,'5\t6\n7\t8'),[['1','2',''],['3','5','6'],['','7','8']])
  const valid=Array.from({length:10},()=>Array(10).fill('2'))
  assert.deepEqual(pasteGrid(initial,'A',0,0,tsv(valid)),valid)
  for(const [s,re] of [['1\t2\n3',/第 2 行第 2 列/],['1\t\n3\t4',/第 1 行第 2 列/],['2\n1e999',/第 2 行第 1 列/],['3\t'.repeat(10)+'4',/第 1 行第 11 列/],['2\n'.repeat(10)+'3',/第 11 行第 1 列/],['7'.repeat(8100),/过大/]]){
    assert.throws(()=>pasteGrid(initial,'B',0,0,s),re)
    assert.deepEqual(initial,[['0']])
  }
  assert.equal(lostCells([['1',''],['','0']],1,1),1)
  assert.deepEqual(resize(A,1,3),[['1','2','']]);assert.deepEqual(A,[['1','2'],['3','4']])
  for(const d of [0,NaN,11,1.2])assert.throws(()=>resize(A,d,2))
})
test('缺项、非实数、数值溢出和下溢明确报错；显示舍入不污染源精度或 TSV',()=>{
  for(const s of ['','NaN','Infinity','0x11','--1','3/2','1e999','1e-999','4'.repeat(65)])assert.throws(()=>numberCell(s,'B 第 2 行第 1 列'),/第 2 行第 1 列/)
  assert.equal(numberCell(' -2E-2 ','k'),-0.02);assert.equal(numberCell('0e999','k'),0)
  assert.throws(()=>compute('ab',[['1',''],['0','1']],B,''),/A 第 1 行第 2 列/)
  assert.throws(()=>result('scaleA',[['1e308']],B,'10'),/范围/)
  assert.throws(()=>result('scaleA',[['1e-300']],B,'1e-99'),/过小/)
  assert.throws(()=>result('detA',[['1e-200','0'],['0','1e-200']]),/过小/)
  const x=result('invA',[['3']]);assert.equal(formatted(x[0][0],3),'0.333')
  assert.equal(tsv(strings(x)),String(1/3));assert.equal(tsv(strings(x,3)),'0.333')
  assert.notEqual(formatted(Number.MAX_VALUE,3),'Infinity')
  assert.throws(()=>formatted(0,0),/有效数字/)
})
