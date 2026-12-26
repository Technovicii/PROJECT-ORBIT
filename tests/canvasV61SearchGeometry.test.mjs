import test from 'node:test'
import assert from 'node:assert/strict'
import {createNode} from '../src/canvas/nodes.ts'
import {createEdge} from '../src/canvas/edges.ts'
import {createGroup} from '../src/canvas/groups.ts'
import {createGeometry} from '../src/canvas/preciseGeometry.ts'
import {buildBoardSearchIndex,searchBoard,projectSearchReveal,searchBounds,buildMinimap,minimapPoint,minimapViewport,miniSize} from '../src/canvas/canvasNavigation.ts'
const b='stage4-nav',pt=(x,y)=>({x,y}),make=(kind,x,y,extra={})=>({...createNode(kind,b,{x,y}),...extra}),bind=n=>({kind:'node',nodeId:n.id,anchor:'left'})

test('板内索引增量、同名不同类型、折叠与隐藏分离；临时展开只投影必要祖先，原记录不变',()=>{
 const root=make('mind',100,20,{text:'根',collapsed:true}),
   branch=make('mind',330,40,{parentId:root.id,text:'层级',collapsed:true,order:0}),
   hit=make('mind',570,200,{parentId:branch.id,text:'检验基准 · 目标',order:0}),
   other=make('mind',330,180,{parentId:root.id,text:'另一分支',order:1,collapsed:true}),
   child=make('mind',570,300,{parentId:other.id,text:'另一折叠后代',order:0}),
   hidden=make('mind',570,-80,{parentId:branch.id,text:'检验基准 · 隐藏',order:1,hidden:true})
 const g=createGroup(b),hiddenGroup={...g,hidden:true},text=make('text',-120,-80,{text:'检验基准 · ＡＢＣ'}),note=make('note',-6000,9000,{text:'检验基准 · abc'}),
   grouped=make('text',500,-900,{text:'检验基准 · 分组隐藏',groupId:g.id}),member=make('note',700,-800,{groupId:g.id})
 const e={...createEdge(b,bind(hit),{kind:'point',x:-400,y:90}),label:'检验基准 · 关联线'}
 const hiddenE={...createEdge(b,bind(hidden),{kind:'point',x:-500,y:20}),label:'检验基准 · 隐藏线'}
 const scene={nodes:[root,branch,hit,other,child,hidden,text,note,grouped,member],edges:[e,hiddenE],groups:[hiddenGroup]},cache=new Map(),before=structuredClone(scene)
 const index=buildBoardSearchIndex(scene,cache),rows=searchBoard(index,'检验基准')
 assert.equal(index.normalizedCount,11);assert.equal(rows.length,7)
 assert.equal(searchBoard(index,'abc').length,2)
 const target=rows.find(r=>r.id===hit.id),hiddenHit=rows.find(r=>r.id===hidden.id)
 assert.ok(target.folded&&!target.hidden);assert.ok(hiddenHit.folded&&hiddenHit.hidden)
 assert.ok(rows.find(r=>r.id===grouped.id).hidden);assert.ok(rows.find(r=>r.id===hiddenE.id).hidden)
 const reveal=projectSearchReveal(scene,index,target);assert.ok(reveal)
 assert.deepEqual([...reveal.foldedIds].sort(),[root.id,branch.id].sort())
 assert.ok(reveal.nodes.some(n=>n.id===hit.id))
 assert.ok(!reveal.nodes.some(n=>n.id===hidden.id||n.id===child.id||n.id===grouped.id))
 assert.equal(reveal.nodes.find(n=>n.id===other.id).collapsed,true)
 assert.ok(reveal.edges.some(line=>line.id===e.id));assert.ok(!reveal.edges.some(line=>line.id===hiddenE.id))
 assert.equal(projectSearchReveal(scene,index,hiddenHit),null)
 assert.deepEqual(projectSearchReveal(scene,index,rows.find(r=>r.id===e.id)),reveal)
 assert.ok(searchBounds(reveal,target));assert.ok(searchBounds(reveal,rows.find(r=>r.id===e.id)))
 assert.deepEqual(scene,before)
 const changed={...scene,nodes:scene.nodes.map(n=>n.id===text.id?{...n,text:'新文字'}:{...n})}
 const next=buildBoardSearchIndex(changed,cache);assert.equal(next.normalizedCount,1)
 assert.equal(searchBoard(next,'abc').length,1);assert.equal(searchBoard(next,'新文字').length,1)
})
test('小地图有限内容域、负坐标和无限几何，极远对象可反算；移动/缩放只改变独立视框',()=>{
 const a=make('note',-9_900_000,-8_100_000),c=make('text',9_700_000,8_800_000,{text:'远端'}),line=createGeometry('line',[pt(-50,10),pt(60,120)],b),ray=createGeometry('ray',[pt(0,30),pt(-30,-50)],b)
 const hidden=make('note',-999_999,100_000,{hidden:true}),oldStroke=make('stroke',-130,50,{width:40,height:32,paths:[[pt(5,6),pt(30,21)].map(q=>({...q,p:.5}))]})
 const scene={nodes:[a,c,line,ray,hidden,oldStroke],edges:[],groups:[]},model=buildMinimap(scene),before=structuredClone(model)
 assert.equal(model.empty,false);assert.equal(model.marks.length,5)
 assert.ok(model.domain.left>-2e7&&model.domain.right<2e7)
 assert.ok(model.marks.some(m=>m.key==='node:'+line.id&&m.d.includes(' L ')))
 assert.ok(model.marks.some(m=>m.key==='node:'+ray.id&&!/NaN|Infinity/.test(m.d)))
 const map={x:(c.x-model.domain.left)*model.scale,y:(c.y-model.domain.top)*model.scale},world=minimapPoint(model,map)
 assert.ok(Math.hypot(world.x-c.x,world.y-c.y)<1e-6)
 const one=minimapViewport(model,{cx:0,cy:0,scale:.1},{width:1440,height:900}),two=minimapViewport(model,{cx:c.x,cy:c.y,scale:4},{width:320,height:720})
 assert.notDeepEqual(one,two);assert.deepEqual(model,before)
 const empty=buildMinimap({nodes:[],edges:[],groups:[]});assert.equal(empty.empty,true);assert.ok(empty.domain.left<0&&empty.domain.right>0)
 assert.ok(Math.abs((empty.domain.right-empty.domain.left)/(empty.domain.bottom-empty.domain.top)-miniSize.width/miniSize.height)<1e-8)
})
