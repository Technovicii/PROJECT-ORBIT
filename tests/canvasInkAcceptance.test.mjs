// Browser-driven acceptance; scenes and events are synthetic, never a claim about a physical tablet.
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {back,button,open,named,pose,shot,surface,idleFrame,start} from './canvasBrowserHelpers.mjs'
import {clickWorld,quotaFault,makeImages,injectImage} from './canvasElementHelpers.mjs'
import {dbSnapshot} from './canvasBoardManagementHelpers.mjs'
import {dbRows,get,untilRows,key,toggle,marquee} from './canvasV4UiHelpers.mjs'
import {inkPage,draw,device,screenPoints,inkTool,setting,hideSettings,strokes,nstrokes,exactInk,points,
  history,layerAction,menuAction,thumb,stats,sampleScreen,mostlyEqual,touchSession,touch,beginTouchRecording} from './canvasInkUiHelpers.mjs'

test('真实 Chromium 指针管道：变压笔/合并采样、鼠标点、取消、离线刷新与负坐标',{timeout:105000},async t=>{
  const {page:p}=await inkPage(t);await inkTool(p);await hideSettings(p)
  await stats(p)
  const sample=(await screenPoints(p,[[-150,-70],[-84,-82],[-14,-107],[59,-74],[112,-49]]))
  // Add a known off-axis intermediate sample to a real CDP pointer move. The rest are untouched.
  // A fixture override is necessary because headless Chromium does not guarantee event coalescing.
  await p.evaluate(({x,y})=>{
    window.addEventListener('pointermove',e=>{
      if(e.pointerType!=='pen'||!(e.buttons&1)||window.qaInserted)return
      const sub=new PointerEvent('pointermove',{pointerType:'pen',pointerId:e.pointerId,
        buttons:1,clientX:x,clientY:y,pressure:.86})
      Object.defineProperty(e,'getCoalescedEvents',{value:()=>{window.qaInserted=true;return [sub,e]}})
    },{capture:true})
  },sample[1])
  const pen=await device(p)
  try{
    await pen.down({...sample[0],pressure:.12})
    await pen.move({...sample[2],pressure:.34});await pen.move({...sample[3],pressure:.76});await pen.move({...sample[4],pressure:.96})
    assert.equal(await p.evaluate(()=>window.inkQa.writes),0,'pointer samples do not persist one-by-one')
    await pen.up(sample[4])
  }finally{await pen.dispose()}
  const first=strokes(await nstrokes(p,1))[0],data=points(first),pressures=data.map(q=>q[2])
  assert.ok(await p.evaluate(()=>window.qaInserted),'coalesced provider consumed')
  assert.ok(Math.max(...pressures)-Math.min(...pressures)>.35,'retains distinct pressure values')
  assert.ok(data.some(([x,y])=>Math.abs(x+84)<4&&Math.abs(y+82)<6),'intermediate sample contributes to saved trajectory')
  assert.ok(first.x<0);assert.equal(await p.evaluate(()=>window.inkQa.commits),1)
  await draw(p,[[31,43]],{kind:'mouse'})
  const dot=strokes(await nstrokes(p,2)).find(n=>n.id!==first.id)
  assert.equal(dot.paths.length,1);assert.ok(dot.width>0&&dot.height>0&&dot.paths[0].length>=1)
  const cancel=await device(p),xs=await screenPoints(p,[[-110,86],[-43,67],[60,105]])
  try{
    await cancel.down(xs[0]);await cancel.move(xs[1]);await p.keyboard.press('Escape');await cancel.up(xs[2])
  }finally{await cancel.dispose()}
  await idleFrame(p);assert.equal(strokes(await dbRows(p)).length,2,'Escape discarded only live draft')
  await p.reload();await surface(p).waitFor();const r=await dbRows(p)
  assert.deepEqual(exactInk(get(r,first.id)),exactInk(first));assert.deepEqual(exactInk(get(r,dot.id)),exactInk(dot))
})

