// All editing under test goes through the production editor. Geometry
// accuracy is checked against the input's world coordinates in IndexedDB.
// Tests use synthetic fixtures and Chromium mouse/CDP touch, not a physical pen.
import assert from 'node:assert/strict'
import test from 'node:test'
import {button,surface,pose,idleFrame,shot} from './canvasBrowserHelpers.mjs'
import {point,clickWorld,dragWorld,dragScreen} from './canvasElementHelpers.mjs'
import {dbRows,untilRows,get} from './canvasV4UiHelpers.mjs'
import {inkPage,stats,history,touchSession,touch} from './canvasInkUiHelpers.mjs'

const xy=(x,y)=>({x,y})
const cp=n=>n.points.map(q=>({x:n.x+q.x,y:n.y+q.y})) // newly-created, untransformed
const nearPoint=(a,b,scale=1,msg='anchor')=>assert.ok(Math.hypot(a.x-b.x,a.y-b.y)*scale<=1.00001,msg+' '+JSON.stringify({a,b,scale}))
const geom=async(p,label)=>{
  const group=p.getByRole('group',{name:'几何子工具',exact:true})
  if(!await group.isVisible())await button(p,'几何绘制').click()
  await button(group,label).click()
  await idleFrame(p)
}
async function clicks(p,points){for(const v of points)await clickWorld(p,v.x,v.y)}
async function nthGeometry(p,kind,count){
 const rows=await untilRows(p,r=>r.nodes.filter(x=>x.kind==='geometry'&&x.geometryKind===kind).length===count,kind+' #'+count)
 return rows.nodes.filter(x=>x.kind==='geometry'&&x.geometryKind===kind).sort((a,b)=>a.z-b.z).at(-1)
}
async function elementCenter(l){const r=await l.boundingBox();assert.ok(r);return {x:r.x+r.width/2,y:r.y+r.height/2}}
async function openProps(p){if(!await button(p,'收起属性面板').isVisible())await button(p,'对象属性').click()}

test('八种几何工具均可逐点创建；零长度、共线、未完成取消和折线退点不写入；一笔一撤销',{timeout:150000},async t=>{
 const {page:p}=await inkPage(t);await stats(p)
 const errors=[];p.on('pageerror',e=>errors.push(e.message))
 await geom(p,'线段');await clicks(p,[xy(-145,-65),xy(-145,-65)]);await p.keyboard.press('Escape')
 await geom(p,'圆弧');await clicks(p,[xy(-115,-66),xy(-15,-66),xy(85,-66)]);await p.keyboard.press('Escape')
 await geom(p,'折线');await clicks(p,[xy(-170,20),xy(-115,50)]);await p.keyboard.press('Escape')
 assert.equal((await dbRows(p)).nodes.length,0,'invalid/incomplete not persisted')
 const entries=[
  ['线段','segment',[xy(-190,-140),xy(-60,-124)]],
  ['直线','line',[xy(12,-100),xy(55,-80)]],
  ['射线','ray',[xy(95,-120),xy(115,-90)]],
  ['正圆','circle',[xy(-170,-32),xy(-125,-32)]],
  ['椭圆','ellipse',[xy(-70,-42),xy(5,16)]],
  ['圆弧','arc',[xy(60,-10),xy(102,-39),xy(146,-6)]],
  ['折线','polyline',[xy(-160,80),xy(-130,60),xy(-90,85)]],
  ['贝塞尔曲线','bezier',[xy(14,92),xy(140,106)]],
 ]
 const ids=[]
 for(const [label,kind,pts] of entries){
  await geom(p,label)
  await p.keyboard.down('Alt')
  try{
   if(kind==='polyline'){await clicks(p,pts.slice(0,2));await clicks(p,[xy(-115,7)]);await p.keyboard.press('Backspace');await clicks(p,[pts[2]]);await p.keyboard.press('Enter')}
   else await clicks(p,pts)
  } finally {await p.keyboard.up('Alt')}
  const n=await nthGeometry(p,kind,1);ids.push(n.id)
  const controls=cp(n)
  if(kind==='bezier'){assert.equal(controls.length,4);nearPoint(controls[0],pts[0]);nearPoint(controls[3],pts[1])}
  else {assert.equal(controls.length,pts.length,kind);controls.forEach((a,i)=>nearPoint(a,pts[i],1,kind))}
 }
 assert.equal((await dbRows(p)).edges.length,0,'geometric placement creates no graph edges')
 assert.equal(await p.evaluate(()=>window.inkQa.commits),8)
 await history(p,'撤销');await untilRows(p,r=>r.nodes.length===7&&!get(r,ids.at(-1)),'single undo')
 await history(p,'重做');await untilRows(p,r=>r.nodes.length===8&&get(r,ids.at(-1)),'redo')
 await p.keyboard.press('Escape');await shot(p,'50-01-geometry')
 await p.reload();await surface(p).waitFor();assert.deepEqual((await dbRows(p)).nodes.map(n=>n.id).sort(),ids.sort());assert.deepEqual(errors,[])
})

