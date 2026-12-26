import assert from 'node:assert/strict'
import test from 'node:test'
import {createGeometry,geometryPolyline} from '../src/canvas/preciseGeometry.ts'
import {createNode, checkedNode} from '../src/canvas/nodes.ts'
import {buildSelectionIndex} from '../src/canvas/selectionGeometry.ts'
import {transformSelection} from '../src/canvas/selectionTransform.ts'
import {createGroup} from '../src/canvas/groups.ts'
import {localToWorld} from '../src/canvas/nodeTransform.ts'
import {precisionSnap} from '../src/canvas/preciseSnap.ts'
import {eraseInk,joinErasedInk} from '../src/canvas/inkErase.ts'
import {frameInk, inkHit} from '../src/canvas/inkGeometry.ts'
const p=(x,y)=>({x,y}),eq=(a,b)=>assert.ok(Math.hypot(a.x-b.x,a.y-b.y)<1e-6,JSON.stringify([a,b]))
test('group transforms compose about common pivot; reset restores distinct member poses; bindings are not transformed twice',()=>{
  const g=createGroup('qa'),s={...createNode('shape','qa',{x:50,y:-30,width:70,height:44}),rotation:28,groupId:g.id}
  const t={...createNode('note','qa',{x:-124,y:15,width:160,height:110}),flipX:true,groupId:g.id}
  const edge={id:'e',boardId:'qa',revision:'r',groupId:g.id,path:'straight',from:{kind:'node',nodeId:s.id,anchor:'right'},to:{kind:'node',nodeId:t.id,anchor:'left'},label:'',strokeWidth:2,stroke:'#333333'}
  let nodes=[s,t],gr=g
  function run(o){const index=buildSelectionIndex(nodes,[edge],[gr]),r=transformSelection(index,[`group:${gr.id}`],o)
    assert.ok(r.mutation,r.reason);assert.equal(r.mutation.edgeChanges.length,0);gr=r.mutation.groupChanges[0].after
    nodes=r.mutation.changes.map(c=>c.after);return r}
  const original=nodes.map(n=>localToWorld(n,p(4,13)))
  run({rotate:37});run({flip:'x'});run({rotate:18});run({reset:true})
  nodes.forEach((n,i)=>{eq(localToWorld(n,p(4,13)),original[i]);assert.equal(n.id,[s,t][i].id)})
  assert.equal(gr.rotation,undefined);assert.equal(gr.pivotX,undefined)
  const locked=buildSelectionIndex([{...s,locked:true},t],[edge],[g])
  assert.equal(transformSelection(locked,[`group:${g.id}`],{rotate:45}).mutation,null)
})
test('precision snapping is screen-relative, stable, respects modifiers and numerical coordinates',()=>{
 const n=createGeometry('segment',[p(2,2),p(62,2)],'qa'),list=[n]
 const a=precisionSnap(p(31,2.5),list,4);assert.equal(a.mark.label,'中点');eq(a.point,p(32,2))
 assert.equal(precisionSnap(p(35,2),list,4).mark,undefined)
 assert.equal(precisionSnap(p(35,2),list,4,{previous:a.mark.id}).mark.id,a.mark.id)
 assert.equal(precisionSnap(p(31,2.5),list,4,{alt:true}).mark,undefined)
 const b=precisionSnap(p(32,2),list,4,{shift:true,origin:p(0,0)});assert.equal(b.mark,undefined);assert.equal(b.point.y,0)
 eq(precisionSnap(p(31,2.5),list,4,{numeric:p(11.25,2),shift:true}).point,p(11.25,2))
})
test('rotated and flipped stroke cuts preserve all islands and pressure after joining for a single undo',()=>{
 const brush={kind:'pen',version:1,width:6,color:'#336699',opacity:1,smoothing:0,sensitivity:.5,pressure:true,seed:3}
 const frame=frameInk([[{x:0,y:0,p:.2},{x:120,y:0,p:.8}]],brush)
 const n={...createNode('stroke','qa',frame),...frame,brush,rotation:37,flipY:true}
 const at=t=>localToWorld(n,{x:-frame.x+120*t,y:-frame.y})
 const fragments=eraseInk(n,[at(.5)],7,'partial');assert.equal(fragments.length,2)
 const cut={...n,...joinErasedInk(n,fragments)};checkedNode(cut,'qa');assert.equal(cut.paths.length,2)
 assert.equal(inkHit(cut,at(.5)),false);for(const t of [0,.1,.3,.7,.9,1])assert.equal(inkHit(cut,at(t)),true)
 assert.equal(cut.paths[0][0].p,.2);assert.equal(cut.paths.at(-1).at(-1).p,.8)
})
test('sub-unit ellipse uses its actual radii, not minimum index bounds',()=>{
 const n=createGeometry('ellipse',[p(0,0),p(.04,.08)],'qa')
 const ps=geometryPolyline(n,{left:-10,top:-10,right:10,bottom:10},.002)
 assert.ok(ps.every(a=>a.x>=-1e-8&&a.x<=.04+1e-8&&a.y>=-1e-8&&a.y<=.08+1e-8))
})
import {rotatedResizeSnap} from '../src/canvas/rotatedResizeSnap.ts'
import {resizeBox} from '../src/canvas/nodeGeometry.ts'
test('rotated rectangular resize handles snap on the physical moved axis and keep opposite material point fixed',()=>{
 const n={...createNode('note','qa',{x:0,y:0,width:100,height:48}),rotation:90}
 const raw=resizeBox(n,'mr',{x:0,y:10}),start=localToWorld(n,p(0,24)),end=localToWorld({...n,...raw},p(raw.width,raw.height/2))
 const ref={key:'node:target',bounds:{left:500,top:end.y+2,right:501,bottom:end.y+5},nodeIds:[],edgeIds:[],locked:false}
 ref.bounds.left=end.x+8;ref.bounds.right=end.x+10
 const snap=rotatedResizeSnap(n,raw,'mr',false,[ref],1,{smart:true})
 eq(localToWorld({...n,...snap.box},p(0,snap.box.height/2)),start)
 assert.ok(Math.abs(localToWorld({...n,...snap.box},p(snap.box.width,snap.box.height/2)).y-ref.bounds.top)<1e-8)
 assert.equal(snap.guides.some(x=>x.axis==='x'),false)
})
import {checkLayerLocks} from '../src/canvas/layerProtection.ts'
test('durable lock checks reject orientation-only edits that move a locked attachment, even without a bounding box change',()=>{
  const n=createNode('shape','qa',{x:-40,y:25,width:80,height:36}),edge={id:'lock',locked:true,from:{kind:'node',nodeId:n.id,anchor:'left'},to:{kind:'point',x:10,y:1}}
  for(const props of [{rotation:90},{flipX:true},{flipY:true}]){
    assert.throws(()=>checkLayerLocks(new Map([[n.id,n]]),new Map([[edge.id,edge]]),new Map(),[{before:n,after:{...n,...props}}],[],[]),/锁定/)
  }
})
