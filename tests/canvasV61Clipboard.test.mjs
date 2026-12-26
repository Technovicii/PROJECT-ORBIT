import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {build} from 'vite'
import {chromium} from 'playwright-core'
import {createNode} from '../src/canvas/nodes.ts'
import {createEdge} from '../src/canvas/edges.ts'
import {createGroup} from '../src/canvas/groups.ts'
import {buildSelectionIndex} from '../src/canvas/selectionGeometry.ts'
import {buildSelectionCommand} from '../src/canvas/selectionCommands.ts'
import {planObjectClipboard} from '../src/canvas/objectClipboard.ts'

const board={id:'b',title:'合成剪贴板',revision:'r',createdAt:1,updatedAt:2,lifecycle:'life'}
const m={...createNode('mind',board.id,{x:0,y:0}),id:'root',collapsed:true}
const child={...createNode('mind',board.id,{x:250,y:0}),parentId:m.id,id:'child'}
const edge=(a,b)=>createEdge(board.id,{kind:'node',nodeId:a,anchor:'auto'},b)
const internal=edge(m.id,{kind:'node',nodeId:child.id,anchor:'auto'})
const crossing=edge(m.id,{kind:'point',x:550,y:35})
const keys=['node:root']
test('整棵折叠导图剪切先规划确认，折叠内部普通线保留、跨区线计数；旧复制命令不变',()=>{
 const index=buildSelectionIndex([m,child],[internal,crossing])
 const before=JSON.stringify([m,child,internal,crossing])
 const prior=buildSelectionCommand(index,keys,'copy')
 assert.equal(prior.mutation.edgeChanges.length,0)
 const plan=planObjectClipboard(index,keys,board,'cut')
 assert.equal(plan.treeCount,2);assert.equal(plan.crossingCount,1)
 assert.equal(plan.deletion.changes.length,2);assert.equal(plan.deletion.edgeChanges.length,2)
 assert.equal(JSON.stringify([m,child,internal,crossing]),before)
 assert.ok(Object.isFrozen(plan)&&Object.isFrozen(plan.board))
 const copy=planObjectClipboard(index,keys,board,'copy')
 assert.equal(copy.deletion,undefined);assert.equal(copy.treeCount,0)
})
test('锁定/隐藏子项和关联边一律拒绝剪切；仅选中绑定线而端点不在选区时不删除或复制',()=>{
 for(const n of [{...child,hidden:true},{...child,locked:true}])
   assert.throws(()=>planObjectClipboard(buildSelectionIndex([m,n],[internal,crossing]),keys,board,'cut'),/隐藏|锁定/)
 for(const e of [{...crossing,hidden:true},{...crossing,locked:true}]){
   const index=buildSelectionIndex([m,child],[internal,e])
   assert.throws(()=>planObjectClipboard(index,keys,board,'cut'),/隐藏|锁定/)
   assert.ok(planObjectClipboard(index,keys,board,'copy'),'copy without protected crossing relation is allowed')
 }
 const index=buildSelectionIndex([m,child],[internal,crossing])
 assert.throws(()=>planObjectClipboard(index,['edge:'+crossing.id],board,'cut'),/端点|两端/)
 const hiddenGroup={...createGroup(board.id,'隐藏编组'),hidden:true}
 const a={...createNode('note',board.id,{x:0,y:0}),groupId:hiddenGroup.id},b={...createNode('note',board.id,{x:300,y:0}),groupId:hiddenGroup.id}
 assert.throws(()=>planObjectClipboard(buildSelectionIndex([a,b],[],[hiddenGroup]),['group:'+hiddenGroup.id],board,'copy'),/隐藏|失效/)
})
test('画布内部复制在复制大型数组/读取图片前执行基准点数和唯一图片数量限额',()=>{
 const points=Array.from({length:60001},()=>({x:5,y:5,p:.5}))
 const ink=Array.from({length:2},(_,i)=>({...createNode('stroke',board.id,{x:i*30,y:0,width:20,height:20}),paths:[points],basePaths:[points]}))
 const inkIx=buildSelectionIndex(ink,[])
 assert.throws(()=>planObjectClipboard(inkIx,inkIx.selectable,board,'copy'),/容量/)
 const images=Array.from({length:257},(_,i)=>({...createNode('image',board.id,{x:(i%15)*24,y:Math.floor(i/15)*24,width:20,height:20}),assetId:'asset-'+i}))
 const imageIx=buildSelectionIndex(images,[])
 assert.throws(()=>planObjectClipboard(imageIx,imageIx.selectable,board,'copy'),/容量/)
})

