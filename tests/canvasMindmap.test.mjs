import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createNode } from '../src/canvas/nodes.ts'
import { validateMindForest } from '../src/canvas/edges.ts'
import { mindDraft,mindInsert,mindEdit,mindRoot,mindChildren,mindDescendants,mindMoveRoot,mindReparent,mindReorder,mindDelete,mindOrganize,hiddenMindIds,mindTreeLines,fitCanvasNodes } from '../src/canvas/mindmap.ts'
const board='board'
const apply=(nodes,changes)=>{
 const m=new Map(nodes.map(n=>[n.id,n]))
 for(const c of changes){if(c.before)assert.deepEqual(m.get(c.before.id),c.before);if(c.after)m.set(c.after.id,c.after);else m.delete(c.before.id)}
 validateMindForest(m)
 return [...m.values()]
}
const add=(nodes,selectedId,mode,label,point={x:-500,y:-200})=>{
 const draft={...mindDraft(nodes,board,selectedId,mode,point,nodes.length+1),text:label}
 return [apply(nodes,mindInsert(nodes,draft)),draft.id]
}
const get=(nodes,id)=>nodes.find(n=>n.id===id)
function noOverlap(nodes){
 const v=nodes.filter(n=>n.kind==='mind'&&!hiddenMindIds(nodes).has(n.id))
 for(let i=0;i<v.length;i++)for(let j=i+1;j<v.length;j++){
  const a=v[i],b=v[j]
  assert.ok(a.x+a.width<=b.x||b.x+b.width<=a.x||a.y+a.height<=b.y||b.y+b.height<=a.y,'visible nodes overlap '+a.text+' / '+b.text)
 }
}

