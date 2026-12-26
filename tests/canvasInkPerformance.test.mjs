// Offline built UI, 1,000 seeded editable strokes, then a single 8,193-sample long stroke.
// Heap deltas and StorageManager estimates are observations, not exact undo bytes or disk allocations.
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {inkPage,screenPoints,device,inkTool,hideSettings,stats,strokes,nstrokes,exactInk} from './canvasInkUiHelpers.mjs'
import {dbRows,untilRows} from './canvasV4UiHelpers.mjs'
import {button,named,shot} from './canvasBrowserHelpers.mjs'
test('千笔画布上持续书写：8193 个指针样本、一次内容事务、可重放/撤销，记录渲染与空间测量',{timeout:180000},async t=>{
  const {page:p}=await inkPage(t,'stress');await inkTool(p);await hideSettings(p)
  assert.equal(strokes(await dbRows(p)).length,1000);await stats(p)
  const samples=8193,batch=128
  const trace=Array.from({length:samples},(_,i)=>[-240+480*i/(samples-1),-14+30*Math.sin(i*.0036)+5*Math.sin(i*.028),.49+.42*Math.sin(i*.004)])
  const screen=await screenPoints(p,trace),driver=await device(p)
  const dbBefore=await p.evaluate(async()=>{const e=await navigator.storage.estimate();return {origin:e.usage,idb:e.usageDetails?.indexedDB}})
  const heapBase=(await driver.cdp.send('Runtime.getHeapUsage')).usedSize
  // Driver provides real, captured pen moves with deterministic coalesced batches.
  await p.evaluate(({screen,batch})=>{
    let offset=1;window.qaDelivered=0
    window.addEventListener('pointermove',e=>{
      if(e.pointerType!=='pen'||!(e.buttons&1)||offset>=screen.length)return
      const group=screen.slice(offset,offset+batch);offset+=group.length
      const seq=group.slice(0,-1).map(pt=>new PointerEvent('pointermove',{pointerId:e.pointerId,pointerType:'pen',
        clientX:pt.x,clientY:pt.y,pressure:pt.pressure,buttons:1}))
      Object.defineProperty(e,'getCoalescedEvents',{value:()=>{window.qaDelivered+=group.length;return seq}})
    },true)
  },{screen,batch})
  const started=performance.now();let released,done,ink,heapWithUndo
  try{
    await driver.down(screen[0])
    for(let i=batch;i<samples;i+=batch){
      await driver.move(screen[i])
      // Preserve real inter-frame presentation opportunities rather than a synchronous synthetic loop.
      if((i/batch)%3===0)await p.evaluate(()=>new Promise(requestAnimationFrame))
    }
    const samplesReceived=await p.evaluate(()=>window.qaDelivered);assert.equal(samplesReceived,samples-1)
    assert.equal(await p.evaluate(()=>window.inkQa.writes),0)
    released=performance.now();await driver.up(screen.at(-1))
    await p.waitForFunction(()=>window.inkQa.commits===1);done=performance.now();await named(p).waitFor()
    heapWithUndo=(await driver.cdp.send('Runtime.getHeapUsage')).usedSize
    const result=await nstrokes(p,1001);ink=result.nodes.find(n=>n.z>=1000)
    assert.ok(ink,'new stroke above 1000 fixtures')
  }finally{await driver.dispose()}
  const obs=await p.evaluate(async()=>{const q=window.inkQa;q.done=true;const e=await navigator.storage.estimate();return {frames:q.gestureFrames,writes:q.writes,commits:q.commits,upToTx:q.commitAt-q.upAt,usage:{origin:e.usage,idb:e.usageDetails?.indexedDB}}})
  const stored=ink.paths.flat().length;assert.ok(stored>12&&stored<=samples)
  assert.equal(obs.writes,1);assert.equal(obs.commits,1);assert.ok(obs.frames.length>10)
  const frames=obs.frames.toSorted((a,b)=>a-b),q=f=>+frames[Math.floor((frames.length-1)*f)].toFixed(2)
  const encoded=Buffer.byteLength(JSON.stringify(ink),'utf8')
  const historyBytes=Buffer.byteLength(JSON.stringify({changes:[{before:null,after:ink}],edgeChanges:[],groupChanges:[]}),'utf8')
  const undoAt=performance.now();await button(p,'撤销').click()
  await untilRows(p,r=>r.nodes.length===1000,'one undo removes only long stroke');const undoDone=performance.now()
  await button(p,'重做').click()
  const rr=await nstrokes(p,1001);assert.deepEqual(exactInk(rr.nodes.find(n=>n.id===ink.id)),exactInk(ink))
  await shot(p,'45-06-long-ink')
  t.diagnostic(JSON.stringify({evidence:'synthetic CDP pen; externally supplied coalesced samples; real production Chromium',
    existingStrokes:1000,worldSamples:samples,storedPoints:stored,nodeWrites:obs.writes,contentTransactions:obs.commits,
    dragDriverMs:Math.round(released-started),releaseToObservedCommitDriverMs:Math.round(done-released),pointerUpToIdbOnCompleteMs:Math.round(obs.upToTx),
    undoToObservedRowsMs:Math.round(undoDone-undoAt),frameSamples:frames.length,frameP50Ms:q(.5),frameP95Ms:q(.95),frameMaxMs:q(1),
    addedNodeSerializedJsonBytes:encoded,singleUndoDeltaEncodedBytes:historyBytes,originAndIdbEstimateBeforeBytes:dbBefore,originAndIdbEstimateAfterBytes:obs.usage,
    heapBeforeBytes:heapBase,heapWithStrokeAndUndoBytes:heapWithUndo}))
})
