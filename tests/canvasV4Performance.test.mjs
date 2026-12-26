// This is a real offline production-UI scenario; instrumentation lives in the
// isolated test page and never changes geometry, transaction contents or time.
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {profile} from './browserProfile.mjs'
import {button,named} from './canvasBrowserHelpers.mjs'
import {buildSelectionIndex,marqueeSelection} from '../src/canvas/selectionGeometry.ts'
import {point} from './canvasElementHelpers.mjs'
import {boardFixture,dbRows,get,marquee,untilRows,boxXY} from './canvasV4UiHelpers.mjs'
test('1,000 个对象：框选 100 个并共同拖动，一次内容事务，其余 900 个不变',{timeout:150000},async t=>{
  const {page:p}=await profile(t,1440,false);await p.setViewportSize({width:1440,height:900})
  await p.emulateMedia({reducedMotion:'reduce',colorScheme:'light'})
  const ids=await boardFixture(p,'stress'),initial=await dbRows(p)
  assert.equal(initial.nodes.length,1000)
  const candidateProbe=marqueeSelection(buildSelectionIndex(initial.nodes,initial.edges,initial.groups),
    {left:-311,top:-174,right:22,bottom:163})
  assert.equal(candidateProbe.keys.length,100);assert.equal(candidateProbe.candidates,100)
  await p.evaluate(()=>{
    const seen=new WeakSet()
    const stats=window.qaV4Bench={rows:0,tx:0,boards:0,intervals:[]}
    for(const verb of ['add','put','delete','clear']){
      const fn=IDBObjectStore.prototype[verb]
      IDBObjectStore.prototype[verb]=function(...args){
        if(this.transaction.db.name==='orbit.canvas'&&['groups','boards','edges','nodes'].includes(this.name)){
          const tx=this.transaction
          if(!seen.has(tx)){seen.add(tx);tx.addEventListener('complete',()=>stats.tx++,{once:true})}
          if(this.name==='nodes')stats.rows++
          if(this.name==='boards')stats.boards++
        }
        return fn.apply(this,args)
      }
    }
  })
  const t0=performance.now()
  await marquee(p,-311,-174,22,163)
  await p.waitForFunction(()=>document.querySelector('[data-canvas-selection-count]')?.getAttribute('data-canvas-selection-count')==='100')
  const marqueeDriverMs=performance.now()-t0
  assert.equal(await p.evaluate(()=>window.qaV4Bench.tx),0,'marquee writes no content')
  const a=await point(p,-288,-148),b=await point(p,-247,-121)
  await p.keyboard.down('Alt') // disable snapping so expected deltas are deterministic
  await p.mouse.move(a.x,a.y);await p.mouse.down()
  const dragAt=performance.now()
  await p.evaluate(()=>{
    const s=window.qaV4Bench;s.running=true;let last
    function tick(ts){if(!s.running)return;if(last!==undefined)s.intervals.push(ts-last);last=ts;requestAnimationFrame(tick)}
    requestAnimationFrame(tick)
  })
  try{
    for(let i=1;i<=35;i++){
      await p.mouse.move(a.x+(b.x-a.x)*i/35,a.y+(b.y-a.y)*i/35)
      await p.evaluate(()=>new Promise(requestAnimationFrame))
    }
    assert.equal(await p.evaluate(()=>window.qaV4Bench.tx),0,'preview never writes')
  }finally{await p.mouse.up();await p.keyboard.up('Alt')}
  const upAt=performance.now()
  const moved=await untilRows(p,r=>get(r,ids.n0).x!==get(initial,ids.n0).x,'100-object commit')
  await named(p).waitFor();const commitDriverMs=performance.now()-upAt
  const stats=await p.evaluate(()=>{window.qaV4Bench.running=false;return {...window.qaV4Bench}})
  const dist=n=>[get(moved,n).x-get(initial,n).x,get(moved,n).y-get(initial,n).y]
  const [dx,dy]=dist(ids.n0);assert.equal(dx,41);assert.equal(dy,27)
  for(let i=0;i<100;i++)assert.deepEqual(dist(ids['n'+i]),[dx,dy])
  for(let i=100;i<1000;i++)assert.deepEqual(boxXY(get(initial,ids['n'+i])),boxXY(get(moved,ids['n'+i])))
  assert.equal(stats.tx,1,'exactly one complete IDB content transaction');assert.equal(stats.boards,1);assert.equal(stats.rows,100)
  const frames=stats.intervals.toSorted((a,b)=>a-b)
  assert.ok(frames.length>10)
  const q=f=>+frames[Math.floor((frames.length-1)*f)].toFixed(2)
  t.diagnostic(JSON.stringify({browser:await p.evaluate(()=>navigator.userAgent),sceneCount:1000,broadPhaseCandidates:candidateProbe.candidates,selectedCount:100,restUnchanged:900,
    marqueeDriverMs:Math.round(marqueeDriverMs),dragDriverMs:Math.round(upAt-dragAt),releaseToVerifiedMs:Math.round(commitDriverMs),
    frameSamples:frames.length,p50:q(.5),p95:q(.95),max:q(1),contentTransactions:stats.tx,nodeWrites:stats.rows,boardWrites:stats.boards}))
  await button(p,'撤销').click();await untilRows(p,r=>get(r,ids.n0).x===get(initial,ids.n0).x,'one undo')
  const undone=await dbRows(p);for(const n of initial.nodes)assert.deepEqual(boxXY(get(undone,n.id)),boxXY(n))
})
test('实际鼠标往返拖动整组 100 次，成员无相对漂移、无双倍位移',{timeout:220000},async t=>{
  const {page:p}=await profile(t,1440,false);await p.setViewportSize({width:1440,height:900})
  const ids=await boardFixture(p,'swatches')
  const {clickWorld}=await import('./canvasElementHelpers.mjs')
  const {toggle,key}=await import('./canvasV4UiHelpers.mjs')
  await clickWorld(p,-105,-25);await toggle(p,130,-25);await key(p,'Control+g')
  const baseline=await untilRows(p,r=>r.groups.length===1,'two swatches form one group')
  await p.evaluate(()=>{
    const fn=IDBObjectStore.prototype.put;window.qa44CommittedDrags=0
    IDBObjectStore.prototype.put=function(...args){
      if(this.name==='boards'&&this.transaction.db.name==='orbit.canvas')
        this.transaction.addEventListener('complete',()=>{window.qa44CommittedDrags++},{once:true})
      return fn.apply(this,args)
    }
  })
  const a=await point(p,-105,-25),b={x:a.x+13,y:a.y+9}
  await p.keyboard.down('Alt')
  try {
    for(let i=0;i<100;i++){
      const start=i%2?b:a,end=i%2?a:b
      await p.mouse.move(start.x,start.y);await p.mouse.down();await p.mouse.move(end.x,end.y);await p.mouse.up()
      await p.waitForFunction(n=>window.qa44CommittedDrags>=n,i+1)
      if(i===0||i===49||i===98){
        const rows=await dbRows(p)
        for(const id of [ids.magenta,ids.blue]){
          assert.equal(get(rows,id).x-get(baseline,id).x,i%2?0:13)
          assert.equal(get(rows,id).y-get(baseline,id).y,i%2?0:9)
        }
      }
    }
  }finally{await p.keyboard.up('Alt')}
  assert.equal(await p.evaluate(()=>window.qa44CommittedDrags),100)
  const final=await dbRows(p)
  for(const n of baseline.nodes)assert.deepEqual(boxXY(get(final,n.id)),boxXY(n))
})