test('从根到三级分支，同级插入顺序稳定，负坐标和自由图文不移动，幂等布局',()=>{
 const free={...createNode('shape',board,{x:0,y:15},10),text:'自由图形'}
 let ns=[free],root,a,b,c
 ;[ns,root]=add(ns,null,'root','卡车创意设计')
 ;[ns,a]=add(ns,root,'child','外观')
 ;[ns,b]=add(ns,a,'sibling','动力')
 ;[ns,c]=add(ns,b,'child','电池布局')
 assert.deepEqual(mindChildren(ns,root).map(n=>n.id),[a,b])
 assert.equal(mindRoot(ns,c).id,root);assert.equal(mindDescendants(ns,root).length,3)
 assert.deepEqual(get(ns,free.id),free)
 assert.equal(get(ns,root).x,-500);assert.equal(get(ns,root).y,-200)
 noOverlap(ns.filter(n=>n.kind==='mind'))
 assert.deepEqual(mindOrganize(ns,root),[])
 assert.equal(mindTreeLines(ns).length,3)
})
test('折叠保留后代，展开恢复；移动根含隐藏节点整体平移，不影响第二棵树',()=>{
 let ns=[],r,a,b,second
 ;[ns,r]=add(ns,null,'root','甲')
 ;[ns,a]=add(ns,r,'child','分支')
 ;[ns,b]=add(ns,a,'child','子项')
 ;[ns,second]=add(ns,null,'root','乙',{x:500,y:500})
 const secondBefore=get(ns,second)
 ns=apply(ns,mindEdit(ns,{...get(ns,a),collapsed:true}))
 assert.deepEqual([...hiddenMindIds(ns)],[b]);assert.equal(mindTreeLines(ns).length,1)
 const old=get(ns,b),root=get(ns,r)
 ns=apply(ns,mindMoveRoot(ns,r,{x:root.x+230,y:root.y-330}))
 assert.equal(get(ns,b).x,old.x+230);assert.equal(get(ns,b).y,old.y-330)
 ns=apply(ns,mindEdit(ns,{...get(ns,a),collapsed:false}))
 assert.deepEqual([...hiddenMindIds(ns)],[]);assert.equal(mindTreeLines(ns).length,2);assert.deepEqual(get(ns,second),secondBefore)
})
test('重排、前后插入和改挂；拒绝自身、后代、跨树及根节点改挂',()=>{
 let ns=[],r,a,b,c,d,second
 ;[ns,r]=add(ns,null,'root','甲')
 ;[ns,a]=add(ns,r,'child','A')
 ;[ns,b]=add(ns,r,'child','B')
 ;[ns,c]=add(ns,a,'child','C')
 ;[ns,d]=add(ns,c,'child','D')
 ;[ns,second]=add(ns,null,'root','乙',{x:1000,y:900})
 const prior=structuredClone(ns)
 for(const pair of [[a,a],[a,c],[a,d],[a,second],[r,a]])assert.throws(()=>mindReparent(ns,...pair))
 assert.deepEqual(ns,prior)
 ns=apply(ns,mindReorder(ns,b,-1));assert.deepEqual(mindChildren(ns,r).map(n=>n.id),[b,a])
 ns=apply(ns,mindReparent(ns,c,b,'child'));assert.equal(get(ns,c).parentId,b)
 assert.equal(get(ns,c).fill,get(ns,b).fill);assert.equal(get(ns,d).color,get(ns,b).color)
 ns=apply(ns,mindReparent(ns,c,a,'before'));assert.deepEqual(mindChildren(ns,r).map(n=>n.id),[b,c,a]);assert.equal(get(ns,d).parentId,c)
})
test('仅删节点提升子项及整支删除；一次差量可完整倒放，根禁止提升',()=>{
 let ns=[],r,a,b,c
 ;[ns,r]=add(ns,null,'root','R')
 ;[ns,a]=add(ns,r,'child','A')
 ;[ns,b]=add(ns,a,'child','B')
 ;[ns,c]=add(ns,a,'child','C')
 const delta=mindDelete(ns,a,'promote'),next=apply(ns,delta)
 assert.deepEqual(mindChildren(next,r).map(n=>n.id),[b,c])
 const restored=apply(next,delta.map(({before,after})=>({before:after,after:before})))
 assert.deepEqual(new Map(restored.map(n=>[n.id,n])),new Map(ns.map(n=>[n.id,n])))
 assert.equal(apply(ns,mindDelete(ns,a,'branch')).length,1)
 assert.throws(()=>mindDelete(ns,r,'promote'))
 assert.equal(apply(ns,mindDelete(ns,r,'branch')).length,0)
})
test('200节点含深链与多分支，布局无重叠且幂等，变更文字尺寸后仅本树重排',()=>{
 let ns=[],r
 ;[ns,r]=add(ns,null,'root','根')
 let p=r
 for(let i=1;i<110;i++){let id;[ns,id]=add(ns,p,'child',String(i));p=id}
 for(let i=0;i<90;i++){
  const id='branch-'+i
  ns.push({...createNode('mind',board,{x:0,y:0},i),id,parentId:r,order:i+1,text:id,width:100+i,height:48+i%3*12})
 }
 ns=apply(ns,mindOrganize(ns,r))
 assert.equal(ns.length,200);noOverlap(ns);assert.deepEqual(mindOrganize(ns,r),[])
 const oldRoot=get(ns,r)
 ns=apply(ns,mindEdit(ns,{...get(ns,'branch-45'),width:450,height:135}))
 noOverlap(ns);assert.deepEqual(get(ns,r),oldRoot)
 assert.equal(mindTreeLines(ns).length,199)
 const view=fitCanvasNodes(ns,{width:1440,height:900});assert.ok(view.scale>=.1&&view.scale<=4)
})
test('异常循环和缺失父项不自动修复；超界布局拒绝且保留源对象',()=>{
 const root=createNode('mind',board,{x:9_999_990,y:0},0)
 const a={...createNode('mind',board,{x:0,y:0},1),parentId:root.id}
 assert.throws(()=>mindOrganize([root,a],root.id),/超出/)
 assert.throws(()=>hiddenMindIds([{...a,parentId:'missing'}]))
 assert.throws(()=>mindRoot([{...a,parentId:a.id}],a.id))
 assert.equal(root.x,9_999_990)
})
