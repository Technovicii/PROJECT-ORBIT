import test from 'node:test'
import assert from 'node:assert/strict'
import {createNode,checkedNode} from '../src/canvas/nodes.ts'
import {createEdge,checkedEdge} from '../src/canvas/edges.ts'
import {nodeHit,nodePorts} from '../src/canvas/nodeGeometry.ts'
import {localToWorld} from '../src/canvas/nodeTransform.ts'
import {buildSelectionIndex} from '../src/canvas/selectionGeometry.ts'
import {formatSource,formatApply,applyMindAppearance} from '../src/canvas/formatBrush.ts'
import {fitMindNode,mindTreeLines,mindInsert,mindDraft} from '../src/canvas/mindmap.ts'
import {mindShapes,mindTextFrame,outlineContains,outlineDistance} from '../src/canvas/outline.ts'
import {snapPoints} from '../src/canvas/preciseSnap.ts'
import {checkLayerLocks} from '../src/canvas/layerProtection.ts'

const b='stage2-style',at=(x,y)=>({x,y}),nodesOf=(rows,changes)=>[...new Map([...rows.map(n=>[n.id,n]),...changes.map(c=>[c.after.id,c.after])]).values()]
const near=(a,b,e=1e-7)=>assert.ok(Math.abs(a-b)<e,`${a} != ${b}`)

test('format brush expands only a necessary envelope, keeps rotated/flipped world paths and pressure, preserves loose frames',()=>{
  const brush={kind:'pen',width:2,version:1,color:'#314253',opacity:1,smoothing:.3,sensitivity:.7,pressure:true,seed:178}
  const n={...createNode('stroke',b,{x:-130,y:25,width:101,height:40}),rotation:81,flipX:true,brush,paths:[[{x:1,y:2,p:.4},{x:98.5,y:12,p:.6}],[{x:40,y:38,p:.8}]]}
  const source={...n,id:'wide-sample',brush:{...brush,width:28,color:'#accdef',opacity:0.4}}
  const idx=buildSelectionIndex([n],[]),r=formatApply(idx,formatSource(source),[n.id],[])
  assert.ok(r.mutation,r.reason);const after=r.mutation.changes[0].after;checkedNode(after,b)
  assert.ok(after.width>=n.width&&after.height>=n.height)
  for(let k=0;k<n.paths.length;k++)for(let j=0;j<n.paths[k].length;j++){
    const a=n.paths[k][j],q=after.paths[k][j],u=localToWorld(n,a),v=localToWorld(after,q)
    near(u.x,v.x);near(u.y,v.y);assert.equal(a.p,q.p)
  }
  const narrowed=formatApply(buildSelectionIndex([after],[]),formatSource(n),[after.id],[]).mutation.changes[0].after
  for(const k of ['x','y','width','height','rotation','flipX'])assert.equal(narrowed[k],after[k])
  assert.deepEqual(narrowed.paths,after.paths)
})