test('圆半径和角度数值输入、Esc 回退，控制点拖动一事务；刷新带回精确值',{timeout:95000},async t=>{
 const {page:p}=await inkPage(t);await geom(p,'正圆')
 await dragWorld(p,xy(-120,25),xy(-61,25))
 const n=await nthGeometry(p,'circle',1);await openProps(p)
 const radius=p.getByRole('spinbutton',{name:'半径',exact:true})
 await radius.fill('80');await radius.press('Enter')
 await untilRows(p,r=>Math.abs(get(r,n.id).width-160)<1e-5,'radius 80')
 const rev=(await dbRows(p)).boards[0].revision
 await radius.fill('99');await radius.press('Escape');await idleFrame(p)
 assert.equal((await dbRows(p)).boards[0].revision,rev)
 await button(p,'收起属性面板').click()
 const handle=p.locator('[data-geo-point="1"]')
 const old=await elementCenter(handle)
 await stats(p);await p.mouse.move(old.x,old.y);await p.mouse.down()
 try{await p.mouse.move(old.x+17,old.y+15,{steps:12});await idleFrame(p);assert.equal(await p.evaluate(()=>window.inkQa.writes),0)}
 finally{await p.mouse.up()}
 await untilRows(p,r=>get(r,n.id).width>161,'control release');assert.equal(await p.evaluate(()=>window.inkQa.commits),1)
 await history(p,'撤销');await untilRows(p,r=>Math.abs(get(r,n.id).width-160)<1e-5,'undo to radius 80')
 await p.reload();await surface(p).waitFor();assert.equal(get(await dbRows(p),n.id).width,160)
})

test('10%、100%、400% 的端点误差不超过 1 CSS px；按 Shift 的 45° 约束不依赖相机倍率',{timeout:150000},async t=>{
 const {page:p}=await inkPage(t);let count=0
 for(const [wanted,zoom] of [[1,null],[.1,'缩小'],[4,'放大']]){
  if(zoom){for(let i=0;i<24&&Math.abs((await pose(p)).scale-wanted)>.0001;i++)await button(p,zoom).click()}
  const v=await pose(p);assert.equal(v.scale,wanted)
  const a=xy(v.cx-135/wanted,v.cy-42/wanted),b=xy(v.cx+88/wanted,v.cy+17/wanted)
  await geom(p,'线段');await p.keyboard.down('Alt');try{await clicks(p,[a,b])}finally{await p.keyboard.up('Alt')}
  const n=await nthGeometry(p,'segment',++count);cp(n).forEach((q,i)=>nearPoint(q,[a,b][i],wanted))
  const c=xy(v.cx-75/wanted,v.cy+36/wanted),d=xy(v.cx-16/wanted,v.cy+88/wanted)
  await geom(p,'线段');await p.keyboard.down('Alt');try{await clicks(p,[c]);await p.keyboard.down('Shift');try{await clicks(p,[d])}finally{await p.keyboard.up('Shift')}}finally{await p.keyboard.up('Alt')}
  const s=await nthGeometry(p,'segment',++count),[x,y]=cp(s);assert.ok(Math.abs(Math.abs(y.x-x.x)-Math.abs(y.y-x.y))*wanted<=1e-5)
 }
})

