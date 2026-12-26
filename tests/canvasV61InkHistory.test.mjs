import assert from 'node:assert/strict'
import {before,test} from 'node:test'
import {resolve} from 'node:path'
import {build} from 'vite'
import {origin,profile} from './browserProfile.mjs'
let source
before(async()=>{
 const out=await build({configFile:false,logLevel:'error',build:{write:false,lib:{entry:resolve('tests/canvasV61InkHistoryHarness.mjs'),formats:['iife'],name:'inkOps'}}})
 source=(Array.isArray(out)?out[0]:out).output.find(c=>c.type==='chunk').code
})
async function setup(t){
 const {page}=await profile(t,1000,false)
 await page.route(origin+'/**',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><title>合成笔迹历史测试</title>'}))
 await page.goto(origin);await page.addScriptTag({content:source})
 return page
}
test('IndexedDB 历史保存完整旧→新基准差量，撤销/重做、基准 CAS、跨会话冲突及字节预算拒绝均原子',async t=>{
 const p=await setup(t)
 const r=await p.evaluate(async()=>{
  const b=await inkOps.createBoard('合成笔迹历史'),make=(count)=>({...inkOps.createNode('stroke',b.id,{x:-70,y:-100,width:320,height:160},7),
   rotation:24,flipX:true,brush:{kind:'pen',version:1,width:4,color:'#246b80',opacity:.86,smoothing:0,sensitivity:.7,pressure:true,seed:913},
   paths:[Array.from({length:count},(_,i)=>({x:14+i*280/(count-1),y:70+Math.sin(i/4)*12,p:.5+Math.sin(i/5)*.3}))]})
  const n=make(35)
  await inkOps.commitScene(b.id,b.revision,{changes:[{before:null,after:n}]})
  const old=await inkOps.loadScene(b.id),s=inkOps.createSceneSession(old),stale=inkOps.createSceneSession(await inkOps.loadScene(b.id))
  const prior=s.snapshot().nodes[0],edit=structuredClone(inkOps.editStrokeBrush(prior,{smoothing:.87,width:7}))
  const expected=structuredClone(edit)
  const committed=s.execute({changes:[{before:prior,after:edit}]})
  // Command ownership is taken before the async transaction, including raw base.
  edit.basePaths[0][2].x+=1
  if(!await committed)throw s.snapshot().error
  const after=s.snapshot().nodes[0],stored=await inkOps.loadScene(b.id)
  const persisted=inkOps.nodeEqual(after,stored.nodes[0]),frozen=Object.isFrozen(after.basePaths[0][2])
  const ownsBase=expected.basePaths[0][2].x===after.basePaths[0][2].x
  const receipt=s.historyUsage(),exactBytes=new TextEncoder().encode(JSON.stringify({changes:[{before:prior,after}],edgeChanges:[],groupChanges:[]})).length
  // Stale raw before-image cannot match merely by revision.
  const wrong=structuredClone(after);wrong.basePaths[0][3].y+=.2
  let baseCAS=false
  try{await inkOps.commitScene(b.id,stored.board.revision,{changes:[{before:wrong,after:{...after,x:after.x+2}}]})}catch(e){baseCAS=String(e).includes('没有覆盖')}
  const outdated=stale.snapshot().nodes[0],staleAllowed=await stale.execute({changes:[{before:outdated,after:{...outdated,x:49}}]})
  if(!await s.undo())throw s.snapshot().error
  const undo=await inkOps.loadScene(b.id)
  if(!await s.redo())throw s.snapshot().error
  const redo=await inkOps.loadScene(b.id)
  const content=n=>{const copy={...n};delete copy.revision;return copy}
  const same=(a,b)=>JSON.stringify(content(a))===JSON.stringify(content(b))
  // Same legacy board cannot publish a change whose combined base + rendered
  // before/after exceeds the session's explicit history byte quota.
  const large=make(200)
  await inkOps.commitScene(b.id,redo.board.revision,{changes:[{before:null,after:large}]})
  const snap=await inkOps.loadScene(b.id),largeBefore=snap.nodes.find(n=>n.id===large.id),largeAfter=inkOps.editStrokeBrush(largeBefore,{smoothing:.9})
  const oldOnlyBytes=new TextEncoder().encode(JSON.stringify({changes:[{before:largeBefore,after:{...largeBefore,brush:{...largeBefore.brush,color:'#010203'}}}],edgeChanges:[],groupChanges:[]})).length
  const editBytes=new TextEncoder().encode(JSON.stringify({changes:[{before:largeBefore,after:largeAfter}],edgeChanges:[],groupChanges:[]})).length
  const budget=Math.floor((oldOnlyBytes+editBytes)/2),limited=inkOps.createSceneSession(snap,undefined,budget)
  const accepted=await limited.execute({changes:[{before:largeBefore,after:largeAfter}]})
  const rejectedAfter=await inkOps.loadScene(b.id)
  return {persisted,frozen,ownsBase,receipt,exactBytes,baseCAS,staleAllowed,oldUndo:same(undo.nodes[0],prior),redo:same(redo.nodes[0],after),
   accepted,error:String(limited.snapshot().error),budget,oldOnlyBytes,editBytes,unchanged:rejectedAfter.board.revision===snap.board.revision&&inkOps.nodeEqual(rejectedAfter.nodes.find(n=>n.id===large.id),largeBefore),history:limited.historyUsage()}
 })
 assert.ok(r.persisted&&r.frozen&&r.ownsBase&&r.baseCAS&&r.oldUndo&&r.redo)
 assert.equal(r.staleAllowed,false)
 assert.equal(r.receipt.undo,1);assert.equal(r.receipt.bytes,r.exactBytes)
 assert.ok(r.oldOnlyBytes<r.budget&&r.budget<r.editBytes)
 assert.equal(r.accepted,false);assert.match(r.error,/超出单步撤销容量/);assert.ok(r.unchanged)
 assert.equal(r.history.undo,0);assert.equal(r.history.bytes,0)
})
