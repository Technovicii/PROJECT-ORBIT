// Actual production bundle, synthetic pen/keyboard/mouse input and legacy records.
// The UI under test is not given a direct write hook.
import assert from 'node:assert/strict'
import test from 'node:test'
import {profile} from './browserProfile.mjs'
import {fixturePage} from './reminderFixture.mjs'
import {attachService} from './canvasBoardManagementHelpers.mjs'
import {button,surface,start,open,named,idleFrame,shot} from './canvasBrowserHelpers.mjs'
import {node,clickWorld,quotaFault} from './canvasElementHelpers.mjs'
import {get,dbRows,untilRows,key} from './canvasV4UiHelpers.mjs'
import {inkPage,inkTool,hideSettings,draw,nstrokes,stats,history,setting} from './canvasInkUiHelpers.mjs'
const slider=(p,label)=>p.getByRole('slider',{name:label,exact:true})
const stable=({revision,...r})=>r
const val=async(p,id)=>get(await dbRows(p),id)
function world(n,q){const a=(n.rotation??0)*Math.PI/180,dx=(q.x-n.width/2)*(n.flipX?-1:1),dy=(q.y-n.height/2)*(n.flipY?-1:1);return {x:n.x+n.width/2+Math.cos(a)*dx-Math.sin(a)*dy,y:n.y+n.height/2+Math.sin(a)*dx+Math.cos(a)*dy}}
async function props(p,n){
 await button(p,'选择工具').click()
 const q=world(n,n.paths[0][Math.min(1,n.paths[0].length-1)]);await clickWorld(p,q.x,q.y)
 if(!await button(p,'收起属性面板').isVisible())await button(p,'对象属性').click()
 await slider(p,'笔迹粗细').waitFor()
}
async function legacyPage(t,rotation=0){
 const s=await profile(t,1440,false),p=s.page;await p.setViewportSize({width:1440,height:900})
 await fixturePage(p);await attachService(p)
 const ids=await p.evaluate(async rotation=>{
   const b=await ops.createBoard('工艺草图 · 压感笔迹修订')
   const paper={...ops.createNode('shape',b.id,{x:-390,y:-158,width:490,height:260},0),shape:'rectangle',fill:'#ddeee9',stroke:'#68877e',strokeWidth:2,locked:true}
   const n=ops.createNode('stroke',b.id,{x:-290,y:-63,width:220,height:83},1)
   const points=[[15,38,.12],[47,36,.31],[75,39,.49],[106,39,.65],[141,41,.73],[168,37,.77],[197,36,.88]]
   const stroke={...n,rotation,flipX:!!rotation,paths:[points.map(([x,y,p])=>({x,y,p}))],brush:{...n.brush,kind:'pencil',color:'#6f415a',width:8,opacity:.88,smoothing:0,sensitivity:.6,pressure:true,seed:41}}
   await ops.commitScene(b.id,b.revision,{changes:[paper,stroke].map(after=>({before:null,after}))})
   return {board:b.id,stroke:n.id,paper:paper.id}
 },rotation)
 await start(p);await open(p,ids.board);await named(p).waitFor();if(await button(p,'关闭操作提示').isVisible())await button(p,'关闭操作提示').click()
 return {...s,ids}
}
async function openProps(p){if(!await button(p,'收起属性面板').isVisible())await button(p,'对象属性').click()}
const readStat=p=>p.evaluate(()=>({writes:window.inkQa.writes,commits:window.inkQa.commits}))
async function bounds(loc){const r=await loc.boundingBox();assert.ok(r?.width&&r.height);return r}
const rms=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)
async function ready(p){await p.reload();await surface(p).waitFor();await idleFrame(p)}