test('320px 深色、模拟触控逐点创建；面板与工具仍可到达且页面无横向溢出',{timeout:90000},async t=>{
 const {page:p}=await inkPage(t,'blank',320);await geom(p,'线段')
 const c=await touchSession(p)
 try{for(const q of [xy(-31,-19),xy(53,34)]){const xy1=await point(p,q.x,q.y);await touch(c,'touchStart',[xy1]);await touch(c,'touchEnd',[]);await idleFrame(p)}}finally{await c.detach()}
 await nthGeometry(p,'segment',1);await openProps(p)
 await shot(p,'50-02-geometry-narrow')
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1))
})

test('浅角度 Shift 椭圆为正圆；数值确定的圆心与半径不被吸附修改，双击折线不重复末点',{timeout:100000},async t=>{
 const {page:p}=await inkPage(t)
 await geom(p,'椭圆')
 await p.keyboard.down('Shift');try{await dragWorld(p,xy(-180,15),xy(-124,19))}finally{await p.keyboard.up('Shift')}
 const e=await nthGeometry(p,'ellipse',1);assert.ok(e.width>48);assert.ok(Math.abs(e.width-e.height)<1e-6)
 await geom(p,'正圆');await button(p,'精确输入').click()
 await p.getByRole('spinbutton',{name:'世界 X',exact:true}).fill('-179.875')
 await p.getByRole('spinbutton',{name:'世界 Y',exact:true}).fill('15.25')
 await button(p,'应用数值点').click()
 await p.getByRole('spinbutton',{name:'半径',exact:true}).fill('41.375')
 await p.getByRole('spinbutton',{name:/方向角/}).fill('89')
 await button(p,'应用数值点').click()
 const c=await nthGeometry(p,'circle',1),[a,b]=cp(c);assert.equal(a.x,-179.875);assert.equal(a.y,15.25)
 assert.ok(Math.abs(Math.hypot(b.x-a.x,b.y-a.y)-41.375)<1e-7)
 await geom(p,'折线')
 const vals=[xy(20,20),xy(54,-9),xy(105,21)]
 await clicks(p,vals.slice(0,2));await clickWorld(p,vals[2].x,vals[2].y,2)
 const l=await nthGeometry(p,'polyline',1);assert.equal(l.points.length,3)
 cp(l).forEach((q,i)=>nearPoint(q,vals[i]))
})

test('旋转手柄 Shift 每 15°，预览无写入；翻转、撤销、重做、归零不改局部控制点',{timeout:105000},async t=>{
 const {page:p}=await inkPage(t);await geom(p,'线段')
 await clicks(p,[xy(-144,0),xy(-42,34)])
 const n=await nthGeometry(p,'segment',1)
 await stats(p)
 const handle=p.locator('[data-rotate]'),h=await elementCenter(handle),center=await point(p,n.x+n.width/2,n.y+n.height/2)
 const θ=40*Math.PI/180,dx=h.x-center.x,dy=h.y-center.y
 await p.keyboard.down('Shift')
 try {
  await p.mouse.move(h.x,h.y);await p.mouse.down()
  try{await p.mouse.move(center.x+Math.cos(θ)*dx-Math.sin(θ)*dy,center.y+Math.sin(θ)*dx+Math.cos(θ)*dy,{steps:12})
    await idleFrame(p);assert.equal(await p.evaluate(()=>window.inkQa.writes),0)}
  finally{await p.mouse.up()}
 }finally{await p.keyboard.up('Shift')}
 await untilRows(p,r=>Math.abs((get(r,n.id).rotation??0)-45)<1e-6,'rotation 45')
 await openProps(p);const angle=p.getByRole('spinbutton',{name:'旋转角度',exact:true})
 await angle.fill('-36.5');await angle.press('Enter')
 await untilRows(p,r=>get(r,n.id).rotation===-36.5,'fractional negative angle')
 await button(p,'水平翻转').click();await untilRows(p,r=>get(r,n.id).flipX,'flip')
 await history(p,'撤销');await untilRows(p,r=>!get(r,n.id).flipX&&get(r,n.id).rotation===-36.5,'undo flip')
 await history(p,'重做');await untilRows(p,r=>get(r,n.id).flipX,'redo flip')
 await openProps(p);await button(p,'变换归零').click();const r=get(await untilRows(p,r=>!get(r,n.id).flipX&&!get(r,n.id).rotation,'reset'),n.id)
 assert.deepEqual(r.points,n.points)
})
