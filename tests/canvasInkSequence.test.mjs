// Deliberately stall a real IndexedDB writer; rapid input must keep gesture ordering
// independent of transaction latency. Only synthetic ink and isolated browser profiles.
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {button,surface,idleFrame,pose} from './canvasBrowserHelpers.mjs'
import {quotaFault} from './canvasElementHelpers.mjs'
import {dbRows} from './canvasV4UiHelpers.mjs'
import {inkPage,inkTool,hideSettings,screenPoints,draw,nstrokes,strokes,points} from './canvasInkUiHelpers.mjs'

async function stallWriter(p){
  await p.evaluate(async()=>{
    const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('orbit.canvas');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})
    await new Promise((resolve,reject)=>{
      const tx=db.transaction('nodes','readwrite'),store=tx.objectStore('nodes')
      let released=false;window.releaseSyntheticInkStall=()=>{released=true}
      tx.oncomplete=()=>db.close();tx.onerror=()=>{db.close();reject(tx.error)}
      function keep(){const r=store.get('synthetic-idle');r.onsuccess=()=>{resolve();if(!released)keep()}}
      keep()
    })
  })
}

test('写入延迟和配额错误之后：连续三笔按落笔顺序重试，逐笔撤销，不丢后续草稿',{timeout:120000},async t=>{
  const {page:p}=await inkPage(t);await inkTool(p);await hideSettings(p)
  await stallWriter(p)
  try{
    for(const y of [-50,0,50])await draw(p,[[-150,y],[100,y]],{kind:'mouse'})
    await quotaFault(p,'nodes',true)
  }finally{await p.evaluate(()=>window.releaseSyntheticInkStall())}
  await button(p,'重试保存').waitFor()
  assert.equal(strokes(await dbRows(p)).length,0)
  await quotaFault(p,'nodes',false);await button(p,'重试保存').click()
  const rows=strokes(await nstrokes(p,3)).sort((a,b)=>a.z-b.z)
  const ys=rows.map(n=>points(n)[0][1])
  for(let i=0;i<3;i++){assert.ok(Math.abs(ys[i]-[-50,0,50][i])<1);if(i)assert.ok(rows[i].z>rows[i-1].z)}
  await button(p,'撤销').click()
  const undone=strokes(await nstrokes(p,2));assert.ok(!undone.some(n=>n.id===rows[2].id))
  await button(p,'重做').click();assert.ok(strokes(await nstrokes(p,3)).some(n=>n.id===rows[2].id))
})

test('笔画途中 Esc / 失焦 / 捕获丢失均取消；空格临时平移不画线；下一笔正常',{timeout:120000},async t=>{
  const {page:p}=await inkPage(t);await inkTool(p);await hideSettings(p)
  const sample=await screenPoints(p,[[-120,20],[0,44],[110,30]])
  await surface(p).evaluate(el=>{
    el.addEventListener('pointerdown',e=>{window.capturedInkPointer=e.pointerId;window.captureLost=false},{capture:true})
    el.addEventListener('lostpointercapture',e=>{if(e.pointerId===window.capturedInkPointer)window.captureLost=true},{capture:true})
  })
  // Position the real mouse before pressing. Unlike raw CDP mouse packets,
  // this exercises platform capture/loss and uses one mouse device throughout.
  const down=async a=>{await p.mouse.move(a.x,a.y);await p.mouse.down()}
  const move=a=>p.mouse.move(a.x,a.y)
  const up=()=>p.mouse.up()
  try{
    for(const event of ['Escape','blur','lostpointercapture']){
      await down(sample[0]);await move(sample[1])
      if(event==='Escape')await p.keyboard.press('Escape')
      else if(event==='blur')await p.evaluate(()=>window.dispatchEvent(new Event('blur')))
      else assert.equal(await surface(p).evaluate(el=>{
        const id=window.capturedInkPointer
        if(!el.hasPointerCapture(id))return false
        el.releasePointerCapture(id)
        return true
      }),true,'real mouse capture exists before interruption')
      await move(sample[2])
      if(event==='lostpointercapture')assert.equal(await p.evaluate(()=>window.captureLost),true,'Chromium delivered genuine capture loss before pointerup')
      await up();await idleFrame(p)
      assert.equal(strokes(await dbRows(p)).length,0,'cancelled '+event)
    }
    await surface(p).focus();const before=await pose(p);await p.keyboard.down('Space')
    try{await down(sample[0]);await move(sample[2]);await up()}
    finally{await p.keyboard.up('Space')}
    // Rendering is frame scheduled; wait for the unchanged motion threshold,
    // without tolerating a missed drag or checking only an intermediate frame.
    await p.waitForFunction(cx=>{
      const s=document.querySelector('.canvas-surface')
      const m=new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.canvas-world')).transform)
      return Math.abs((s.getBoundingClientRect().width/2-m.e)/m.a-cx)>100
    },before.cx,{timeout:5000})
    const moved=await pose(p);assert.ok(Math.abs(moved.cx-before.cx)>100)
    assert.equal(strokes(await dbRows(p)).length,0)
    await draw(p,[[0,65],[20,58],[50,67]],{kind:'mouse'})
    assert.equal(strokes(await nstrokes(p,1)).length,1)
  }finally{await p.mouse.up()}
})
