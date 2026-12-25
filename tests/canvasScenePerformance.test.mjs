// Real production opening/rendering, 500 validated persisted nodes, 20 decodable assets.
import {before,test} from 'node:test'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
import {build} from 'vite'
import os from 'node:os'
import {profile} from './browserProfile.mjs'
import {fixturePage} from './reminderFixture.mjs'
import {start,open,back,surface,named,button} from './canvasBrowserHelpers.mjs'
import {rows,nodes} from './canvasElementHelpers.mjs'
let seedBundle
before(async()=>{
  const out=await build({configFile:false,logLevel:'error',build:{write:false,lib:{entry:resolve('tests/canvasSceneFixture.mjs'),name:'canvasSceneQa',formats:['iife']}}})
  seedBundle=(Array.isArray(out)?out[0]:out).output.find(c=>c.type==='chunk').code
})
test('500 个节点、20 张真实可解码图片：首开与滚动、帧间隔、裁剪、反复切板释放 URL',{timeout:180000},async t=>{
  const {page:p,context}=await profile(t,1440,false);await p.setViewportSize({width:1440,height:900})
  await p.addInitScript(()=>{
    const create=URL.createObjectURL,revoke=URL.revokeObjectURL
    const live=window.qaCanvasUrls=new Set()
    window.qaCanvasUrlStats={created:0,revoked:0,peak:0,writes:0}
    URL.createObjectURL=function(blob){const u=create.call(this,blob);if(blob.type.startsWith('image/')){live.add(u);window.qaCanvasUrlStats.created++;window.qaCanvasUrlStats.peak=Math.max(window.qaCanvasUrlStats.peak,live.size)}return u}
    URL.revokeObjectURL=function(u){if(live.delete(u))window.qaCanvasUrlStats.revoked++;return revoke.call(this,u)}
    const put=IDBObjectStore.prototype.put,seen=new WeakSet()
    IDBObjectStore.prototype.put=function(...args){
      if(this.transaction.db.name==='orbit.canvas'&&this.name==='views'&&!seen.has(this.transaction)){seen.add(this.transaction);this.transaction.addEventListener('complete',()=>window.qaCanvasUrlStats.writes++,{once:true})}
      return put.apply(this,args)
    }
  })
  await fixturePage(p);await p.addScriptTag({content:seedBundle});const ids=await p.evaluate(()=>canvasSceneQa.seed())
  const initial=await rows(p);assert.equal(initial.nodes.length,500);assert.equal(initial.assets.length,20)
  await start(p);assert.equal(await nodes(p).count(),0);assert.deepEqual(await p.evaluate(()=>window.qaCanvasUrls.size),0)
  const t0=performance.now();await open(p,ids.a);await nodes(p).first().waitFor()
  const firstVisible=performance.now()-t0
  await p.waitForFunction(()=>[...document.querySelectorAll('.canvas-node img')].some(x=>x.complete&&x.naturalWidth>0))
  const firstImage=performance.now()-t0,visible=await nodes(p).count()
  assert.ok(visible>0&&visible<350,`Initial rendered ${visible} of 500`)
  await p.getByRole('region',{name:'画布交互区'}).focus()
  const cl=await context.newCDPSession(p);await cl.send('Performance.enable');const before=Object.fromEntries((await cl.send('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]))
  const m=await p.evaluate(async()=>{
    const s=document.querySelector('.canvas-surface'),b=s.getBoundingClientRect(),x=b.left+b.width*.48,y=b.top+b.height*.5,frames=[]
    let start,last,events=0,peak=0,min=500
    await new Promise(resolve=>{function frame(now){
      if(start===undefined)start=now
      if(last!==undefined)frames.push(now-last);last=now
      if(now-start>=30000){resolve();return}
      const zoom=events%36===1||events%36===19,dy=zoom?(events%36===1?100:-100):(events%120<60?8:-8)
      s.dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,clientX:x,clientY:y,deltaX:zoom?0:(events%120<60?4:-4),deltaY:dy}))
      if(events%5===0){const n=s.querySelectorAll('.canvas-node').length;peak=Math.max(n,peak);min=Math.min(n,min)}
      events++;requestAnimationFrame(frame)
    }requestAnimationFrame(frame)})
    const ordered=frames.sort((a,b)=>a-b),at=q=>+ordered[Math.floor((ordered.length-1)*q)].toFixed(2)
    return {duration:+((last-start)/1000).toFixed(2),events,p50:at(.5),p95:at(.95),p99:at(.99),max:at(1),peak,min}
  })
  const after=Object.fromEntries((await cl.send('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]));await cl.detach()
  await named(p).waitFor();assert.ok(m.peak<500&&m.events>100)
  for(let i=0;i<3;i++){
    await back(p);await p.waitForFunction(()=>window.qaCanvasUrls.size===0)
    await open(p,ids.b);assert.equal(await nodes(p).count(),0);await back(p)
    await open(p,ids.a);await nodes(p).first().waitFor()
  }
  await back(p);await p.waitForFunction(()=>window.qaCanvasUrls.size===0)
  const url=await p.evaluate(()=>({...window.qaCanvasUrlStats,live:window.qaCanvasUrls.size}))
  const saved=await rows(p);assert.deepEqual(saved.nodes,initial.nodes);assert.deepEqual(saved.assets,initial.assets)
  t.diagnostic(JSON.stringify({browser:await p.evaluate(()=>navigator.userAgent),platform:os.platform(),logicalCpu:os.availableParallelism(),firstVisibleMs:Math.round(firstVisible),firstImageMs:Math.round(firstImage),initialVisible:visible,initialOffscreen:500-visible,...m,mainThreadTaskSeconds:+(after.TaskDuration-before.TaskDuration).toFixed(3),url}))
})
