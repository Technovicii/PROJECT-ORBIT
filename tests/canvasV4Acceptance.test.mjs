// Production interaction tests. No app state is forced after the synthetic scene is seeded.
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {profile} from './browserProfile.mjs'
import {button,surface,shot,idleFrame,named,pose,back,open,card,start} from './canvasBrowserHelpers.mjs'
import {point,clickWorld,node} from './canvasElementHelpers.mjs'
import {edgePath} from './canvasGraphHelpers.mjs'
import {boardFixture,dbRows,untilRows,get,boxXY,marquee,toggle,move,key} from './canvasV4UiHelpers.mjs'

async function count(p,n){await p.waitForFunction(n=>document.querySelector('[data-canvas-selection-count]')?.getAttribute('data-canvas-selection-count')===String(n),n)}
async function layout(p,name){await button(p,'对齐与分布').click();await button(p,name).click();await named(p).waitFor()}
const layer=(p,id)=>p.locator('[data-layer-id="'+id+'"]').first()
async function layers(p){if(!await button(p,'收起图层面板').isVisible())await button(p,'图层').click();await button(p,'收起图层面板').waitFor()}
async function closeLayers(p){await button(p,'收起图层面板').click();await button(p,'收起图层面板').waitFor({state:'hidden'})}
const screenshot=(p,key)=>shot(p,'44-'+key)
async function setup(t,scene,width=1440){
  const browser=await profile(t,width,false),p=browser.page
  await p.setViewportSize({width,height:width===320?720:900})
  await p.emulateMedia({reducedMotion:'reduce',colorScheme:width===320?'dark':'light'})
  return {...browser,ids:await boardFixture(p,scene)}
}
test('卡车方案：不同宽图片框选、顶端对齐与净间距、标题编组、整组移动、撤销和刷新',{timeout:120000},async t=>{
  const {page:p,ids}=await setup(t,'truck')
  const a=[ids.pic0,ids.pic1,ids.pic2],initial=await dbRows(p)
  await marquee(p,-358,-118,316,19,async()=>{
    await p.locator('[data-canvas-marquee]').waitFor();await screenshot(p,'01-marquee')
  })
  await count(p,3)
  assert.deepEqual((await dbRows(p)).boards[0].revision,initial.boards[0].revision,'marquee never saves scene')
  await layout(p,'顶端对齐')
  const aligned=await untilRows(p,r=>a.every(id=>get(r,id).y===-100),'images top-aligned')
  await layout(p,'水平等距')
  const result=await untilRows(p,r=>get(r,ids.pic1).x!==get(aligned,ids.pic1).x,'center image redistributed')
  const [one,two,three]=a.map(id=>get(result,id))
  assert.deepEqual([one.x,three.x],[get(initial,ids.pic0).x,get(initial,ids.pic2).x])
  assert.ok(Math.abs((two.x-one.x-one.width)-(three.x-two.x-two.width))<.01,'net gaps, not centre intervals')
  await toggle(p,-220,-185);await count(p,4);await key(p,'Control+g')
  const grouped=await untilRows(p,r=>r.groups.length===1,'one group persisted')
  const membership=[...a,ids.title],gid=grouped.groups[0].id
  assert.ok(membership.every(id=>get(grouped,id).groupId===gid))
  assert.equal(get(grouped,ids.background).groupId,undefined)
  await key(p,'Escape');await clickWorld(p,350,192);await count(p,0)
  await p.keyboard.down('Alt');try{await move(p,one.x+35,one.y+30,38,29)}finally{await p.keyboard.up('Alt')}
  const moved=await untilRows(p,r=>get(r,ids.pic0).x!==one.x,'group translated')
  const dx=get(moved,ids.pic0).x-one.x, dy=get(moved,ids.pic0).y-one.y
  assert.ok(dx>30&&dy>20)
  for(const id of membership){
    assert.equal(get(moved,id).x-get(grouped,id).x,dx);assert.equal(get(moved,id).y-get(grouped,id).y,dy)
  }
  assert.deepEqual(boxXY(get(moved,ids.background)),boxXY(get(initial,ids.background)))
  await button(p,'撤销').click();await untilRows(p,r=>get(r,ids.pic0).x===one.x,'one undo restored group')
  for(const id of membership)assert.deepEqual(boxXY(get(await dbRows(p),id)),boxXY(get(grouped,id)))
  await p.reload();await surface(p).waitFor();assert.equal((await dbRows(p)).groups[0].id,gid)
  await layers(p);await layer(p,gid).waitFor();await screenshot(p,'02-desktop-layers')
  await button(layer(p,ids.background),'锁定图层').click();await closeLayers(p)
  await key(p,'Control+a');await count(p,1) // whole group is one unit; locked background excluded
  await button(p,'复制选区').click()
  const duplicated=await untilRows(p,r=>r.nodes.length===9&&r.groups.length===2,'two complete truck proposals')
  const copiedGroup=duplicated.groups.find(g=>g.id!==gid).id
  const copy=duplicated.nodes.find(n=>n.kind==='image'&&n.groupId===copiedGroup&&n.alt===one.alt)
  assert.ok(copy&&copy.id!==one.id)
  await key(p,'Enter');await p.locator('[data-group-scope="'+copiedGroup+'"]').waitFor()
  await clickWorld(p,copy.x+37,copy.y+27);await key(p,'ArrowRight')
  const revised=await untilRows(p,r=>get(r,copy.id).x===copy.x+1,'changed only the copied image')
  for(const n of duplicated.nodes.filter(n=>n.id!==copy.id))assert.deepEqual(boxXY(get(revised,n.id)),boxXY(n))
  await button(p,'撤销').click();await untilRows(p,r=>get(r,copy.id).x===copy.x,'undo edited copy')
  await key(p,'Escape');await clickWorld(p,362,215)
  await p.reload();await surface(p).waitFor()
  const final=await dbRows(p);assert.equal(final.groups.length,2)
  for(const id of [gid,copiedGroup])assert.equal(final.nodes.filter(n=>n.groupId===id&&n.kind==='image').length,3)
})
test('真实路径命中：框选不命中离屏斜线的空白外接矩形或透明椭圆中心，Escape 恢复原选区',{timeout:65000},async t=>{
  const {page:p}=await setup(t,'paths')
  await marquee(p,-225,27,-166,52);await count(p,0)
  await marquee(p,153,-177,169,-165);await count(p,0)
  await marquee(p,-153,-90,-126,-62);await count(p,1)
  const initial=await dbRows(p),oldPose=await pose(p)
  await marquee(p,-232,35,-195,54,async()=>{await p.keyboard.press('Escape')})
  await count(p,1);const newPose=await pose(p);assert.deepEqual(newPose,oldPose)
  assert.equal((await dbRows(p)).boards[0].revision,initial.boards[0].revision)
  for(const [label,scale] of [['缩小',.1],['放大',4]]){
    await button(p,label).evaluate(async el=>{for(let j=0;j<48&&!el.disabled;j++){el.click();await new Promise(requestAnimationFrame)}})
    const v=await pose(p);assert.ok(Math.abs(v.scale-scale)<.0001)
    await marquee(p,-80/scale,50/scale,-60/scale,72/scale);await count(p,0)
    await marquee(p,-160/scale,-120/scale,-80/scale,-30/scale);await count(p,1)
  }
})
test('两端都被选中的内部边仅复制一次，跨选区边不复制，隐藏/锁定的组不能误改',{timeout:100000},async t=>{
  const {page:p,ids}=await setup(t,'layers')
  await clickWorld(p,-242,-55);await toggle(p,-25,-30);await count(p,2)
  await button(p,'编组').click()
  const before=await untilRows(p,r=>r.groups.length===1,'notes grouped'),gid=before.groups[0].id
  await clickWorld(p,350,170);await clickWorld(p,-245,-48)
  await button(p,'复制选区').click()
  const after=await untilRows(p,r=>r.groups.length===2&&r.nodes.length===5,'independent group duplicated')
  assert.equal(after.edges.length,3,'one internal edge only; no external edge copied')
  const clones=after.nodes.filter(n=>![ids.a,ids.b,ids.c].includes(n.id)),cloneIds=clones.map(n=>n.id)
  assert.equal(clones.length,2);assert.equal(clones[0].groupId,clones[1].groupId);assert.notEqual(clones[0].groupId,gid)
  const newEdge=after.edges.find(e=>e.id!==ids.internal&&e.id!==ids.external)
  assert.ok(cloneIds.includes(newEdge.from.nodeId)&&cloneIds.includes(newEdge.to.nodeId))
  for(const id of [ids.internal,ids.external]){
    const e=after.edges.find(e=>e.id===id),old=before.edges.find(e=>e.id===id)
    assert.deepEqual(e.from,old.from);assert.deepEqual(e.to,old.to)
  }
  await button(p,'撤销').click();await untilRows(p,r=>r.groups.length===1&&r.nodes.length===3&&r.edges.length===2,'one undo removes whole copy')
  await layers(p);await button(layer(p,gid),'隐藏图层').click()
  await node(p,ids.a).waitFor({state:'hidden'});await node(p,ids.b).waitFor({state:'hidden'})
  await edgePath(p,ids.internal).waitFor({state:'hidden'});await edgePath(p,ids.external).waitFor({state:'hidden'})
  await node(p,ids.c).waitFor()
  await button(layer(p,gid),'显示图层').click();await node(p,ids.a).waitFor();await edgePath(p,ids.external).waitFor()
  await button(layer(p,gid),'锁定图层').click();await untilRows(p,r=>r.groups[0].locked===true,'locked persisted')
  await closeLayers(p);const locked=await dbRows(p)
  await clickWorld(p,350,-200);await move(p,-242,-55,61,33)
  await key(p,'ArrowRight') // a failed drag cannot leave the locked group keyboard-editable
  assert.equal((await dbRows(p)).boards[0].revision,locked.boards[0].revision,'locked drag cannot write')
  await layers(p);await button(layer(p,gid),'解锁图层').click()
  await untilRows(p,r=>r.groups[0].locked!==true,'unlock succeeded')
})
test('过期画布选择不能覆盖另一标签页已锁定的组',{timeout:80000},async t=>{
  const {page:p,tab,ids}=await setup(t,'layers')
  await clickWorld(p,-242,-55);await toggle(p,-25,-30);await key(p,'Control+g')
  const before=await untilRows(p,r=>r.groups.length===1,'local group'),gid=before.groups[0].id
  const q=await tab({enterApp:false});await start(q);await open(q,ids.board);await layers(q)
  await button(layer(q,gid),'锁定图层').click()
  const latest=await untilRows(q,r=>r.groups[0].locked===true,'remote group lock')
  await p.bringToFront();await move(p,-242,-55,78,36)
  const now=await dbRows(p)
  assert.equal(now.groups[0].locked,true);assert.equal(now.boards[0].revision,latest.boards[0].revision)
  for(const id of [ids.a,ids.b])assert.deepEqual(boxXY(get(now,id)),boxXY(get(latest,id)))
})
test('320px 深色触屏：默认单指平移，显式多选连续点选，抽屉和键盘替代可访问',{timeout:75000},async t=>{
  const {page:p,context,ids}=await setup(t,'touch',320)
  const cdp=await context.newCDPSession(p);await cdp.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:5})
  await p.waitForFunction(()=>matchMedia('(pointer:coarse)').matches)
  const touch=async(type,points)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:points})
  const tap=async(x,y)=>{const q=await point(p,x,y);await touch('touchStart',[q]);await touch('touchEnd',[]);await idleFrame(p)}
  const prior=await pose(p),q=await point(p,-26,115)
  await touch('touchStart',[q]);await touch('touchMove',[{x:q.x+21,y:q.y-18}]);await touch('touchEnd',[]);await idleFrame(p)
  const next=await pose(p);assert.ok(Math.abs(next.cx-prior.cx)>8||Math.abs(next.cy-prior.cy)>8)
  await button(p,'多选模式').click();await tap(-65,-45);await tap(55,50);await count(p,2)
  await screenshot(p,'03-touch-multiselect')
  await layers(p);await layer(p,ids.a).waitFor();await screenshot(p,'04-narrow-layers')
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
  await button(layer(p,ids.a),'图层操作').click();await button(p,'重命名图层').waitFor()
  await cdp.detach()
})
test('锁定参考项仍可吸附：边缘参考线实时显示，Alt 绕过不改变参考项',{timeout:75000},async t=>{
  const {page:p,ids}=await setup(t,'layers')
  await layers(p);await button(layer(p,ids.b),'锁定图层').click()
  const locked=await untilRows(p,r=>!!get(r,ids.b).locked,'reference locked');await closeLayers(p)
  const b=get(locked,ids.b),a=get(locked,ids.a)
  const origin=await point(p,a.x+32,a.y+12),dest=await point(p,b.x+32-2,a.y+12)
  await p.mouse.move(origin.x,origin.y);await p.mouse.down()
  try{
    await p.mouse.move(dest.x,dest.y,{steps:9});await idleFrame(p)
    await p.locator('[data-canvas-snap-axis]').first().waitFor();await screenshot(p,'05-alignment-guide')
  }finally{await p.mouse.up()}
  // Nearby eligible guides may include edge endpoints. Compare with an Alt
  // drag from the exact same starting pose, instead of assuming tie order.
  const snapped=await untilRows(p,r=>get(r,ids.a).x!==a.x,'snapped drag'),snapX=get(snapped,ids.a).x
  assert.deepEqual(boxXY(get(snapped,ids.b)),boxXY(b))
  await button(p,'撤销').click();await untilRows(p,r=>get(r,ids.a).x===a.x,'undo snap')
  await p.keyboard.down('Alt')
  try{await p.mouse.move(origin.x,origin.y);await p.mouse.down();await p.mouse.move(dest.x,dest.y,{steps:7});await idleFrame(p)
    assert.equal(await p.locator('[data-canvas-snap-axis]').count(),0);await p.mouse.up()
  }finally{await p.keyboard.up('Alt')}
  const free=await untilRows(p,r=>get(r,ids.a).x!==a.x,'unsnapped drag')
  assert.ok(Math.abs(get(free,ids.a).x-(b.x-2))<.1)
  assert.notEqual(snapX,get(free,ids.a).x,'bypass changes actual placement, not just guide visibility')
})
async function catalogAction(p,id,name){
  await button(card(p,id),'更多操作').click();await p.getByRole('menuitem',{name,exact:true}).click()
}
async function thumbPixels(p,id){
  await card(p,id).locator('[data-thumbnail-state=ready]').waitFor()
  return card(p,id).locator('img').first().evaluate(async el=>{
    await el.decode();const c=document.createElement('canvas');c.width=el.naturalWidth;c.height=el.naturalHeight
    const ctx=c.getContext('2d');ctx.drawImage(el,0,0)
    const bytes=ctx.getImageData(0,0,c.width,c.height).data
    // magenta marker and exact-ish blue marker; tolerate image encoding.
    let magenta=0,blue=0
    for(let i=0;i<bytes.length;i+=4){
      const [r,g,b,a]=[bytes[i],bytes[i+1],bytes[i+2],bytes[i+3]]
      if(a>150&&r>155&&g<115&&b>140)magenta++
      if(a>150&&b>r+65&&b>g+40)blue++
    }
    return {magenta,blue}
  })
}
test('整板副本/回收恢复保存组与图层；隐藏素材真正排除于目录预览（解码像素核对）',{timeout:85000},async t=>{
  const {page:p,ids}=await setup(t,'swatches')
  await back(p);const before=await thumbPixels(p,ids.board)
  assert.ok(before.magenta>100&&before.blue>100,JSON.stringify(before))
  await open(p,ids.board)
  await clickWorld(p,-108,-25);await toggle(p,130,-25);await key(p,'Control+g')
  const grouped=await untilRows(p,r=>r.groups.length===1,'swatches grouped'),gid=grouped.groups[0].id
  await layers(p);await button(layer(p,ids.magenta),'隐藏图层').click()
  await untilRows(p,r=>!!get(r,ids.magenta).hidden,'individual swatch hidden')
  await closeLayers(p);await back(p)
  const hidden=await thumbPixels(p,ids.board)
  assert.equal(hidden.magenta,0,'hidden fill must not remain in actual raster preview');assert.ok(hidden.blue>100)
  await catalogAction(p,ids.board,'创建副本');const snapshot=await untilRows(p,r=>r.groups.length===2&&r.nodes.length===4,'board copy with memberships')
  const second=snapshot.boards.find(b=>b.id!==ids.board)
  const secondGroup=snapshot.groups.find(g=>g.boardId===second.id)
  assert.notEqual(secondGroup.id,gid);assert.ok(snapshot.nodes.filter(n=>n.boardId===second.id).every(n=>n.groupId===secondGroup.id))
  assert.equal(snapshot.nodes.filter(n=>n.boardId===second.id&&n.hidden).length,1)
  assert.deepEqual(await thumbPixels(p,second.id),hidden,'identical visible artwork in copied thumbnail')
  await catalogAction(p,ids.board,'移入回收站');await p.getByRole('button',{name:/^回收站\s*1/}).click()
  await button(card(p,ids.board),'恢复').click();await button(p,'查看画布').click();await surface(p).waitFor()
  await layers(p);await layer(p,gid).waitFor();assert.equal(await layer(p,ids.magenta).getAttribute('data-layer-hidden'),'true')
})
test('跨层夹排：不连续组的列表顺序与渲染一致；置顶/撤销、进入组内删除成员与解组撤销',{timeout:85000},async t=>{
  const {page:p,ids}=await setup(t,'layers')
  await clickWorld(p,-245,-60);await toggle(p,268,166);await key(p,'Control+g')
  const original=await untilRows(p,r=>r.groups.length===1,'noncontiguous A/C grouped'),gid=original.groups[0].id
  await layers(p)
  const nodeRows=p.locator('[data-layer-partition="nodes"][data-layer-key^="node:"]')
  const panelOrder=()=>nodeRows.evaluateAll(items=>items.map(el=>el.dataset.layerId))
  const renderOrder=()=>p.locator('.canvas-node[data-canvas-node-id]').evaluateAll(items=>
    items.map(el=>[Number(getComputedStyle(el).zIndex),el.dataset.canvasNodeId]).sort((a,b)=>b[0]-a[0]).map(x=>x[1]))
  assert.deepEqual(await panelOrder(),[ids.c,ids.b,ids.a]);assert.deepEqual(await renderOrder(),await panelOrder())
  await button(layer(p,gid),'图层操作').click();await button(p,'置顶').click()
  await p.waitForFunction(([b,c])=>[...document.querySelectorAll('[data-layer-partition="nodes"][data-layer-key^="node:"]')].map(e=>e.dataset.layerId).slice(0,2).includes(c)&&!([...document.querySelectorAll('[data-layer-partition="nodes"][data-layer-key^="node:"]')].map(e=>e.dataset.layerId).slice(0,2).includes(b)),[ids.b,ids.c])
  assert.deepEqual(await panelOrder(),[ids.c,ids.a,ids.b]);assert.deepEqual(await renderOrder(),await panelOrder())
  await button(p,'撤销').click();await untilRows(p,r=>get(r,ids.a).z===get(original,ids.a).z,'layer order restored')
  assert.deepEqual(await panelOrder(),[ids.c,ids.b,ids.a])
  await closeLayers(p)
  await clickWorld(p,-245,-60,2)
  await p.locator('[data-group-scope="'+gid+'"]').waitFor()
  await clickWorld(p,-245,-60);await key(p,'Delete')
  const gone=await untilRows(p,r=>!get(r,ids.a)&&r.groups.length===0,'singleton group dissolved')
  assert.equal(get(gone,ids.c).groupId,undefined)
  await button(p,'撤销').click()
  const restored=await untilRows(p,r=>r.groups.length===1&&get(r,ids.a),'group restored by same undo')
  assert.equal(restored.groups[0].id,gid);assert.equal(get(restored,ids.a).groupId,gid);assert.equal(get(restored,ids.c).groupId,gid)
})