let source,browser
before(async()=>{
 const built=await build({configFile:false,logLevel:'error',build:{write:false,lib:{entry:resolve('tests/canvasV61ClipboardHarness.mjs'),name:'clipboardQA',formats:['iife']}}})
 source=(Array.isArray(built)?built[0]:built).output.find(c=>c.type==='chunk').code
 browser=await chromium.launch(process.env.ORBIT_TEST_BROWSER_PATH?{executablePath:process.env.ORBIT_TEST_BROWSER_PATH}:{channel:'msedge'})
})
after(()=>browser?.close())
async function page(t){
 const c=await browser.newContext({offline:true,serviceWorkers:'block'})
 t.after(()=>c.close())
 const origin='https://orbit-clipboard.test'
 await c.route('**/*',r=>r.request().url()===origin+'/'?r.fulfill({body:'<title>合成剪贴板</title>',contentType:'text/html'}):r.abort())
 const p=await c.newPage();await p.goto(origin);await p.addScriptTag({content:source});return p
}

test('真实浏览器：先捕获原图、折叠导图、几何与基准笔迹；剪切清理原图后依然可重复粘贴独立完整对象',async t=>{
 const p=await page(t)
 const result=await p.evaluate(async()=>{
  const a=clipboardQA,b=await a.createBoard('合成剪贴板'),group={...a.createGroup(b.id,'复合组'),rotation:90,pivotX:8,pivotY:-14}
  const root={...a.createNode('mind',b.id,{x:10,y:20},1),collapsed:true,text:'根',groupId:group.id}
  const child={...a.createNode('mind',b.id,{x:300,y:20},2),parentId:root.id,text:'折叠后代'}
  const imgId='synthetic-picture',image={...a.createNode('image',b.id,{x:20,y:140,width:40,height:28},3),groupId:group.id,assetId:imgId,rotation:90}
  const ink={...a.createNode('stroke',b.id,{x:110,y:140,width:76,height:30},4),groupId:group.id,
    brush:{kind:'pen',version:1,width:4,color:'#228866',opacity:.8,smoothing:.5,sensitivity:.5,pressure:true,seed:64},
    paths:[[{x:5,y:10,p:.3},{x:25,y:12,p:.9},{x:55,y:18,p:.4}]],
    basePaths:[[{x:5,y:10,p:.3},{x:25,y:15,p:.9},{x:55,y:18,p:.4}]]}
  const geom={...a.createNode('geometry',b.id,{x:110,y:190,width:120,height:60},5),groupId:group.id,rotation:45,opacity:.4}
  const outside={...a.createNode('note',b.id,{x:700,y:10},6),text:'不能重连的外部对象'}
  const internal={...a.createEdge(b.id,{kind:'node',nodeId:root.id,anchor:'right'},{kind:'node',nodeId:child.id,anchor:'left'}),label:'隐藏于折叠',opacity:.6}
  const cross=a.createEdge(b.id,{kind:'node',nodeId:root.id,anchor:'top'},{kind:'node',nodeId:outside.id,anchor:'left'})
  const free={...a.createEdge(b.id,{kind:'point',x:40,y:270},{kind:'point',x:80,y:280}),groupId:group.id}
  const cv=new OffscreenCanvas(20,14),cx=cv.getContext('2d');cx.fillStyle='#d90a44';cx.fillRect(0,0,20,14)
  const prepared=await a.prepareCanvasImage(await cv.convertToBlob()),asset={...prepared,id:imgId,boardId:b.id}
  await a.commitScene(b.id,b.revision,{changes:[root,child,image,ink,geom,outside].map(after=>({before:null,after})),
    edgeChanges:[internal,cross,free].map(after=>({before:null,after})),groupChanges:[{before:null,after:group}],assets:[asset]})
  const initial=await a.loadScene(b.id),ix=s=>a.buildSelectionIndex(s.nodes,s.edges,s.groups),plan=a.planObjectClipboard(ix(initial),['group:'+group.id],initial.board,'cut')
  const clip=await a.captureObjectClipboard(plan)
  const copyDidNotWrite=(await a.loadScene(b.id)).board.revision===initial.board.revision
  const removed=await a.commitScene(b.id,initial.board.revision,plan.deletion)
  let purged=false;try{await a.loadAsset(imgId,b.id)}catch{purged=true}
  const after=await a.loadScene(b.id),target={x:1100,y:850}
  const first=a.pasteObjectClipboard(clip,ix(after),after.board,target)
  await a.commitScene(b.id,after.board.revision,first.mutation)
  const one=await a.loadScene(b.id)
  const rect=a.selectionBounds(ix(one),first.selection),center=[(rect.left+rect.right)/2,(rect.top+rect.bottom)/2]
  const second=a.pasteObjectClipboard(clip,ix(one),one.board,{x:1350,y:1150})
  await a.commitScene(b.id,one.board.revision,second.mutation)
  const two=await a.loadScene(b.id)
  const imageRows=two.nodes.filter(n=>n.kind==='image'),assetRows=await Promise.all(imageRows.map(n=>a.loadAsset(n.assetId,b.id)))
  const sameBytes=async(x,y)=>{const q=new Uint8Array(await x.arrayBuffer()),r=new Uint8Array(await y.arrayBuffer());return q.length===r.length&&q.every((v,i)=>v===r[i])}
  const imgs=await Promise.all(assetRows.map(async row=>({original:await sameBytes(row.blob,asset.blob),preview:await sameBytes(row.preview,asset.preview)})))
  const byKind=k=>two.nodes.filter(n=>n.kind===k)
  return {treeCount:plan.treeCount,crossingCount:plan.crossingCount,clipCount:clip.objectCount,purged,copyDidNotWrite,
    beforeCount:initial.nodes.length,afterCount:after.nodes.length,afterEdges:after.edges.length,center,imageRows,imgs,roots:byKind('mind').filter(n=>n.parentId===null),
    kids:byKind('mind').filter(n=>n.parentId!==null),geometry:byKind('geometry'),ink:byKind('stroke'),groups:two.groups,edges:two.edges,old:{root,child,image,ink,geom,outside,group,internal,cross,free},
    destination:two.nodes.find(n=>n.id===outside.id),z:[...two.nodes].map(n=>n.z)}
 })
 assert.equal(result.treeCount,2);assert.equal(result.crossingCount,1);assert.equal(result.clipCount,8)
 assert.equal(result.purged,true);assert.equal(result.copyDidNotWrite,true);assert.equal(result.afterCount,1);assert.equal(result.afterEdges,0);assert.deepEqual(result.center,[1100,850])
 assert.equal(result.imageRows.length,2);assert.equal(new Set(result.imageRows.map(n=>n.assetId)).size,2)
 assert.ok(result.imageRows.every(n=>n.id!==result.old.image.id&&n.assetId!==result.old.image.assetId&&n.rotation===90))
 assert.ok(result.imgs.every(a=>a.original&&a.preview))
 assert.equal(new Set(result.groups.map(g=>g.id)).size,2);assert.ok(result.groups.every(g=>g.id!==result.old.group.id&&g.rotation===90&&g.pivotX===8&&g.pivotY===-14))
 assert.ok(result.roots.every(n=>n.collapsed&&n.id!==result.old.root.id))
 assert.ok(result.kids.every(n=>result.roots.some(r=>r.id===n.parentId)&&n.id!==result.old.child.id))
 for(const g of result.geometry)for(const key of ['geometryKind','points','rotation','opacity'])assert.deepEqual(g[key],result.old.geom[key])
 for(const n of result.ink)for(const key of ['paths','basePaths','brush'])assert.deepEqual(n[key],result.old.ink[key])
 assert.equal(result.edges.length,4)
 assert.equal(result.edges.filter(e=>e.from.kind==='point'&&e.to.kind==='point').length,2)
 for(const e of result.edges.filter(e=>e.from.kind==='node')){
   assert.ok(result.roots.some(n=>n.id===e.from.nodeId));assert.ok(result.kids.some(n=>n.id===e.to.nodeId));assert.equal(e.label,'隐藏于折叠')
 }
 assert.ok(!result.edges.some(e=>e.from.nodeId===result.old.outside.id||e.to.nodeId===result.old.outside.id))
 assert.equal(result.destination.text,result.old.outside.text);assert.equal(result.destination.x,result.old.outside.x)
 assert.equal(new Set(result.z).size,result.z.length)
})