test('荧光笔自交处不叠色、不同笔可叠色；书写副本/缩略图/刷新保留矢量',{timeout:110000},async t=>{
  const {page:p,id}=await inkPage(t);await back(p);const empty=await thumb(p,id);await open(p,id)
  await inkTool(p);await setting(p,'荧光笔');await setting(p,'粗');await hideSettings(p)
  const where=[[-75,-78],[-12,-15]]
  const bg=await sampleScreen(p,where)
  await draw(p,[[-135,-138],[111,108],[-135,108],[111,-138]],{kind:'mouse'})
  const a=strokes(await nstrokes(p,1))[0];assert.equal(a.brush.kind,'highlighter');assert.ok(a.brush.opacity>0&&a.brush.opacity<1)
  const xy=await sampleScreen(p,where)
  assert.ok(xy[0].some((c,i)=>Math.abs(c-bg[0][i])>15),'non-crossed segment visibly inked')
  mostlyEqual(xy[0],xy[1],11)
  await draw(p,[[-75,-120],[-75,-40]],{kind:'mouse'});await nstrokes(p,2)
  const doubled=await sampleScreen(p,where)
  assert.ok(doubled[0].some((v,i)=>Math.abs(v-bg[0][i])>Math.abs(xy[0][i]-bg[0][i])+7),'separate mark darkens its crossing')
  await shot(p,'45-01-highlighter')
  await back(p);const source=await thumb(p,id)
  assert.deepEqual([source.width,source.height],[320,180]);assert.notEqual(source.data,empty.data)
  await menuAction(p,id,'创建副本')
  const duplicate=await untilRows(p,r=>r.boards.length===2&&strokes(r).length===4,'independent board')
  const copy=duplicate.boards.find(b=>b.id!==id),orig=strokes(duplicate).filter(n=>n.boardId===id).sort((a,b)=>a.z-b.z)
  const twins=strokes(duplicate).filter(n=>n.boardId===copy.id).sort((a,b)=>a.z-b.z)
  assert.deepEqual(twins.map(exactInk),orig.map(exactInk));assert.ok(twins.every(n=>!orig.find(o=>o.id===n.id)))
  assert.equal((await thumb(p,copy.id)).data,source.data)
  await open(p,copy.id);await p.reload();await surface(p).waitFor()
  assert.deepEqual(exactInk(get(await dbRows(p),twins[0].id)),exactInk(orig[0]))
})

test('卡车图纸上局部擦除与整笔擦除：断口、单步撤销/重做、组解散、锁定/隐藏和原始像素',{timeout:140000},async t=>{
  const {page:p}=await inkPage(t)
  await injectImage(p,'drop',(await makeImages(p)).png);const first=await untilRows(p,r=>r.nodes.length===1,'reference imported')
  const image=first.nodes[0];await layerAction(p,image.id,'锁定图层');const original=(await dbSnapshot(p)).assets
  await inkTool(p);await hideSettings(p)
  await draw(p,[[-210,-29,.2],[-86,-29,.38],[8,-29,.58],[98,-29,.76],[210,-29,.9]])
  const a=strokes(await nstrokes(p,1))[0]
  await draw(p,[[-175,42],[-163,49],[-115,42],[-87,52]],{kind:'mouse'});const b=strokes(await nstrokes(p,2)).find(n=>n.id!==a.id)
  await button(p,'选择工具').click();await clickWorld(p,-130,-29);await toggle(p,-142,46);await key(p,'Control+g')
  const grouped=await untilRows(p,r=>r.groups.length===1,'group ink annotations'),gid=grouped.groups[0].id
  await key(p,'Escape');await clickWorld(p,220,125);await shot(p,'45-02a-before-eraser');await inkTool(p,'eraser');await hideSettings(p)
  await draw(p,[[6,-75],[6,17]],{kind:'mouse'})
  const split=await untilRows(p,r=>get(r,a.id)?.paths.length===2,'continuous swept split')
  const fragment=get(split,a.id);assert.equal(fragment.groupId,gid);assert.equal(fragment.z,a.z)
  assert.deepEqual(fragment.brush,a.brush)
  const [left,right]=fragment.paths.map(path=>path.map(pt=>({...pt,x:pt.x+fragment.x})))
  assert.ok(left.at(-1).x<6&&right[0].x>6);assert.ok(left.at(-1).p>.25&&right[0].p<.85)
  assert.deepEqual(exactInk(get(split,b.id)),exactInk(b));await shot(p,'45-02-partial-eraser')
  await history(p,'撤销');await untilRows(p,r=>get(r,a.id)?.paths.length===1,'undo cut');assert.deepEqual(exactInk(get(await dbRows(p),a.id)),exactInk(a))
  await history(p,'重做');await untilRows(p,r=>get(r,a.id)?.paths.length===2,'redo reproduces cut')
  assert.deepEqual(exactInk(get(await dbRows(p),a.id)),exactInk(fragment))
  await setting(p,'整笔擦除');await hideSettings(p)
  await layerAction(p,gid,'锁定图层')
  await draw(p,[[-117,-67],[-117,60]],{kind:'mouse'});assert.equal(strokes(await dbRows(p)).length,2)
  await layerAction(p,gid,'解锁图层');await layerAction(p,b.id,'隐藏图层')
  await draw(p,[[-125,30],[-125,64]],{kind:'mouse'});assert.ok(get(await dbRows(p),b.id))
  await layerAction(p,b.id,'显示图层')
  await draw(p,[[-131,-53],[-131,-8]],{kind:'mouse'})
  const erased=await untilRows(p,r=>!get(r,a.id)&&r.groups.length===0,'whole stroke removal dissolves undersized group')
  assert.ok(get(erased,b.id));assert.deepEqual((await dbSnapshot(p)).assets,original)
  await history(p,'撤销');const restored=await untilRows(p,r=>get(r,a.id)&&r.groups.length===1,'whole erase and group restored')
  assert.deepEqual(exactInk(get(restored,a.id)),exactInk(fragment));assert.equal(get(restored,b.id).groupId,gid)
})

