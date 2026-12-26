// Narrow-screen keyboard alternative to handle dragging. Nothing writes
// during a cancelled pointer gesture, even when it continues moving after Esc.
import assert from 'node:assert/strict'
import test from 'node:test'
import {profile} from './browserProfile.mjs'
import {fixturePage} from './reminderFixture.mjs'
import {attachService} from './canvasBoardManagementHelpers.mjs'
import {button,open,named,idleFrame,start,shot} from './canvasBrowserHelpers.mjs'
import {node} from './canvasElementHelpers.mjs'
import {dbRows,get,untilRows} from './canvasV4UiHelpers.mjs'
test('320px 笔迹属性用数值自由缩放，持按中 Esc 后继续移动不提交，撤销还原',{timeout:110000},async t=>{
 const {page:p}=await profile(t,320,false);await p.setViewportSize({width:320,height:720});await fixturePage(p);await attachService(p)
 const ids=await p.evaluate(async()=>{
  const b=await ops.createBoard('压力测试样张 · 笔迹编辑')
  const s=ops.createNode('stroke',b.id,{x:-58,y:-40,width:116,height:80},2)
  const stroke={...s,rotation:17,flipX:true,paths:[[{x:12,y:13,p:.21},{x:32,y:25,p:.58},{x:48,y:32,p:.7}],[{x:72,y:48,p:.56},{x:94,y:61,p:.24}]],brush:{...s.brush,width:5,color:'#b16080',opacity:.85}}
  await ops.commitScene(b.id,b.revision,{changes:[{before:null,after:stroke}]});return {board:b.id,stroke:s.id}
 })
 await start(p);await open(p,ids.board);await named(p).waitFor();if(await button(p,'关闭操作提示').isVisible())await button(p,'关闭操作提示').click()
 await node(p,ids.stroke).focus();await button(p,'对象属性').click()
 const before=get(await dbRows(p),ids.stroke),opacity=p.getByRole('slider',{name:'笔迹透明度',exact:true}),paint=node(p,ids.stroke).locator('.canvas-ink-stroke g')
 await opacity.scrollIntoViewIfNeeded();const r=await opacity.boundingBox(),y=r.y+r.height/2
 await p.mouse.move(r.x+r.width*.85,y);await p.mouse.down()
 try{
   await p.mouse.move(r.x+r.width*.36,y,{steps:5});await idleFrame(p)
   assert.ok(Number(await paint.getAttribute('opacity'))<.6)
   assert.equal(get(await dbRows(p),ids.stroke).revision,before.revision)
   await p.keyboard.press('Escape');await p.mouse.move(r.x+r.width*.69,y,{steps:4})
 }finally{await p.mouse.up()}
 await idleFrame(p);assert.deepEqual(get(await dbRows(p),ids.stroke),before)
 await p.getByRole('radio',{name:'自由缩放'}).check()
 const spin=p.getByRole('spinbutton',{name:'笔迹宽度',exact:true});await spin.fill('163.75');await spin.press('Enter')
 const after=get(await untilRows(p,rows=>get(rows,ids.stroke).width>before.width+1,'numeric width saved'),ids.stroke)
 assert.equal(after.rotation,17);assert.equal(after.flipX,true);assert.equal(after.brush.width,5)
 assert.deepEqual(after.paths.map(a=>a.map(p=>p.p)),before.paths.map(a=>a.map(p=>p.p)))
 const link=await p.getByRole('img',{name:'当前笔迹实时预览'}).locator('use').getAttribute('href')
 assert.equal(link,'#'+await paint.getAttribute('id'),'narrow preview reuses actual original artwork')
 await shot(p,'50-07b-ink-properties-320')
 await button(p,'收起属性面板').click();await button(p,'撤销').click()
 const restored=get(await untilRows(p,rows=>get(rows,ids.stroke).width===before.width,'numeric resize undone'),ids.stroke)
 assert.deepEqual(restored.paths,before.paths)
})
