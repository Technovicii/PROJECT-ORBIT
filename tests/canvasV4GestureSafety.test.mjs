// Edge auto-pan changes only the camera while a marquee is alive. Cancelling
// restores both the gesture's original pose and its original selected objects.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { profile } from './browserProfile.mjs'
import { button, idleFrame, pose, rect, samePose } from './canvasBrowserHelpers.mjs'
import { point, clickWorld } from './canvasElementHelpers.mjs'
import { boardFixture, dbRows, untilRows, toggle, key } from './canvasV4UiHelpers.mjs'

test('框选靠边自动平移后 Esc 完整回退；图片成员双击进入组后可退出，不改内容或历史',{timeout:90000},async t=>{
  const {page:p}=await profile(t,1440,false)
  await p.setViewportSize({width:1440,height:900})
  await p.emulateMedia({reducedMotion:'reduce',colorScheme:'light'})
  const ids=await boardFixture(p,'truck'),root=p.locator('.canvas-editor')
  await clickWorld(p,-307,-76)
  assert.equal(await root.getAttribute('data-canvas-selection-count'),'1')
  const original=await pose(p), before=(await dbRows(p)).boards[0].revision, r=await rect(p)
  const start=await point(p,320,175)
  await p.mouse.move(start.x,start.y);await p.mouse.down()
  try{
    await p.mouse.move(r.x+r.width-3,r.y+r.height*.65,{steps:4})
    await p.locator('[data-canvas-marquee]').waitFor()
    await p.waitForFunction(()=>{const m=new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.canvas-world')).transform)
      const r=document.querySelector('.canvas-surface').getBoundingClientRect()
      return Math.abs((r.width/2-m.e)/m.a)>12})
    await p.keyboard.press('Escape')
  }finally{await p.mouse.up()}
  await idleFrame(p);samePose(await pose(p),original)
  assert.equal(await root.getAttribute('data-canvas-selection-count'),'1')
  assert.equal((await dbRows(p)).boards[0].revision,before)
  await toggle(p,-46,-35);await key(p,'Control+g')
  const grouped=await untilRows(p,r=>r.groups.length===1,'image group')
  const gid=grouped.groups[0].id
  await clickWorld(p,-307,-76,2)
  await p.waitForFunction(id=>document.querySelector('.canvas-editor').dataset.groupScope===id,gid)
  await clickWorld(p,-307,-76)
  assert.equal(await p.locator('[data-selection-id]').getAttribute('data-selection-id'),ids.pic0)
  await key(p,'Escape');assert.equal(await root.getAttribute('data-group-scope'),null)
  assert.equal((await dbRows(p)).boards[0].revision,grouped.boards[0].revision)
  await button(p,'撤销').click();await untilRows(p,r=>r.groups.length===0,'one undo removes group')
})

test('缩放下单击选组、真实拖动保留；拖动构成的双击不进组，下一对干净点击可立即进入形状组',async t=>{
  const {page:p}=await profile(t,1440,false)
  await p.setViewportSize({width:1440,height:900})
  const ids=await boardFixture(p,'swatches'),root=p.locator('.canvas-editor')
  await clickWorld(p,-120,-40);await toggle(p,100,-30);await key(p,'Control+g')
  const group=(await untilRows(p,r=>r.groups.length===1,'shape group')).groups[0].id
  await key(p,'+');assert.equal((await pose(p)).scale,1.25)
  // A normal drag still moves both members as one group. Alt bypasses snapping.
  const at=await point(p,-120,-40), to=await point(p,-100,-40)
  await p.keyboard.down('Alt')
  try{
    await p.mouse.move(at.x,at.y);await p.mouse.down();await p.mouse.move(to.x,to.y,{steps:4});await p.mouse.up()
  }finally{await p.keyboard.up('Alt')}
  const moved=await untilRows(p,r=>r.nodes.find(n=>n.id===ids.magenta)?.x===-150,'drag shape group')
  assert.equal(moved.nodes.find(n=>n.id===ids.blue).x,85)
  const rev=moved.boards[0].revision
  await clickWorld(p,-100,-40)
  assert.equal(await root.getAttribute('data-canvas-selection-count'),'1')
  assert.equal(await root.getAttribute('data-group-scope'),null)
  assert.equal(await root.getAttribute('data-canvas-multiple'),'true','both members selected as a group')
  // Use browser-generated click/dblclick events. Crossing the drag threshold
  // and returning to the start should consume either half of a click pair.
  const q=await point(p,-100,-40)
  await p.evaluate(()=>{
    window.qaDragDoubles=0
    document.querySelector('.canvas-surface').addEventListener('dblclick',e=>{if(e.isTrusted)window.qaDragDoubles++},{capture:true})
  })
  await p.keyboard.down('Alt')
  try{
    for(const which of [1,2]){
      for(const clickCount of [1,2]){
        await p.mouse.down({clickCount})
        if(clickCount===which){
          await p.mouse.move(q.x+12,q.y);await idleFrame(p);await p.mouse.move(q.x,q.y)
        }
        await p.mouse.up({clickCount})
      }
      await idleFrame(p)
      assert.equal(await p.evaluate(()=>window.qaDragDoubles),which,'browser delivered a real double click')
      assert.equal(await root.getAttribute('data-group-scope'),null,'drag in click '+which)
    }
  }finally{await p.keyboard.up('Alt')}
  await clickWorld(p,-100,-40,2)
  await p.waitForFunction(id=>document.querySelector('.canvas-editor').dataset.groupScope===id,group)
  await clickWorld(p,-100,-40)
  assert.equal(await p.locator('[data-selection-id]').getAttribute('data-selection-id'),ids.magenta)
  await key(p,'Escape');assert.equal(await root.getAttribute('data-group-scope'),null)
  assert.equal((await dbRows(p)).boards[0].revision,rev)
})