test('同板同生命周期约束、失效计划与取消不可捕获；失败剪切原件仍在且既有剪贴板可粘贴',async t=>{
 const p=await page(t)
 const r=await p.evaluate(async()=>{
  const a=clipboardQA,b=await a.createBoard('源'),other=await a.createBoard('另一张画布')
  const n={...a.createNode('note',b.id,{x:10,y:20}),text:'不丢失'}
  await a.commitScene(b.id,b.revision,{changes:[{before:null,after:n}]})
  const load=()=>a.loadScene(b.id),idx=s=>a.buildSelectionIndex(s.nodes,s.edges,s.groups),before=await load(),plan=a.planObjectClipboard(idx(before),['node:'+n.id],before.board,'cut')
  let aborted=false,stale=false,denied=false,outOfRange=false,cross=false,deadLife=false
  try{await a.captureObjectClipboard(plan,AbortSignal.abort())}catch(e){aborted=e.name==='AbortError'}
  const clip=await a.captureObjectClipboard(plan),additional=a.createNode('shape',b.id,{x:500,y:500})
  // Simulate a newer writer between successful clipboard capture and the
  // deletion CAS. The copy remains usable, and the source row is untouched.
  await a.commitScene(b.id,before.board.revision,{changes:[{before:null,after:additional}]})
  try{await a.captureObjectClipboard(plan)}catch(e){stale=true}
  try{await a.commitScene(b.id,before.board.revision,plan.deletion)}catch(e){denied=true}
  const still=await load()
  const o=await a.loadScene(other.id)
  try{a.pasteObjectClipboard(clip,idx(o),o.board,{x:0,y:0})}catch(e){cross=true}
  try{a.pasteObjectClipboard(clip,idx(still),still.board,{x:-10000000,y:0})}catch(e){outOfRange=true}
  const paste=a.pasteObjectClipboard(clip,idx(still),still.board,{x:1000,y:900})
  await a.commitScene(b.id,still.board.revision,paste.mutation)
  const final=await load(),trashed=await a.trashBoard(b.id,final.board.revision)
  const restored=await a.restoreBoard(b.id,trashed.revision),restoredScene=await load()
  try{a.pasteObjectClipboard(clip,idx(restoredScene),restored,{x:0,y:0})}catch(e){deadLife=true}
  return {aborted,stale,denied,cross,outOfRange,deadLife,originalStill:still.nodes.some(row=>row.id===n.id),notes:final.nodes.filter(row=>row.kind==='note').map(row=>row.text)}
 })
 assert.deepEqual(r,{aborted:true,stale:true,denied:true,cross:true,outOfRange:true,deadLife:true,originalStill:true,notes:['不丢失','不丢失']})
})

