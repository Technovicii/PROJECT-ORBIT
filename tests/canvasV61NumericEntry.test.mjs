// Production-only UI: numeric entry supplies exact coordinates without
// depending on device resolution or an available snapping candidate.
import assert from 'node:assert/strict'
import test from 'node:test'
import {button,surface} from './canvasBrowserHelpers.mjs'
import {inkPage,stats} from './canvasInkUiHelpers.mjs'
import {untilRows,dbRows} from './canvasV4UiHelpers.mjs'
test('数值作图可以精确指定圆心和半径；Enter 确认一次，可撤销；取消不写库',{timeout:105000},async t=>{
 const {page}=await inkPage(t)
 await stats(page)
 const activate=async()=>{
   await button(page,'几何绘制').click()
   await button(page.getByRole('group',{name:'几何子工具'}),'正圆').click()
   await button(page,'精确输入').click()
 }
 await activate()
 await page.getByLabel('世界 X',{exact:true}).fill('-123.25')
 await page.getByLabel('世界 Y',{exact:true}).fill('27.625')
 await button(page,'应用数值点').click()
 await page.getByLabel('半径',{exact:true}).fill('63.75')
 await page.getByLabel('方向角 (°)',{exact:true}).fill('90')
 await page.getByLabel('方向角 (°)',{exact:true}).press('Enter')
 const row=(await untilRows(page,r=>r.nodes.length===1,'numeric circle')).nodes[0]
 assert.equal(row.geometryKind,'circle');assert.ok(Math.abs(row.width-127.5)<1e-7)
 assert.ok(Math.abs(row.x+row.width/2+123.25)<1e-7);assert.ok(Math.abs(row.y+row.height/2-27.625)<1e-7)
 assert.equal(await page.evaluate(()=>window.inkQa.commits),1)
 await button(page,'撤销').click();await untilRows(page,r=>r.nodes.length===0,'circle removed')
 await activate()
 await page.getByLabel('世界 X',{exact:true}).fill('10')
 await button(page,'应用数值点').click()
 await surface(page).press('Escape')
 assert.equal((await dbRows(page)).nodes.length,0)
})

import {fixturePage} from './reminderFixture.mjs'
import {profile} from './browserProfile.mjs'
import {attachService} from './canvasBoardManagementHelpers.mjs'
import {start,open,named,idleFrame} from './canvasBrowserHelpers.mjs'
import {clickWorld} from './canvasElementHelpers.mjs'
import {localToWorld} from '../src/canvas/nodeTransform.ts'
test('组合选区可精确旋转，其绑定线端随成员移动，跨刷新归零保留成员原有角度',{timeout:110000},async t=>{
 const {page:p}=await profile(t,1440,false);await fixturePage(p);await attachService(p)
 const ids=await p.evaluate(async()=>{
   const b=await ops.createBoard('工程标注旋转'),group=ops.createGroup(b.id,'轴线注记')
   const shape=(x,y,extra)=>({...ops.createNode('shape',b.id,{x,y,width:84,height:54}),fill:'#d6e7ff',groupId:group.id,...extra})
   const a=shape(-190,-25,{rotation:30}),c=shape(70,24,{rotation:-12})
   const e={...ops.createEdge(b.id,{kind:'node',nodeId:a.id,anchor:'right'},{kind:'node',nodeId:c.id,anchor:'left'}),path:'straight',label:'标注',groupId:group.id}
   await ops.commitScene(b.id,b.revision,{changes:[a,c].map(after=>({before:null,after})),edgeChanges:[{before:null,after:e}],groupChanges:[{before:null,after:group}]})
   return {board:b.id,group:group.id,a:a.id,c:c.id,edge:e.id}
 })
 await start(p);await open(p,ids.board);await named(p).waitFor()
 if(await button(p,'关闭操作提示').isVisible())await button(p,'关闭操作提示').click()
 const base=await dbRows(p),n=(rows,id)=>rows.nodes.find(v=>v.id===id),center=v=>({x:v.x+v.width/2,y:v.y+v.height/2})
 const choose=async q=>{await clickWorld(p,q.x,q.y);await button(p,'选区变换').click()}
 await choose(center(n(base,ids.a)));const input=p.getByRole('spinbutton',{name:'旋转角度',exact:true});await input.fill('52');await input.press('Enter')
 const r=await untilRows(p,r=>r.groups.some(v=>v.id===ids.group&&v.rotation===52),'group angle')
 assert.equal(n(r,ids.a).rotation,82);assert.equal(n(r,ids.c).rotation,40)
 const d=await p.locator('[data-edge-id="'+ids.edge+'"]').getAttribute('d'),points=d.match(/[-+]?\d*\.?\d+(?:e[-+]?\d+)?/gi).map(Number)
 const a=n(r,ids.a),c=n(r,ids.c)
 const ep1=localToWorld(a,{x:a.width,y:a.height/2}),ep2=localToWorld(c,{x:0,y:c.height/2})
 assert.ok(Math.hypot(points[0]-ep1.x,points[1]-ep1.y)<.1,'rendered first attachment follows rotated source')
 assert.ok(Math.hypot(points.at(-2)-ep2.x,points.at(-1)-ep2.y)<.1,'rendered last attachment follows rotated target')
 await p.reload();await surface(p).waitFor();await named(p).waitFor();await choose(center(a));await idleFrame(p)
 assert.equal(Number(await p.getByRole('spinbutton',{name:'旋转角度',exact:true}).inputValue()),52)
 await button(p,'变换归零').click()
 const reset=await untilRows(p,r=>r.groups.every(g=>!g.rotation),'group reset')
 for(const id of [ids.a,ids.c]){
   const actual=n(reset,id),before=n(base,id)
   assert.ok(Math.abs(actual.x-before.x)<1e-8&&Math.abs(actual.y-before.y)<1e-8&&Math.abs(actual.rotation-before.rotation)<1e-8)
 }
 assert.deepEqual(reset.edges.map(v=>[v.from,v.to]),base.edges.map(v=>[v.from,v.to]))
})
