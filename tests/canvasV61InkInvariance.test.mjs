import test from 'node:test'
import assert from 'node:assert/strict'
import {checkedNode,createNode,nodeEqual,cloneCanvasNode} from '../src/canvas/nodes.ts'
import {finalizeInk,frameInk,inkHit} from '../src/canvas/inkGeometry.ts'
import {editStrokeBrush,resizeStroke,resizeStrokeBox} from '../src/canvas/inkEdit.ts'
import {eraseInk,joinErasedInk} from '../src/canvas/inkErase.ts'
import {localToWorld} from '../src/canvas/nodeTransform.ts'
const boardId='stage3-invariance',brush={kind:'pen',version:1,color:'#247859',width:8,opacity:.75,smoothing:.62,sensitivity:.8,pressure:true,seed:2981}
const q=(x,y,p=.5)=>({x,y,p}),absolute=(n,key='paths')=>n[key].map(part=>part.map(q=>({...localToWorld(n,q),p:q.p})))
const eq=(a,b,eps=1e-7)=>{assert.equal(a.length,b.length);a.forEach((p,i)=>{assert.equal(p.length,b[i].length);p.forEach((q,j)=>{const k=b[i][j];assert.equal(q.p,k.p);assert.ok(Math.hypot(q.x-k.x,q.y-k.y)<eps,JSON.stringify({q,k}))})})}
function authored(){
  const raw=Array.from({length:101},(_,i)=>q(-140+i*3,-90+Math.sin(i/9)*27+i*.36,.5+Math.sin(i*.14)*.38))
  const geom=finalizeInk(raw,brush,'pen'),n={...createNode('stroke',boardId,geom),...geom,brush,rotation:-57,flipY:true}
  checkedNode(n,boardId)
  return n
}
test('new baseline is genuinely pre-smoothing, affine scale commutes with absolute recompute across repeated brush edits',()=>{
  const n=authored(),source=structuredClone(n)
  const base=absolute(n,'basePaths'),rendered=absolute(n)
  assert.ok(base.some((part,i)=>part.some((q,j)=>Math.hypot(q.x-rendered[i][j].x,q.y-rendered[i][j].y)>.001)))
  const box=resizeStrokeBox(n,'br',{x:-90,y:170},false),scaled=resizeStroke(n,box,{scaleWidth:false})
  assert.ok(scaled);checkedNode(scaled,boardId)
  const baseline=absolute(scaled,'basePaths'),show=absolute(scaled)
  const target={...n,...box}
  const expected=(key)=>n[key].map(part=>part.map(q=>({...localToWorld(target,{x:q.x*box.width/n.width,y:q.y*box.height/n.height}),p:q.p})))
  eq(expected('paths'),show);eq(expected('basePaths'),baseline)
  let edited=scaled
  for(let i=0;i<12;i++){
    edited=editStrokeBrush(edited,{smoothing:0,width:17})
    checkedNode(edited,boardId);eq(baseline,absolute(edited));eq(baseline,absolute(edited,'basePaths'))
    edited=editStrokeBrush(edited,{smoothing:brush.smoothing,width:8})
    checkedNode(edited,boardId);eq(show,absolute(edited));eq(baseline,absolute(edited,'basePaths'))
  }
  assert.deepEqual(n,source)
  const clone=cloneCanvasNode(edited)
  assert.ok(nodeEqual(clone,structuredClone(clone))&&Object.isFrozen(clone.basePaths[0][1]))
})
test('partial rotated erase retains historical samples of surviving island interiors and exact cut coordinates',()=>{
  const n=authored(),base=absolute(n,'basePaths'),shown=absolute(n),mid=Math.floor(shown[0].length/2),contact=shown[0][mid]
  const pieces=eraseInk(n,[contact],8,'partial');assert.ok(pieces?.length>=2)
  const cut={...n,...joinErasedInk(n,pieces)};checkedNode(cut,boardId)
  assert.equal(inkHit(cut,contact),false)
  const raw=absolute(cut,'basePaths'),painted=absolute(cut)
  for(let i=0;i<raw.length;i++){
    eq([[raw[i][0],raw[i].at(-1)]],[[painted[i][0],painted[i].at(-1)]])
  }
  // An original, uncut interior sample is still present in the baseline,
  // not replaced wholesale by the earlier smoothed output.
  const preserved=base[0][1];assert.ok(raw.flat().some(p=>p.p===preserved.p&&Math.hypot(p.x-preserved.x,p.y-preserved.y)<1e-7))
  const off=editStrokeBrush(cut,{smoothing:0}),on=editStrokeBrush(off,{smoothing:1})
  assert.equal(off.paths.length,cut.paths.length);assert.equal(on.paths.length,cut.paths.length)
  assert.equal(inkHit(off,contact),false);assert.equal(inkHit(on,contact),false)
  for(const result of [off,on]){
    const now=absolute(result)
    for(let i=0;i<now.length;i++)eq([[painted[i][0],painted[i].at(-1)]],[[now[i][0],now[i].at(-1)]])
  }
  const corrupt={...n,basePaths:n.basePaths.map(part=>part.map((p,i)=>i?{...p}:{...p,x:p.x+.1}))}
  assert.throws(()=>checkedNode(corrupt,boardId))
  assert.equal(frameInk(n.paths,n.brush,corrupt.basePaths),null)
})
