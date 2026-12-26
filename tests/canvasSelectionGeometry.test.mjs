import test from 'node:test'
import assert from 'node:assert/strict'
import { createNode, maxNodeCoordinate } from '../src/canvas/nodes.ts'
import { createEdge } from '../src/canvas/edges.ts'
import { createGroup } from '../src/canvas/groups.ts'
import { buildSelectionIndex, sceneVisibility, marqueeSelection, selectionBounds, arrangeSelection, snapReferences, snapSelection } from '../src/canvas/selectionGeometry.ts'
import { buildSelectionCommand } from '../src/canvas/selectionCommands.ts'
import { nodeHitsBox, segmentHitsBox } from '../src/canvas/selectionHit.ts'

const board='board', node=(id,x=0,y=0,w=40,h=40,extra={})=>({
  ...createNode(extra.kind??'note',board,{x,y,width:w,height:h}),id,...extra})
const group=id=>({...createGroup(board,id),id})
const p=(x,y)=>({kind:'point',x,y}), bound=nodeId=>({kind:'node',nodeId,anchor:'auto'})
const edge=(id,from,to,more={})=>({...createEdge(board,from,to),id,...more})
const rect=(left,top,right,bottom)=>({left,top,right,bottom})
const unit=(key,l,t,r,b)=>({key,bounds:rect(l,t,r,b),nodeIds:[],edgeIds:[],locked:false})
const approx=(v,w)=>assert.ok(Math.abs(v-w)<1e-6,`${v} vs ${w}`)
function apply(rows,delta){
  const records=new Map(rows.map(r=>[r.id,r]))
  for(const {before,after} of delta??[])if(after)records.set(after.id,after);else records.delete(before.id)
  return [...records.values()]
}
test('不同倍率、反向框选、透明叠图、负坐标和两端在框外的线按实际轮廓筛选',()=>{
  const ring=node('ring',-100,-100,200,200,{kind:'shape',shape:'ellipse',fill:'transparent',strokeWidth:2})
  const diamond=node('diamond',-100,-100,200,200,{kind:'shape',shape:'diamond',fill:'transparent',strokeWidth:2})
  const small=node('small',-8,-8,24,24)
  const diagonal=edge('diag',p(-1200,-1200),p(1200,1200),{arrow:'none'})
  for(const scale of [.1,1,4]){
    const idx=buildSelectionIndex([ring,diamond,small],[diagonal],[],null,scale)
    assert.deepEqual(marqueeSelection(idx,rect(2,2,-2,-2)).keys,['edge:diag','node:small'])
    assert.deepEqual(marqueeSelection(idx,rect(52,-5,56,0)).keys,[])
    assert.deepEqual(marqueeSelection(idx,rect(49,49,51,51)).keys,['edge:diag','node:diamond'])
    assert.ok(marqueeSelection(idx,rect(98,-3,99.9,3)).keys.includes('node:ring'))
    assert.equal(marqueeSelection(idx,rect(200,30,205,35)).keys.length,0)
  }
  assert.equal(nodeHitsBox({...diamond,fill:'#aabbcc'},rect(0,0,1,1)),true)
  assert.equal(nodeHitsBox({...ring,fill:'#aabbcc'},rect(96,96,98,98)),false)
  assert.equal(segmentHitsBox({x:0,y:0},{x:10,y:0},rect(11,1,12,2),1),false)
  assert.equal(nodeHitsBox({...ring,stroke:'transparent'},rect(100,0,105,5)),false)
})
test('组作用域、组/父级锁、折叠、隐藏关联线、完整树成员与可见范围分别计算',()=>{
  const g=group('g'),root=node('r',0,0,80,80,{kind:'mind',groupId:g.id}),mid=node('m',150,0,80,80,{kind:'mind',parentId:'r',collapsed:true}),
    leaf=node('l',350,0,80,80,{kind:'mind',parentId:'m'}),n=node('r2',0,180,40,40,{groupId:g.id}),other=node('o',800,0)
  const ns=[leaf,other,n,root,mid],es=[edge('toLeaf',bound('l'),bound('o')),edge('gline',p(220,0),p(250,0),{groupId:g.id})]
  const top=buildSelectionIndex(ns,es,[g]),u=top.units.get('group:g')
  assert.deepEqual(new Set(u.nodeIds),new Set(['r','m','l','r2']))
  assert.deepEqual(u.edgeIds,['gline']);assert.equal(top.nodeKeys.get('m'),'group:g')
  assert.equal(u.bounds.right,250);assert.equal(top.visibleNodeIds.has('l'),false);assert.equal(top.visibleEdgeIds.has('toLeaf'),false)
  assert.deepEqual(marqueeSelection(top,rect(160,10,161,11)).keys,['group:g'])
  const scope=buildSelectionIndex(ns,es,[g],'g')
  assert.equal(scope.nodeKeys.get('m'),'node:r');assert.equal(scope.nodeKeys.has('o'),false);assert.equal(scope.visibleNodeIds.has('o'),true)
  assert.deepEqual(scope.selectable,['edge:gline','node:r','node:r2'])
  assert.ok(snapReferences(scope,['node:r']).some(u=>u.key==='node:o')) // outside objects remain reference-only
  const secured=buildSelectionIndex(ns.map(a=>a.id==='m'?{...a,locked:true}:a),es,[g])
  assert.equal(secured.lockedNodeIds.has('l'),true);assert.equal(secured.units.get('group:g').locked,true)
  assert.deepEqual(marqueeSelection(secured,rect(-10,-10,300,300)).keys,[])
  assert.equal(snapReferences(secured,['node:o']).some(a=>a.key==='group:g'),true)
  const hide=sceneVisibility(ns,es,[{...g,hidden:true}]);assert.deepEqual([...hide.visibleNodeIds],['o']);assert.equal(hide.visibleEdgeIds.size,0)
  const locked=sceneVisibility(ns,es,[{...g,locked:true}]);assert.equal(locked.visibleNodeIds.has('r'),true);assert.equal(locked.lockedEdgeIds.has('gline'),true)
})
test('不等宽/高的六向对齐与双向净距；位置稳定、两端固定、空间不足不提交',()=>{
  const ns=[node('a',-100,10,40,90),node('b',12,-30,70,40),node('c',160,180,30,60)]
  const idx=buildSelectionIndex(ns,[]),keys=['node:c','node:a','node:b']
  assert.deepEqual(selectionBounds(idx,keys),rect(-100,-30,190,240))
  for(const action of ['left','centerX','right','top','centerY','bottom']){
    const {offsets,reason}=arrangeSelection(idx,keys,action);assert.equal(reason,undefined)
    const cmd=buildSelectionCommand(idx,keys,'move',{offsets})
    const out=apply(ns,cmd.mutation?.changes)
    const at=n=>({left:n.x,centerX:n.x+n.width/2,right:n.x+n.width,top:n.y,centerY:n.y+n.height/2,bottom:n.y+n.height})[action]
    approx(at(out[0]),at(out[1]));approx(at(out[1]),at(out[2]))
  }
  for(const [axis,action,len] of [['x','distributeX','width'],['y','distributeY','height']]){
    const offsets=arrangeSelection(idx,keys,action).offsets, cmd=buildSelectionCommand(idx,keys,'move',{offsets})
    const [f,m,l]=apply(ns,cmd.mutation.changes).sort((a,b)=>a[axis]-b[axis])
    assert.equal(f[axis],ns.find(n=>n.id===f.id)[axis]);assert.equal(l[axis],ns.find(n=>n.id===l.id)[axis])
    approx(m[axis]-f[axis]-f[len],l[axis]-m[axis]-m[len])
  }
  const crowded=buildSelectionIndex(ns.map(n=>({...n,x:0})),[])
  assert.match(arrangeSelection(crowded,keys,'distributeX').reason,/空间不足/)
  assert.match(arrangeSelection(idx,keys.slice(0,2),'distributeY').reason,/三个/)
})
test('6/10 CSS px 吸附迟滞、稳定平局、Alt/触控绕过、网格独立和手柄轴约束',()=>{
  const ref=[unit('node:ref',0,0,120,1000)]
  for(const s of [.1,1,4]){
    const rectAt=x=>rect(x,0, x+800, 1200)
    const first=snapSelection(rectAt(-5/s),ref,s);approx(first.dx,5/s)
    const held=snapSelection(rectAt(-9/s),ref,s,{previous:first.memory});approx(held.dx,9/s)
    const released=snapSelection(rectAt(-11/s),ref,s,{previous:held.memory});assert.equal(released.dx,0)
    assert.equal(snapSelection(rectAt(-5/s),ref,s,{alt:true,grid:true}).guides.length,0)
    assert.equal(snapSelection(rectAt(-5/s),ref,s,{smart:false}).guides.length,0)
  }
  const a=unit('node:a',0,0,120,90),b=unit('node:b',2,0,122,90)
  const m=rect(1,3,401,103)
  assert.deepEqual(snapSelection(m,[a,b],1),snapSelection(m,[b,a],1))
  assert.equal(snapSelection(m,[a],1,{handle:'bm'}).dx,0)
  assert.equal(snapSelection(rect(46,23,60,50),[],1,{grid:true,gridSize:24}).dx,2)
  assert.equal(snapSelection(rect(46,23,60,50),[],1).dx,0)
})
test('邻近等距参考线显示真实净距；排除选区及连至选区的动态边，锁定背景仍作参照',()=>{
  const refs=[unit('node:l',0,0,40,40),unit('node:r',160,0,200,40)]
  const snap=snapSelection(rect(82,0,122,40),refs,1),x=snap.guides.find(g=>g.axis==='x')
  assert.equal(x.kind,'gap');assert.equal(x.gap,40);assert.equal(snap.dx,-2)
  const continuation=snapSelection(rect(321,0,361,40),refs,1)
  assert.equal(continuation.guides.find(g=>g.axis==='x').gap,120)
  const ns=[node('a'),node('b',100,0,40,40,{locked:true}),node('secret',0,0,50,50,{hidden:true})]
  const i=buildSelectionIndex(ns,[edge('line',bound('a'),bound('b'))])
  assert.deepEqual(snapReferences(i,['node:a']).map(u=>u.key),['node:b'])
})
test('同组/整树移动 100 次无漂移、不重复移动内部线；跨选区线仅随绑定端，独立自由线可移动',()=>{
  const g=group('g'),a=node('a',0,0,40,40,{groupId:'g'}),r=node('r',125,100,40,40,{kind:'mind',groupId:'g'}),
    leaf=node('l',255,120,40,40,{kind:'mind',parentId:'r'}),ext=node('other',800,20)
  let ns=[a,r,leaf,ext],es=[edge('inside',bound('a'),bound('l'),{groupId:'g'}),edge('out',bound('a'),bound('other')),edge('free',p(20,15),p(40,43),{groupId:'g'})]
  for(let i=0;i<100;i++){
    const idx=buildSelectionIndex(ns,es,[g])
    const cmd=buildSelectionCommand(idx,['group:g'],'move',{delta:{x:-2.5,y:4}})
    assert.deepEqual(cmd.mutation.edgeChanges.map(c=>c.after.id),['free'])
    assert.equal(cmd.mutation.changes.length,3);ns=apply(ns,cmd.mutation.changes);es=apply(es,cmd.mutation.edgeChanges)
  }
  for(const n of [a,r,leaf]){const after=ns.find(n2=>n2.id===n.id);approx(after.x,n.x-250);approx(after.y,n.y+400)}
  assert.deepEqual(ns.find(n=>n.id==='other'),ext)
  assert.deepEqual(es.find(e=>e.id==='free').from,p(-230,415));assert.deepEqual(es.find(e=>e.id==='inside').to,bound('l'))
})
test('复制重连一次、原副本隔离、单层编组/解组、不可越界、删除整树须显示确认',()=>{
  const a=node('a',-20,55,40,40,{kind:'image',assetId:'local'}),b=node('b',120,60),c=node('c',180,120),r=node('r',0,0,60,40,{kind:'mind'}),l=node('l',80,0,60,40,{kind:'mind',parentId:'r'})
  const ab=edge('ab',bound('a'),bound('b')),bc=edge('bc',bound('b'),bound('c'))
  const i=buildSelectionIndex([a,b,c,r,l],[ab,bc])
  const batch=buildSelectionCommand(i,['node:a','node:b','edge:ab','edge:bc'],'copy')
  assert.equal(batch.mutation.changes.length,2);assert.equal(batch.mutation.edgeChanges.length,1)
  const m=new Map(batch.mutation.changes.map(x=>[x.after.kind,x.after])),line=batch.mutation.edgeChanges[0].after
  assert.notEqual(line.id,ab.id);assert.equal(line.from.nodeId,m.get('image').id);assert.equal(line.to.nodeId,m.get('note').id)
  assert.equal(m.get('image').assetId,'local');assert.deepEqual(ab.from,bound('a'))
  const grouped=buildSelectionCommand(i,['node:a','node:r'],'group'),gg=grouped.mutation.groupChanges[0].after
  assert.equal(grouped.mutation.changes.some(x=>x.after.id==='l'),false)
  const gi=buildSelectionIndex(apply([a,b,c,r,l],grouped.mutation.changes),[ab,bc],[gg])
  assert.match(buildSelectionCommand(gi,grouped.selection,'group').reason,/嵌套/)
  const gc=buildSelectionCommand(gi,grouped.selection,'copy').mutation
  assert.equal(gc.groupChanges.length,1);assert.notEqual(gc.groupChanges[0].after.id,gg.id)
  const cloneRoot=gc.changes.find(x=>x.after.kind==='mind'&&x.after.parentId===null).after
  assert.equal(gc.changes.find(x=>x.after.kind==='mind'&&x.after.parentId!==null).after.parentId,cloneRoot.id)
  assert.equal(buildSelectionCommand(gi,grouped.selection,'delete').confirmTreeCount,2)
  assert.equal(buildSelectionCommand(gi,grouped.selection,'delete',{confirmTree:true}).mutation.changes.length,3)
  const restored=apply(apply([a,b,c,r,l],grouped.mutation.changes),buildSelectionCommand(gi,grouped.selection,'ungroup').mutation.changes)
  assert.deepEqual(restored,[a,b,c,r,l])
  const unsafe=buildSelectionIndex([{...a,x:maxNodeCoordinate},b],[])
  assert.equal(buildSelectionCommand(unsafe,['node:a','node:b'],'move',{delta:{x:1,y:1}}).mutation,null)
  const locked=buildSelectionIndex([a,b],[{...ab,locked:true}])
  for(const action of ['move','delete'])assert.match(buildSelectionCommand(locked,['node:a'],action,{delta:{x:1,y:1}}).reason,/锁定/)
  assert.match(arrangeSelection(i,['node:a','edge:ab'],'left').reason,/绑定线/)
})
test('1000 个对象的宽相检测后精确选取 100 个，一条移动命令只包含这 100 个差量',()=>{
  const ns=Array.from({length:1000},(_,i)=>node(String(i),(i%100)*80,Math.floor(i/100)*80))
  const i=buildSelectionIndex(ns,[]),r=marqueeSelection(i,rect(-1,-1,761,800))
  assert.equal(r.keys.length,100);assert.equal(r.candidates,100)
  const plan=buildSelectionCommand(i,r.keys,'move',{delta:{x:3,y:7}})
  assert.equal(plan.mutation.changes.length,100);assert.equal(plan.mutation.edgeChanges.length,0)
})
