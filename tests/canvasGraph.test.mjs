import assert from 'node:assert/strict'
import test from 'node:test'
import { createNode, checkedNode } from '../src/canvas/nodes.ts'
import { createEdge, checkedEdge, edgeKey, edgeEqual, validateGraph, validateMindForest } from '../src/canvas/edges.ts'
const id='graph-test'
const point=(x,y)=>({kind:'point',x,y})
const target=(nodeId,anchor='auto')=>({kind:'node',nodeId,anchor})
const mind=(name,parentId=null,order=0)=>({...createNode('mind',id,{x:0,y:0}),id:name,parentId,order})
const map=nodes=>new Map(nodes.map(n=>[n.id,n]))

test('导图结构严格校验，普通边允许环；拒绝重复、孤立、跨板、自连、零长度边',()=>{
  const r=mind('r'), a=mind('a','r',0), b=mind('b','r',1)
  const nodes=map([r,a,b])
  assert.deepEqual(validateMindForest(nodes),new Map([['r','r'],['a','r'],['b','r']]))
  const e=createEdge(id,target('a','top'),target('b','bottom')), rev=createEdge(id,e.to,e.from)
  assert.doesNotThrow(()=>validateGraph(nodes,[e,rev],id))
  assert.equal(edgeKey(e),edgeKey({...rev,arrow:'start'}))
  assert.equal(edgeEqual(e,{...e,from:{...e.from}}),true)
  for(const edge of [createEdge(id,target('a'),target('a','left')),createEdge(id,point(-4,2),point(-4,2)),
    {...e,from:point(Infinity,2)},{...e,stroke:'url(http://invalid.example)'},{...e,path:'unknown'}])assert.throws(()=>checkedEdge(edge,id))
  assert.throws(()=>validateGraph(nodes,[e,{...rev,arrow:'start',label:'different'}],id),/相同端点/)
  assert.doesNotThrow(()=>validateGraph(nodes,[e,{...rev,arrow:'start',dash:true}],id))
  assert.throws(()=>validateGraph(nodes,[createEdge(id,target('missing'),point(2,3))],id),/不存在/)
  assert.throws(()=>validateGraph(map([r,a,{...b,boardId:'other'}]),[e],id),/层级异常|不属于/)
  assert.throws(()=>checkedNode({...a,order:-1},id))
  for(const list of [[{...r,parentId:'b'},a,b],[r,a,{...b,order:0}],[r,{...a,parentId:'missing'}],[r,{...a,parentId:a.id}]]){
    assert.throws(()=>validateMindForest(map(list)),/层级异常/)
  }
})

test('二万层导图迭代验证无栈溢出，深链加环拒绝且稳定根索引',()=>{
  const root=mind('0')
  const rows=[root,...Array.from({length:20000},(_,i)=>({...root,id:String(i+1),parentId:String(i)}))]
  const roots=validateMindForest(map(rows))
  assert.equal(roots.size,20001);assert.equal(roots.get('20000'),'0')
  rows[0]={...root,parentId:'20000'}
  assert.throws(()=>validateMindForest(map(rows)),/循环/)
})