test('规整只在同意时发生：直线无箭头、矩形/椭圆可编辑、撤销恢复手绘、拒绝保留',{timeout:130000},async t=>{
  const {page:p}=await inkPage(t);await inkTool(p);await hideSettings(p)
  const shapes=[
    ['line',[[-165,-70],[-100,-69],[12,-70],[115,-71]]],
    ['rectangle',[[-105,-71],[82,-71],[82,63],[-105,63],[-105,-71]]],
    ['ellipse',Array.from({length:39},(_,i)=>[95*Math.cos(2*Math.PI*i/38),66*Math.sin(2*Math.PI*i/38)])],
  ]
  for(const [label,path] of shapes){
    await draw(p,path,{kind:'mouse',hold:680})
    await button(p,'转为图形').waitFor()
    const r=await nstrokes(p,1),stroke=strokes(r)[0];assert.equal(r.edges.length,0)
    if(label==='rectangle')await shot(p,'45-03-shape-suggestion')
    await button(p,'转为图形').click()
    const converted=await untilRows(p,r=>strokes(r).length===0&&(label==='line'?r.edges.length===1:r.nodes.some(n=>n.shape===label)),'explicit '+label)
    if(label==='line'){const e=converted.edges[0];assert.equal(e.arrow,'none');assert.equal(e.from.kind,'point');assert.equal(e.to.kind,'point')}
    else {const s=converted.nodes[0];assert.equal(s.kind,'shape');assert.equal(s.stroke,stroke.brush.color)}
    await history(p,'撤销');const original=strokes(await nstrokes(p,1))[0];assert.deepEqual(exactInk(original),exactInk(stroke))
    await history(p,'撤销');await nstrokes(p,0);await inkTool(p);await hideSettings(p)
  }
  await draw(p,shapes[0][1],{kind:'mouse',hold:680});await button(p,'保留手绘').click();assert.equal(strokes(await dbRows(p)).length,1)
})