test('组内外粘贴：脱离旧组引用、在目标组内按原子操作加入新成员，不允许嵌套或锁定组',async t=>{
 const p=await page(t)
 const r=await p.evaluate(async()=>{
  const a=clipboardQA,b=await a.createBoard('合成组内粘贴'),g=a.createGroup(b.id,'目标组')
  const first={...a.createNode('shape',b.id,{x:0,y:0}),groupId:g.id},second={...a.createNode('note',b.id,{x:350,y:0}),groupId:g.id}
  const source={...a.createNode('note',b.id,{x:0,y:350}),text:'独立对象'}
  await a.commitScene(b.id,b.revision,{changes:[first,second,source].map(after=>({before:null,after})),groupChanges:[{before:null,after:g}]})
  const load=()=>a.loadScene(b.id),ix=(s,scope=null)=>a.buildSelectionIndex(s.nodes,s.edges,s.groups,scope)
  const s=await load(),clip=await a.captureObjectClipboard(a.planObjectClipboard(ix(s),['node:'+source.id],s.board,'copy'))
  const into=a.pasteObjectClipboard(clip,ix(s,g.id),s.board,{x:175,y:240})
  await a.commitScene(b.id,s.board.revision,into.mutation)
  const t=await load(),insideId=into.mutation.changes[0].after.id
  const inside=a.planObjectClipboard(ix(t,g.id),['node:'+insideId],t.board,'copy'),innerClip=await a.captureObjectClipboard(inside)
  const loose=a.pasteObjectClipboard(innerClip,ix(t),t.board,{x:900,y:650})
  await a.commitScene(b.id,t.board.revision,loose.mutation)
  const current=await load(),groupClip=await a.captureObjectClipboard(a.planObjectClipboard(ix(current),['group:'+g.id],current.board,'copy'))
  let nested=false,locked=false
  try{a.pasteObjectClipboard(groupClip,ix(current,g.id),current.board,{x:0,y:0})}catch(e){nested=/嵌套/.test(e.message)}
  try{a.pasteObjectClipboard(clip,a.buildSelectionIndex(current.nodes,current.edges,[{...g,locked:true}],g.id),current.board,{x:0,y:0})}catch(e){locked=/锁定/.test(e.message)}
  return {nested,locked,into:current.nodes.find(n=>n.id===insideId).groupId,loose:current.nodes.find(n=>n.id===loose.mutation.changes[0].after.id).groupId??null,group:g.id,selection:into.selection}
 })
 assert.equal(r.nested,true);assert.equal(r.locked,true);assert.equal(r.into,r.group);assert.equal(r.loose,null);assert.match(r.selection[0],/^node:/)
})