test('新钢笔：滑动实时预览但不写库、释放一笔事务，颜色/透明度/宽度单步撤销重做并刷新',{timeout:125000},async t=>{
 const {page:p}=await inkPage(t);await inkTool(p);await hideSettings(p)
 await draw(p,[[-245,-75,.13],[-210,-71,.29],[-176,-82,.52],[-143,-88,.68],[-109,-86,.72],[-73,-72,.83],[-44,-59,.92]])
 const original=(await nstrokes(p,1)).nodes[0];assert.ok(original.basePaths);await props(p,original)
 const opacity=slider(p,'笔迹透明度'),ink=node(p,original.id).locator('svg.canvas-ink-stroke g')
 await stats(p)
 const bar=await bounds(opacity),y=bar.y+bar.height/2;await p.mouse.move(bar.x+bar.width*.83,y);await p.mouse.down()
 try{
   for(const f of [.75,.65,.55,.43])await p.mouse.move(bar.x+bar.width*f,y)
   await idleFrame(p);assert.ok(+await ink.getAttribute('opacity')<.65,'actual rendered alpha changed')
   assert.equal((await val(p,original.id)).brush.opacity,original.brush.opacity);assert.equal((await readStat(p)).writes,0)
 }finally{await p.mouse.up()}
 const r=await untilRows(p,r=>get(r,original.id).brush.opacity<.65,'release'),saved=get(r,original.id)
 assert.equal((await readStat(p)).commits,1)
 // Cancelling a held pointer must suppress any later input from that same drag.
 await p.mouse.move(bar.x+bar.width*.72,y);await p.mouse.down()
 try{await p.mouse.move(bar.x+bar.width*.82,y,{steps:4});await idleFrame(p);await p.keyboard.press('Escape');await p.mouse.move(bar.x+bar.width*.26,y,{steps:4})}finally{await p.mouse.up()}
 await idleFrame(p);assert.equal((await val(p,original.id)).brush.opacity,saved.brush.opacity);assert.equal((await readStat(p)).commits,1)
 await history(p,'撤销');await untilRows(p,r=>get(r,original.id).brush.opacity===original.brush.opacity,'undo gesture')
 await history(p,'重做');await untilRows(p,r=>get(r,original.id).brush.opacity===saved.brush.opacity,'redo gesture')
 await openProps(p);const width=slider(p,'笔迹粗细');await width.focus();await width.press('ArrowRight');await untilRows(p,r=>get(r,original.id).brush.width>original.brush.width,'width on keyup')
 await p.getByLabel('自定义笔迹颜色',{exact:true}).click()
 const hex=p.getByRole('textbox',{name:'笔迹颜色 HEX',exact:true});await hex.fill('#b44a72');await hex.press('Enter')
 await untilRows(p,r=>get(r,original.id).brush.color==='#b44a72','color')
 const final=await val(p,original.id);assert.deepEqual(final.paths.map(a=>a.map(q=>q.p)),original.paths.map(a=>a.map(q=>q.p)));assert.equal(final.brush.version,1)
 await ready(p);assert.deepEqual(stable(await val(p,original.id)),stable(final))
})

test('旧笔迹旋转并翻转后采用当前点列为基准；局部擦除断口重调平滑不接回，撤销/重做和刷新均保留',{timeout:125000},async t=>{
 const {page:p,ids}=await legacyPage(t,32),old=await val(p,ids.stroke);assert.equal(old.basePaths,undefined)
 await props(p,old);const smooth=slider(p,'笔迹平滑度');await smooth.focus();await smooth.press('End')
 const s=get(await untilRows(p,r=>get(r,ids.stroke).brush.smoothing===1,'smoothing'),ids.stroke);assert.ok(s.basePaths)
 await smooth.press('Home');await untilRows(p,r=>get(r,ids.stroke).brush.smoothing===0,'return original')
 const back=await val(p,ids.stroke)
 for(const [i,path] of old.paths.entries())for(const [j,q] of path.entries()){
  assert.ok(rms(world(old,q),world(back,back.paths[i][j]))<1e-6);assert.equal(back.paths[i][j].p,q.p)
 }
 await button(p,'收起属性面板').click();await inkTool(p,'eraser');await setting(p,'局部擦除');await hideSettings(p)
 const hit=world(back,back.paths[0][3]);await draw(p,[[hit.x-5,hit.y-7],[hit.x+5,hit.y+7]],{kind:'mouse'})
 const c=get(await untilRows(p,r=>get(r,ids.stroke).paths.length===2,'two separate visible pieces'),ids.stroke)
 assert.equal(c.basePaths.length,2);assert.equal(c.rotation,32);assert.equal(c.flipX,true)
 const cutEnds=n=>n.paths.map((a,i)=>world(n,i?a[0]:a.at(-1)));const ends=cutEnds(c)
 await props(p,c);await smooth.focus();await smooth.press('End')
 const m=get(await untilRows(p,r=>get(r,ids.stroke).brush.smoothing===1,'smooth cropped ink'),ids.stroke)
 assert.equal(m.paths.length,2);cutEnds(m).forEach((q,i)=>assert.ok(rms(q,ends[i])<1e-5))
 await history(p,'撤销');await untilRows(p,r=>get(r,ids.stroke).brush.smoothing===0,'undo survivor smoothing')
 await history(p,'撤销');await untilRows(p,r=>get(r,ids.stroke).paths.length===1,'undo entire cut')
 await history(p,'重做');await history(p,'重做');await untilRows(p,r=>get(r,ids.stroke).paths.length===2&&get(r,ids.stroke).brush.smoothing===1,'redo twice')
 await props(p,await val(p,ids.stroke));await shot(p,'50-06-ink-edit')
 await ready(p);assert.deepEqual(stable(await val(p,ids.stroke)),stable(m));assert.deepEqual(stable(await val(p,ids.paper)).locked,true)
})

