import test from 'node:test'
import assert from 'node:assert/strict'
import { createNode } from '../src/canvas/nodes.ts'
import { createEdge, orderEdges } from '../src/canvas/edges.ts'
import { createGroup } from '../src/canvas/groups.ts'
import { layerMutation } from '../src/canvas/layerMutation.ts'
import { thumbnailPlan } from '../src/canvas/thumbnailPlan.ts'
const b='board', p=(x,y)=>({kind:'point',x,y}), n=(id,z,x=0)=>({...createNode('shape',b,{x,y:0}),id,z})
test('layer commands preserve render partition, group ordering and locked neighbour',()=>{
 const a=n('a',0),c=n('c',20),d={...n('d',40),locked:true},g={...createGroup(b),id:'g'},gb={...a,groupId:g.id},gc={...c,groupId:g.id}
 const e={...createEdge(b,p(0,0),p(20,20)),id:'e',z:10}
 let r=layerMutation([gb,gc,d],[e],[g],'group:g','front','nodes')
 assert.deepEqual(r.changes.map(c=>c.after.id),['a','c']);assert.ok(r.changes.every(c=>c.after.z>40));assert.equal(r.edgeChanges.length,0)
 assert.throws(()=>layerMutation([gb,gc,d],[e],[g],'node:d','back','nodes'),/锁定/)
 assert.throws(()=>layerMutation([gb,gc,d],[e],[g],'edge:e','insert','edges|node:a'),/跨/)
 assert.equal(layerMutation([gb,gc,d],[e],[g],'group:g','rename','卡车方案').groupChanges[0].after.name,'卡车方案')
 assert.equal(layerMutation([gb,gc,d],[e],[g],'node:d','lock').changes[0].after.locked,false)
})
test('edge order moves by z, legacy ties stay stable, no node partition rewrite',()=>{
 const a={...createEdge(b,p(0,0),p(20,20)),id:'a'},c={...createEdge(b,p(0,2),p(20,2)),id:'c'}
 const r=layerMutation([n('n',1)],[a,c],[],'edge:a','front','edges')
 assert.equal(r.changes.length,0);assert.equal(r.edgeChanges[0].after.id,'a')
 assert.deepEqual([r.edgeChanges[0].after,c].sort(orderEdges).map(e=>e.id),['c','a'])
})
test('thumbnail excludes group-hidden nodes, their connected lines and hidden tree descendants',()=>{
 const g={...createGroup(b),id:'g',hidden:true},a={...n('a',0,-90000),groupId:g.id},c={...n('c',1,-80000),groupId:g.id}
 const root={...createNode('mind',b,{x:0,y:0}),id:'r',hidden:true},child={...createNode('mind',b,{x:200,y:0}),id:'child',parentId:'r'}
 const visible={...n('v',3),locked:true},e={...createEdge(b,{kind:'node',nodeId:'a',anchor:'auto'},{kind:'node',nodeId:'v',anchor:'auto'}),id:'e'},shown={...createEdge(b,p(10,20),p(25,20)),id:'f'}
 const plan=thumbnailPlan([a,c,root,child,visible],[e,shown],[g])
 assert.deepEqual(plan.visible.map(x=>x.id),['v'])
 assert.deepEqual(plan.ordinary.map(x=>x.edge.id),['f']);assert.equal(plan.trees.length,0);assert.ok(plan.scale>0.5)
})
