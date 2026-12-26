// Separate, reproducible 60-second acceptance drill, not a hardware FPS guarantee.
// Real off-line production page, synthetic WheelEvents, actual IDB commits and rAF timestamps.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import {profile,origin} from './browserProfile.mjs'
import {start,create,back,surface,button,pose} from './canvasBrowserHelpers.mjs'
const listenerTypes=new Set(['wheel','keydown','keyup','blur','pointerdown','pointermove','pointerup','pointercancel','lostpointercapture','visibilitychange','pagehide','beforeunload'])
async function listeners(client,expression,scripts){
  const {result}=await client.send('Runtime.evaluate',{expression,objectGroup:'canvas-qa'})
  const {listeners}=await client.send('DOMDebugger.getEventListeners',{objectId:result.objectId})
  return listeners.filter(l=>listenerTypes.has(l.type)&&scripts.get(l.scriptId)?.startsWith(origin+'/assets/')).map(l=>l.type+':'+l.useCapture+':'+l.scriptId+':'+l.lineNumber+':'+l.columnNumber).sort()
}
const metrics=async c=>Object.fromEntries((await c.send('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]))
test('60 秒连续平移与缩放：帧间隔、写入合并、DOM 数量、卸载清理', {timeout:160000},async t=>{
  const {context,page:p}=await profile(t,1440,false)
  await p.setViewportSize({width:1440,height:900})
  await p.emulateMedia({reducedMotion:'reduce',colorScheme:'light'})
  await p.addInitScript(()=>{
    window.qaCanvasPerf={transactions:0,observed:0};const seen=new WeakSet()
    for(const op of ['put','add']){
      const native=IDBObjectStore.prototype[op]
      IDBObjectStore.prototype[op]=function(...args){const tx=this.transaction
        if(this.name==='views'&&tx.db.name==='orbit.canvas'&&!seen.has(tx)){
          seen.add(tx);tx.addEventListener('complete',()=>window.qaCanvasPerf.transactions++,{once:true})}
        return native.apply(this,args)
      }
    }
    const NativeRO=window.ResizeObserver
    window.ResizeObserver=class extends NativeRO{
      constructor(cb){super(cb);this.qaTargets=new Set()}
      observe(el,opts){if(el.matches('.canvas-surface')&&!this.qaTargets.has(el)){this.qaTargets.add(el);window.qaCanvasPerf.observed++}return super.observe(el,opts)}
      unobserve(el){if(this.qaTargets.delete(el))window.qaCanvasPerf.observed--;return super.unobserve(el)}
      disconnect(){window.qaCanvasPerf.observed-=this.qaTargets.size;this.qaTargets.clear();return super.disconnect()}
    }
  })
  await start(p)
  const cl=await context.newCDPSession(p),scripts=new Map()
  // The automation driver installs its own pointer interceptors lazily. Only
  // count listeners owned by same-origin production assets, never driver code.
  cl.on('Debugger.scriptParsed',({scriptId,url})=>scripts.set(scriptId,url))
  await cl.send('Debugger.enable');await cl.send('Performance.enable')
  const globalBefore=await Promise.all(['window','document'].map(n=>listeners(cl,n,scripts)))
  await create(p,'性能实验');const s=surface(p);await s.evaluate(e=>{window.qaMeasuredCanvas=e})
  const active=await listeners(cl,'window.qaMeasuredCanvas',scripts)
  const cpuBefore=await metrics(cl),browser=(await cl.send('Browser.getVersion')).product
  const m=await p.evaluate(async()=>{
    const surface=window.qaMeasuredCanvas,box=surface.getBoundingClientRect()
    const x=Math.round(box.left+box.width*.44),y=Math.round(box.top+box.height*.51)
    const initial=window.qaCanvasPerf.transactions,nodes=()=>surface.querySelectorAll('*').length
    const startNodes=nodes(),frames=[];let maxNodes=startNodes,n=0,last,start
    await new Promise(resolve=>{
      const tick=now=>{
        if(start===undefined)start=now
        if(last!==undefined)frames.push(now-last)
        last=now
        if(now-start>=60000){resolve();return}
        // Zoom in/out in short alternating bursts, interleaved with frequent trackpad pan.
        const z=n%24===1||n%24===13
        const [dx,dy]=z?[0,n%24===1?-120:120]:[4,n%48<24?2:-2]
        surface.dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,clientX:x,clientY:y,deltaMode:0,deltaX:dx,deltaY:dy}))
        n++;if(n%20===0)maxNodes=Math.max(maxNodes,nodes());requestAnimationFrame(tick)
      };requestAnimationFrame(tick)
    })
    const sorted=frames.slice().sort((a,b)=>a-b),pct=q=>Number(sorted[Math.floor(q*(sorted.length-1))].toFixed(2))
    return {seconds:+((last-start)/1000).toFixed(3),events:n,frameP50ms:pct(.5),frameP95ms:pct(.95),frameP99ms:pct(.99),frameMaxMs:pct(1),
      startNodes,maxNodes,endNodes:nodes(),initialWrites:initial,duringWrites:window.qaCanvasPerf.transactions-initial,observed:window.qaCanvasPerf.observed}
  })
  const cpuAfter=await metrics(cl),final=await pose(p)
  assert.ok(m.seconds>=60&&m.events>200&&m.duringWrites>=1&&m.duringWrites<m.events/5,JSON.stringify(m))
  assert.ok(m.observed>0&&active.length>0,'active listeners/ResizeObserver measured');assert.equal(m.maxNodes,m.startNodes);assert.equal(m.endNodes,m.startNodes);assert.ok(Math.abs(final.cx)>50)
  await p.getByText('已保存',{exact:true}).first().waitFor();await back(p);await button(p,'新建画布').first().waitFor()
  const globalAfter=await Promise.all(['window','document'].map(n=>listeners(cl,n,scripts)))
  const released=await listeners(cl,'window.qaMeasuredCanvas',scripts)
  const check=()=>p.evaluate(()=>({...window.qaCanvasPerf}))
  const after=await check();await p.waitForTimeout(2100);assert.deepEqual(await check(),after)
  assert.deepEqual(globalAfter,globalBefore,'window/document scoped listeners removed')
  assert.equal(released.length,0,'removed element has no native gesture listeners');assert.equal(after.observed,0)
  t.diagnostic(JSON.stringify({browser,platform:os.platform(),arch:os.arch(),logicalCpu:os.availableParallelism(),
    ...m,totalWrites:after.transactions-m.initialWrites,mainThreadTaskSeconds:+(cpuAfter.TaskDuration-cpuBefore.TaskDuration).toFixed(3),
    activeSurfaceListeners:active.length,detachedSurfaceListeners:released.length,resizeTargetsAfter:after.observed,
    globalBefore:globalBefore.map(x=>x.length),globalAfter:globalAfter.map(x=>x.length)}))
  await cl.send('Runtime.releaseObjectGroup',{objectGroup:'canvas-qa'});await cl.detach()
})