test('all 15 long Chinese mind silhouettes fit deterministically; shape re-edit keeps graph, branch positions only reflow affected tree',()=>{
  const root={...mindDraft([],b,null,'root',at(-250,100)),text:'决策入口'},outside={...mindDraft([],b,null,'root',at(2000,500)),text:'第二棵树'}
  let rows=[root,outside]
  const child={...mindDraft(rows,b,root.id,'child',at(0,0)),text:'用于验证中文自动换行，不可改变原始正文'.repeat(5)}
  rows=nodesOf(rows,mindInsert(rows,child))
  const sibling={...mindDraft(rows,b,root.id,'child',at(0,0)),text:'同级节点'}
  rows=nodesOf(rows,mindInsert(rows,sibling))
  const free=createNode('text',b,{x:720,y:-340});rows.push(free)
  let idx=buildSelectionIndex(rows,[])
  for(const shape of mindShapes){
    const plan=applyMindAppearance(idx,[child.id],{mindShape:shape,fillEnabled:false})
    assert.ok(plan.mutation,plan.reason)
    rows=nodesOf(rows,plan.mutation.changes)
    const n=rows.find(n=>n.id===child.id),frame=mindTextFrame(n)
    checkedNode(n,b);assert.ok(frame.width>=n.fontSize&&frame.height>=n.fontSize*1.4)
    assert.equal(n.text,child.text);assert.equal(n.parentId,root.id);assert.equal(n.order,child.order);assert.equal(n.collapsed,child.collapsed)
    if(shape==='circle')assert.equal(n.width,n.height)
    assert.deepEqual(fitMindNode(n),n)
    assert.deepEqual(rows.find(n=>n.id===outside.id),outside);assert.deepEqual(rows.find(n=>n.id===free.id),free)
    const treeLine=mindTreeLines(rows).find(line=>line.id==='tree:'+n.id)
    assert.deepEqual(treeLine.to,nodePorts(n).left)
    assert.ok(nodeHit(n,{x:n.x+n.width/2,y:n.y+n.height/2}))
    // Actual contour or interior center only; e.g. a star never snaps to its
    // empty bounding-box corners, nor inserts hundreds of curve samples.
    const marks=snapPoints(n)
    assert.ok(marks.length<=15)
    for(const mark of marks){const p={x:mark.point.x-n.x,y:mark.point.y-n.y}
      assert.ok(outlineContains(shape,n.width,n.height,p)||outlineDistance(shape,n.width,n.height,p)<.05)
    }
    idx=buildSelectionIndex(rows,[])
  }
  const restore=applyMindAppearance(idx,[child.id],{},true)
  assert.ok(restore.mutation)
  const reset=restore.mutation.changes.find(c=>c.after.id===child.id).after
  assert.equal(reset.mindShape,undefined);assert.equal(reset.fillEnabled,undefined);assert.equal(reset.fill,child.fill);assert.equal(reset.color,child.color)
})

test('appearance/format batches reject inherited locks and locked attachment changes, distinguish transparent fill vs disabled',()=>{
  const r={...createNode('mind',b,{x:100,y:200,width:190,height:64}),text:'根'},p={...r,id:'child',parentId:r.id,order:0,x:370,text:'子'}
  const lockEdge={...createEdge(b,{kind:'node',nodeId:p.id,anchor:'left'},{kind:'point',x:-100,y:0}),locked:true}
  const idx=buildSelectionIndex([r,p],[lockEdge])
  const plan=applyMindAppearance(idx,[p.id],{mindShape:'triangle'})
  assert.ok(plan.reason&&!plan.mutation)
  const after={...p,mindShape:'triangle'}
  assert.throws(()=>checkLayerLocks(idx.nodeMap,idx.edgeMap,idx.groupMap,[{before:p,after}],[],[]),/锁定/)
  const lockedIdx=buildSelectionIndex([{...r,locked:true},p],[])
  assert.ok(applyMindAppearance(lockedIdx,[p.id],{fillOpacity:.2}).reason)
  const openIdx=buildSelectionIndex([r,p],[])
  const transparent=applyMindAppearance(openIdx,[p.id],{fillEnabled:true,fillOpacity:0})
  const row=transparent.mutation.changes.find(c=>c.after.id===p.id).after
  assert.equal(row.fillEnabled,true);assert.equal(row.fillOpacity,0)
  const none=applyMindAppearance(buildSelectionIndex([r,row],[]),[p.id],{fillEnabled:false})
  assert.equal(none.mutation.changes.find(c=>c.after.id===p.id).after.fillOpacity,0)
  const text={...createNode('text',b,at(0,0)),showBorder:true,borderColor:'#123456',borderOpacity:0,showBackground:false,backgroundColor:'#ccddff',backgroundOpacity:.6}
  const applied=formatApply(buildSelectionIndex([r,p],[]),formatSource(text),[p.id],[]).mutation.changes.find(c=>c.after.id===p.id).after
  assert.equal(applied.fillEnabled,false);assert.equal(applied.fill,'#ccddff');assert.equal(applied.fillOpacity,.6);assert.equal(applied.strokeOpacity,0);assert.equal(applied.text,p.text)
  for(const invalid of [{opacity:-1},{opacity:2},{opacity:NaN},{opacity:'0.5'}])assert.throws(()=>checkedEdge({...lockEdge,...invalid},b))
})
