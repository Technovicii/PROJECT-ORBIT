import test from 'node:test'
import assert from 'node:assert/strict'
import {createNode,orderNodes} from '../src/canvas/nodes.ts'
import {createEdge,orderEdges} from '../src/canvas/edges.ts'
import {buildSelectionIndex} from '../src/canvas/selectionGeometry.ts'
import {menuLayers} from '../src/canvas/menuLayers.ts'
const b='synthetic-context-order'
const n=(id,z,extra={})=>({...createNode('shape',b,{x:z*8,y:0,width:44,height:44},z),id,...extra})
const edge=(id,z)=>({...createEdge(b,{kind:'point',x:0,y:z},{kind:'point',x:30,y:30}),id,z})
const apply=(a,changes)=>a.map(n=>changes.find(c=>c.before?.id===n.id)?.after??n)
test('多选快捷层序只修改被选中记录并保留相对序；锁定邻居在两个分区都不改动',()=>{
 const ns=[n('a',0),n('b',4,{locked:true}),n('c',7),n('d',11)],es=[edge('x',2),{...edge('y',8),locked:true},edge('z',9)]
 const idx=buildSelectionIndex(ns,es),keys=['node:a','node:c','edge:x','edge:z']
 const plan=menuLayers(idx,keys,'front')
 assert.deepEqual(apply(ns,plan.changes).sort(orderNodes).map(n=>n.id),['b','d','a','c'])
 assert.deepEqual(apply(es,plan.edgeChanges).sort(orderEdges).map(n=>n.id),['y','x','z'])
 assert.ok(!plan.changes.some(c=>c.before.id==='b')&&!plan.edgeChanges.some(c=>c.before.id==='y'))
 const back=menuLayers(idx,keys,'back')
 assert.deepEqual(apply(ns,back.changes).sort(orderNodes).map(n=>n.id),['a','c','b','d'])
 const lock=menuLayers(idx,keys,'lock');assert.equal(lock.changes.length,2);assert.equal(lock.edgeChanges.length,2)
 assert.ok([...lock.changes,...lock.edgeChanges].every(c=>c.after.locked&&!c.before.locked))
 assert.throws(()=>menuLayers(idx,['node:a','node:b'],'lock'),/锁定/)
})