test('真实角柄：默认等比、自由缩放、可选同步缩放笔宽；预览不写库并可整步回退', {timeout:110000},async t=>{
 const {page:p,ids}=await legacyPage(t),n=await val(p,ids.stroke);await props(p,n)
 const br=p.locator('[data-canvas-resize="br"][data-canvas-node-id="'+ids.stroke+'"]')
 const dragHandle=async(dx,dy)=>{
   const r=await bounds(br),x=r.x+r.width/2,y=r.y+r.height/2,prior=(await readStat(p)).commits
   await p.mouse.move(x,y);await p.mouse.down()
   try{await p.mouse.move(x+dx,y+dy,{steps:10});await idleFrame(p);assert.equal((await readStat(p)).commits,prior)}finally{await p.mouse.up()}
   await p.waitForFunction(k=>window.inkQa.commits===k,prior+1)
   return val(p,ids.stroke)
 }
 await stats(p)
 const a=await dragHandle(64,12)
 assert.equal(a.brush.width,n.brush.width);assert.ok(Math.abs(a.width/a.height-n.width/n.height)<.05,'uniform')
 await openProps(p);await p.getByRole('radio',{name:'自由缩放',exact:true}).check()
 const b=await dragHandle(45,-5);assert.ok(Math.abs(a.width/a.height-b.width/b.height)>.15,'non-uniform');assert.equal(b.brush.width,n.brush.width)
 await openProps(p);await p.getByRole('checkbox',{name:'同步缩放笔宽',exact:true}).check()
 const c=await dragHandle(44,19);assert.ok(c.brush.width>b.brush.width)
 assert.deepEqual(c.paths.map(a=>a.map(q=>q.p)),n.paths.map(a=>a.map(q=>q.p)))
 await history(p,'撤销');await untilRows(p,r=>get(r,ids.stroke).width===b.width,'undo final resize');assert.deepEqual(stable(await val(p,ids.stroke)),stable(b))
})

test('旧笔迹二次编辑写入失败可以重试；在另一页删除后，在途属性预览不得复活旧对象',{timeout:130000},async t=>{
 const {page:p,tab,ids}=await legacyPage(t),n=await val(p,ids.stroke);await props(p,n)
 const oldRev=(await dbRows(p)).boards[0].contentRevision,opacity=slider(p,'笔迹透明度')
 await quotaFault(p,'nodes',true);await opacity.focus();await opacity.press('ArrowLeft');await button(p,'重试保存').waitFor()
 assert.equal((await dbRows(p)).boards[0].contentRevision,oldRev);assert.deepEqual(await val(p,ids.stroke),n)
 await quotaFault(p,'nodes',false);await button(p,'重试保存').click();await untilRows(p,r=>get(r,ids.stroke).brush.opacity<n.brush.opacity,'retry adjusts exactly this object')
 const other=await tab({enterApp:false});await start(other);await open(other,ids.board);await named(other).waitFor()
 if(await button(other,'关闭操作提示').isVisible())await button(other,'关闭操作提示').click()
 await openProps(p);const bar=await bounds(opacity),q=world(n,n.paths[0][1]);await p.mouse.move(bar.x+bar.width*.6,bar.y+bar.height/2);await p.mouse.down()
 try{
   await p.mouse.move(bar.x+bar.width*.49,bar.y+bar.height/2,{steps:6});await idleFrame(p)
   await clickWorld(other,q.x,q.y);await key(other,'Delete');await untilRows(other,r=>!get(r,ids.stroke),'competing deletion')
 }finally{await p.mouse.up()}
 await idleFrame(p);assert.equal(await val(p,ids.stroke),undefined);await ready(p);assert.equal(await val(p,ids.stroke),undefined)
})