test('320px 深色与触控：仅笔模式单指平移、允许手指书写、第二指取消未落笔并缩放',{timeout:90000},async t=>{
  const {page:p}=await inkPage(t,'blank',320);const stop=await beginTouchRecording(p);await inkTool(p)
  await setting(p,'左手');await setting(p,'仅手写笔书写');await shot(p,'45-04-narrow-left-hand');await hideSettings(p)
  const c=await touchSession(p)
  try{
    const [a,b]=await screenPoints(p,[[-42,-67],[39,-40]])
    const before=await pose(p);await touch(c,'touchStart',[a]);await touch(c,'touchMove',[b]);await touch(c,'touchEnd',[])
    await idleFrame(p);const after=await pose(p);assert.equal(strokes(await dbRows(p)).length,0)
    assert.ok(Math.abs(before.cx-after.cx)>20||Math.abs(before.cy-after.cy)>20,'single touch moved the view')
    await setting(p,'允许手指绘制');await hideSettings(p)
    await touch(c,'touchStart',[a]);await touch(c,'touchMove',[b]);await touch(c,'touchEnd',[])
    const original=strokes(await nstrokes(p,1))[0]
    const v=await pose(p),left={...a,id:1},right={x:a.x+57,y:a.y+32,id:2}
    await touch(c,'touchStart',[left]);await touch(c,'touchMove',[{...left,x:left.x+7}])
    await touch(c,'touchStart',[left,right]);await touch(c,'touchMove',[{...left,x:left.x-24},{...right,x:right.x+33}])
    await touch(c,'touchEnd',[]);await idleFrame(p)
    const next=await pose(p);assert.ok(next.scale>v.scale+.1,'two contacts zoomed')
    const now=strokes(await dbRows(p));assert.equal(now.length,1);assert.deepEqual(exactInk(now[0]),exactInk(original))
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'narrow page fits viewport')
    await shot(p,'45-05-narrow-touch')
  }finally{await stop();await c.detach()}
})

test('故障注入与并发：配额不足不留半笔，恢复后重试；旧标签的橡皮不能复活已删除笔迹',{timeout:110000},async t=>{
  const {page:p,tab,id}=await inkPage(t);await inkTool(p);await hideSettings(p);await quotaFault(p,'nodes',true)
  await draw(p,[[-143,-10,.1],[-21,-9,.6],[145,-8,.98]])
  await button(p,'重试保存').waitFor();assert.equal(strokes(await dbRows(p)).length,0)
  await quotaFault(p,'nodes',false);await button(p,'重试保存').click()
  const ink=strokes(await nstrokes(p,1))[0];assert.ok(points(ink).length>=2)
  const second=await tab({enterApp:false});await start(second);await open(second,id);await named(second).waitFor()
  if(await button(second,'关闭操作提示').isVisible())await button(second,'关闭操作提示').click()
  await inkTool(p,'eraser');await hideSettings(p)
  const pen=await device(p,'mouse'),xx=await screenPoints(p,[[2,-35],[2,27]])
  try{
    await pen.down(xx[0]);await pen.move(xx[1])
    await button(second,'选择工具').click();await clickWorld(second,-65,-9)
    await key(second,'Delete');await untilRows(second,r=>!get(r,ink.id),'second editor deletion')
    await pen.up(xx[1])
  }finally{await pen.dispose()}
  await idleFrame(p);assert.equal(strokes(await dbRows(p)).length,0,'stale eraser did not recreate remotely deleted stroke')
  await p.reload();await surface(p).waitFor();assert.equal(strokes(await dbRows(p)).length,0)
})

test('真实路径选择：空包围盒不中选，路径可框选、整体移动/复制，笔宽和采样不随缩放变形',{timeout:90000},async t=>{
  const {page:p}=await inkPage(t);await inkTool(p);await setting(p,'铅笔');await hideSettings(p)
  await draw(p,[[-150,-106],[-93,-62],[-36,-24],[40,38],[123,103]],{kind:'mouse'})
  const ink=strokes(await nstrokes(p,1))[0]
  await button(p,'选择工具').click();await marquee(p,-137,45,-87,91)
  const count=async n=>p.waitForFunction(n=>document.querySelector('.canvas-editor')?.getAttribute('data-canvas-selection-count')===String(n),n)
  await count(0);await marquee(p,-112,-88,-85,-54);await count(1)
  assert.deepEqual(exactInk(get(await dbRows(p),ink.id)),exactInk(ink),'marquee, not a node drag')
  await key(p,'ArrowRight');const moved=await untilRows(p,r=>get(r,ink.id)?.x!==ink.x,'nudge selected ink')
  assert.equal(get(moved,ink.id).x,ink.x+1);assert.deepEqual(get(moved,ink.id).paths,ink.paths)
  await key(p,'Control+d')
  const dupe=strokes(await nstrokes(p,2)).find(n=>n.id!==ink.id);assert.deepEqual(dupe.paths,ink.paths);assert.deepEqual(dupe.brush,ink.brush)
  await button(p,'放大').click();await idleFrame(p);const v=await pose(p);assert.ok(v.scale>1)
  await inkTool(p);await hideSettings(p);await draw(p,[[-40,-30],[40,-30]],{kind:'mouse'})
  const z=strokes(await nstrokes(p,3)).find(n=>n.id!==ink.id&&n.id!==dupe.id)
  assert.equal(z.brush.width,ink.brush.width)
  const q=points(z);assert.ok(Math.abs((q.at(-1)[0]-q[0][0])-80)<2)
})

