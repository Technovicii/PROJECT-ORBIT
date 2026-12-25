import {before,test} from 'node:test'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
import {build} from 'vite'
import os from 'node:os'
import {profile} from './browserProfile.mjs'
import {fixturePage} from './reminderFixture.mjs'
import {start,open,back,surface,named,idleFrame} from './canvasBrowserHelpers.mjs'
import {node,point,dragScreen} from './canvasElementHelpers.mjs'
import {graphRows,graphSnapshot,mindMenu,getNode} from './canvasGraphHelpers.mjs'
let bundle
before(async()=>{
  const out=await build({configFile:false,logLevel:'error',build:{write:false,lib:{entry:resolve('tests/canvasGraphFixture.mjs'),name:'graphQa',formats:['iife']}}})
  bundle=(Array.isArray(out)?out[0]:out).output.find(c=>c.type==='chunk').code
})
const counts=p=>p.evaluate(()=>({nodes:document.querySelectorAll('.canvas-node[data-kind="mind"]').length,
  edges:new Set([...document.querySelectorAll('path[data-canvas-edge-id]')].map(el=>el.getAttribute('data-canvas-edge-id'))).size,
  totalElements:document.querySelector('.canvas-surface').querySelectorAll('*').length}))
test('200 导图节点（100深链、多分支）和500普通边：初始化布局、实际局部拖动与折叠耗时和写入',{timeout:160000},async t=>{
  const {page:p}=await profile(t,1440,false);await p.setViewportSize({width:1440,height:900})
  await p.emulateMedia({reducedMotion:'reduce',colorScheme:'light'})
  await p.addInitScript(()=>{
    window.qaGraphWrites={boards:0,nodes:0,edges:0,views:0};const seen=new WeakMap()
    for(const method of ['put','add','delete','clear']){
      const native=IDBObjectStore.prototype[method]
      IDBObjectStore.prototype[method]=function(...args){
        const tx=this.transaction,name=this.name
        if(tx.db.name==='orbit.canvas'&&name in window.qaGraphWrites){
          let stores=seen.get(tx);if(!stores){stores=new Set();seen.set(tx,stores)}
          if(!stores.has(name)){stores.add(name);tx.addEventListener('complete',()=>window.qaGraphWrites[name]++,{once:true})}
        }
        return native.apply(this,args)
      }
    }
  })
  await fixturePage(p);await p.addScriptTag({content:bundle});const ids=await p.evaluate(()=>graphQa.seedGraph())
  const initial=await graphRows(p);assert.equal(initial.nodes.length,201);assert.equal(initial.edges.length,500)
  await start(p);const openStart=performance.now()
  await open(p,ids.boardId);await node(p,ids.rootId).waitFor();await named(p).waitFor()
  const firstReady=performance.now()-openStart,before=await counts(p)
  assert.ok(before.nodes>0&&before.nodes<=200&&before.edges>0)
  const oldFree=await getNode(p,ids.freeId),writes=()=>p.evaluate(()=>({...window.qaGraphWrites}))
  const beforeWrites=await writes()
  // Measure real pointer drag steps, collecting rAF intervals from the renderer.
  await p.evaluate(()=>{window.qaGraphFrames=[];let last;window.qaGraphRunning=true
    function tick(now){if(!window.qaGraphRunning)return;if(last!==undefined)window.qaGraphFrames.push(now-last);last=now;requestAnimationFrame(tick)}
    requestAnimationFrame(tick)
  })
  const a=await point(p,oldFree.x+oldFree.width/2,oldFree.y+oldFree.height/2)
  await dragScreen(p,a,{x:a.x+112,y:a.y-40},100);await named(p).waitFor()
  const intervals=await p.evaluate(()=>{window.qaGraphRunning=false;return window.qaGraphFrames.slice().sort((a,b)=>a-b)})
  assert.ok(intervals.length>10)
  const afterDrag=await writes(),moved=await getNode(p,ids.freeId)
  assert.ok(moved.x!==oldFree.x);assert.equal(afterDrag.boards-beforeWrites.boards,1);assert.equal(afterDrag.nodes-beforeWrites.nodes,1)
  const afterMove=await graphSnapshot(p),t0=performance.now()
  await mindMenu(p,ids.rootId,'折叠分支');await named(p).waitFor()
  const foldedMs=performance.now()-t0,folded=await counts(p),afterFold=await writes()
  assert.equal(folded.nodes,1);assert.ok(folded.edges<before.edges)
  assert.equal((await graphRows(p)).nodes.length,201);assert.equal((await graphRows(p)).edges.length,500)
  assert.equal(afterFold.boards-afterDrag.boards,1);assert.equal(afterFold.nodes-afterDrag.nodes,1)
  await mindMenu(p,ids.rootId,'展开分支');await named(p).waitFor();const expanded=await counts(p)
  assert.ok(expanded.nodes>1);assert.deepEqual(await graphSnapshot(p),afterMove)
  await back(p);assert.equal(await p.locator('.canvas-surface').count(),0)
  const pct=q=>+intervals[Math.floor((intervals.length-1)*q)].toFixed(2)
  t.diagnostic(JSON.stringify({browser:await p.evaluate(()=>navigator.userAgent),platform:os.platform(),logicalCpu:os.availableParallelism(),
    layoutMs:+ids.layoutMs.toFixed(2),firstReadyMs:Math.round(firstReady),before,foldedMs:Math.round(foldedMs),folded,expanded,
    frameSamples:intervals.length,p50:pct(.5),p95:pct(.95),p99:pct(.99),max:pct(1),
    beforeWrites,afterDrag,afterFold,afterExpand:await writes()}))
})
