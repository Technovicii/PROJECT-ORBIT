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