test('设置只改本支笔：刷新保留偏好，钢笔/荧光笔和橡皮恢复各自真正的出厂值',{timeout:80000},async t=>{
  const {page:p}=await inkPage(t);await inkTool(p);await setting(p,'钢笔')
  const snapshot=()=>p.locator('.canvas-ink-settings input').evaluateAll(xs=>xs.map(el=>[el.getAttribute('aria-label'),el.type==='checkbox'?el.checked:el.value]))
  const baseline=await snapshot()
  await setting(p,'粗');await setting(p,'红色')
  const changed=await snapshot();assert.notDeepEqual(changed,baseline)
  await setting(p,'荧光笔');const fluorescent=await snapshot();await setting(p,'细');await setting(p,'恢复默认');assert.deepEqual(await snapshot(),fluorescent)
  await setting(p,'钢笔');assert.deepEqual(await snapshot(),changed)
  await p.reload();await surface(p).waitFor();await inkTool(p);await setting(p,'钢笔');assert.deepEqual(await snapshot(),changed)
  await setting(p,'恢复默认');assert.deepEqual(await snapshot(),baseline)
  await inkTool(p,'eraser');await setting(p,'局部擦除');const radius=p.getByRole('slider',{name:'橡皮大小'}),r=await radius.inputValue()
  await radius.focus();await radius.press('ArrowRight');await setting(p,'整笔擦除');assert.notEqual(await radius.inputValue(),r)
  await setting(p,'恢复默认');assert.equal(await radius.inputValue(),r);assert.equal(await button(p,'局部擦除').getAttribute('aria-pressed'),'true')
})

test('2× DPR、侧栏宽度改变与不同缩放保持世界笔宽与位置；笔书写时另一个触点不产生墨迹',{timeout:95000},async t=>{
  const {page:p}=await inkPage(t),c=await touchSession(p)
  try{
    await c.send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:2,mobile:false})
    await idleFrame(p);assert.equal(await p.evaluate(()=>devicePixelRatio),2);await inkTool(p);await hideSettings(p)
    await draw(p,[[-133,-51],[-29,-51]],{kind:'mouse'})
    const a=strokes(await nstrokes(p,1))[0];await button(p,'隐藏侧边栏').click()
    await button(p,'放大').click();await button(p,'放大').click();await idleFrame(p)
    const v=await pose(p);assert.ok(v.scale>1)
    const xy=await screenPoints(p,[[-133,-51],[-80,-43],[-29,-51],[81,52]])
    const pen=await device(p)
    try{await pen.down({...xy[0],pressure:.18});await pen.move({...xy[1],pressure:.51})
      await touch(c,'touchStart',[xy[3]]);await touch(c,'touchMove',[{...xy[3],y:xy[3].y+20}]);await touch(c,'touchEnd',[])
      await pen.move({...xy[2],pressure:.88});await pen.up(xy[2])
    }finally{await pen.dispose()}
    const next=strokes(await nstrokes(p,2)),b=next.find(n=>n.id!==a.id),pa=points(a),pb=points(b)
    assert.deepEqual(exactInk(next.find(n=>n.id===a.id)),exactInk(a))
    for(const i of [0,-1])for(const k of [0,1])assert.ok(Math.abs(pa.at(i)[k]-pb.at(i)[k])<2,'stable coordinates')
    assert.equal(a.brush.width,b.brush.width);assert.ok(pb.every(([x])=>x<0),'palm never added points')
  }finally{await c.detach()}
})
