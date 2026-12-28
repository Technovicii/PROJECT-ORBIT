// Independent Issue #73 browser acceptance. All equations/data below are synthetic.
// Exercises the bundled application; no exposed component props or test-only rendering.
import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {join} from 'node:path'
import {origin,profile} from './browserProfile.mjs'

const btn=(p,name)=>p.getByRole('button',{name,exact:true})
const label=(p,name)=>p.getByLabel(name,{exact:true})
const chart=p=>p.locator('svg[aria-label="函数绘图区"]')
const surface=p=>p.locator('canvas[aria-label="三维曲面绘图区"]')
const ready=(p,three=false)=>(three?surface(p):chart(p)).and(p.locator('[data-ready="true"]')).waitFor({timeout:45000})
const summary=(p,name)=>p.locator('summary').filter({hasText:name})
const desktop=1440,shotDir=process.env.ORBIT_PLOT_V31_SCREENSHOTS
function near(a,b,tol){assert.ok(Number.isFinite(a)&&Math.abs(a-b)<=tol,`${a} is not within ${tol} of ${b}`)}
async function shot(p,name,anchor){
  if(!shotDir)return
  await mkdir(shotDir,{recursive:true})
  if(anchor)await anchor.scrollIntoViewIfNeeded()
  await p.evaluate(()=>{
    if(innerWidth<1000)return
    const main=document.querySelector('main'),modes=document.querySelector('.lp-mode-switch')
    if(main&&modes)main.scrollTop+=modes.getBoundingClientRect().top-main.getBoundingClientRect().top-82
  })
  await p.evaluate(()=>document.fonts.ready)
  await p.screenshot({path:join(shotDir,name+'.png'),animations:'disabled'})
}
async function app(t,{w=desktop,prepare=false}={}){
  const {page:p,context}=await profile(t,w,false)
  p.setDefaultTimeout(20000)
  await p.setViewportSize({width:w,height:w===320?820:960})
  await p.emulateMedia({colorScheme:w===320?'dark':'light',reducedMotion:'reduce'})
  const errors=[],afterPrepared=[]
  p.on('pageerror',e=>errors.push(String(e)))
  await p.addInitScript(()=>{
    const WorkerBase=Worker, live=new Set()
    window.lab73failNextWorker=false
    window.lab73live=()=>live.size
    window.lab73surface=null
    window.Worker=class extends WorkerBase{
      constructor(...args){
        if(window.lab73failNextWorker){window.lab73failNextWorker=false;throw new Error('模拟本地工作线程启动失败')}
        super(...args);live.add(this)
        this.addEventListener('message',ev=>{
          const data=ev.data?.mesh?.fine?.triangles
          if(!(data instanceof Float64Array)||!data.length)return
          // Observe the real local Worker payload delivered to the production renderer.
          // Fixed-size independent sample, no changes to the renderer or message.
          const points=[]
          for(let k=0;k<Math.min(60,data.length/3);k++){
            const i=3*Math.floor(k*(data.length/3-1)/59)
            points.push([data[i],data[i+1],data[i+2]])
          }
          window.lab73surface=points
        })
      }
      terminate(){live.delete(this);return super.terminate()}
    }
  })
  await p.goto(origin)
  await p.locator('.module-card[data-module=laboratory]').click({timeout:45000})
  if(prepare){
    await btn(p,'准备离线使用').click()
    await p.getByText('本页工具资源已就绪，可断网使用。',{exact:true}).waitFor({timeout:90000})
    await context.route(/^https?:/,r=>{afterPrepared.push(r.request().resourceType());return r.abort()})
  }
  await p.locator('[data-tool-entry=plot]').click()
  await ready(p)
  t.after(()=>{assert.deepEqual(errors,[],'unhandled browser errors');assert.deepEqual(afterPrepared,[],'prepared app must need no HTTP')})
  return p
}
async function readPath(p,id='first'){
  // Don't only assert that an SVG path exists: recover world coordinates of the actual
  // production path from the origin mark and home field of view, in equal-aspect mode.
  return chart(p).evaluate((el,id)=>{
    const d=el.querySelector('[data-curve="'+id+'"]')?.getAttribute('d')
    if(!d)return []
    const mark=el.querySelector('[data-layer=axes] circle')
    const x0=Number(mark.getAttribute('cx')),y0=Number(mark.getAttribute('cy')),k=12/el.viewBox.baseVal.width
    const parts=[]
    for(const s of d.matchAll(/([ML])([-\d.]+) ([-\d.]+)/g)){
      if(s[1]==='M')parts.push([])
      parts.at(-1).push([(Number(s[2])-x0)*k,(y0-Number(s[3]))*k])
    }
    return parts
  },id)
}
async function dims(p,w){
  await p.setViewportSize({width:w,height:w===320?820:960});await btn(p,w<900?'打开导航':'隐藏侧边栏').waitFor()
  const fit=await p.evaluate(()=>{const m=document.querySelector('main');return [innerWidth,document.documentElement.scrollWidth,m.clientWidth,m.scrollWidth]})
  assert.ok(fit[1]<=fit[0]+1&&fit[3]<=fit[2]+1,'overflow '+fit)
}
async function visEditor(p){if(!await label(p,'表达式 1').isVisible())await btn(p,'表达式与参数').click()}

// Test raw text byte-for-byte alongside numerical r / rendered curve. A correct
// screenshot alone wouldn't detect a silently edited formula or a ghost θ parameter.
test('#73 V3.1 原文、等式与裸函数：极坐标逐字输入、切换不改写、清空和恢复',async t=>{
  const p=await app(t);const field=label(p,'表达式 1'),type=label(p,'坐标类型 1')
  await field.fill('x+1');await type.selectOption('polar');assert.equal(await field.inputValue(),'x+1')
  await field.fill('')
  const raw='5cos(θ)-cos(5θ)'
  for(let i=0;i<raw.length;i++){
    await p.keyboard.insertText(raw[i]);assert.equal(await field.inputValue(),raw.slice(0,i+1))
  }
  await label(p,'绘图角度单位').selectOption('RAD')
  await ready(p);assert.match(await label(p,'极坐标读数').innerText(),/r = 4\b/)
  const d=await chart(p).locator('[data-curve=first]').getAttribute('d');assert.ok(d?.length>64)
  for(const spelling of ['r='+raw,'5cosθ-cos5θ','5*cos(theta)-cos(5*theta)']){
    await field.fill(spelling);await ready(p);assert.equal(await field.inputValue(),spelling)
    assert.equal(await chart(p).locator('[data-curve=first]').getAttribute('d'),d)
    await label(p,'极角 θ').fill('1')
    const r=Number((await label(p,'极坐标读数').innerText()).match(/r = ([-+.eE\d]+)/u)?.[1])
    near(r,5*Math.cos(1)-Math.cos(5),1e-5)
  }
  await field.fill('');await p.getByRole('alert').filter({hasText:'第 1 行'}).waitFor()
  assert.equal(await field.inputValue(),'')
  await field.fill(raw);await ready(p)
  await btn(p,'工具实验室').click();await p.locator('[data-tool-entry=plot]').click();assert.equal(await field.inputValue(),raw)
  // Without an explicit checkpoint the raw equation stays out of persistent storage.
  assert.ok(await p.evaluate(s=>![...Object.values(localStorage),...Object.values(sessionStorage)].some(v=>v.includes(s)),raw))
  await summary(p,'刷新恢复').click();await btn(p,'暂存当前曲线草稿').click()
  await p.reload();await p.locator('.module-card[data-module=laboratory]').click()
  await p.locator('[data-tool-entry=plot]').click();await summary(p,'刷新恢复').click()
  await btn(p,'恢复暂存草稿').click()
  assert.equal(await field.inputValue(),raw);await ready(p)
  assert.equal(await chart(p).locator('[data-curve]').count(),2)
  await btn(p,'删除暂存草稿').click()
  assert.ok(await p.evaluate(s=>!Object.values(sessionStorage).some(v=>v.includes(s)),raw))
})

test('#73 V3.1 公式面板：光标、选区、撤销/重做、中文组合输入和窄屏触控布局',async t=>{
  const p=await app(t);await btn(p,'极坐标').click();await visEditor(p)
  const f=label(p,'表达式 1'),toggle=btn(p,'数学符号与函数：表达式 1'),panel=p.getByRole('region',{name:'数学符号与函数面板'})
  await f.fill('1+77+2');await f.evaluate(e=>e.setSelectionRange(2,4));await toggle.click()
  await btn(panel,'cos').click()
  assert.deepEqual(await f.evaluate(e=>[e.value,e.selectionStart,e.selectionEnd,e===document.activeElement]),['1+cos()+2',6,6,true])
  await p.keyboard.insertText('5θ');assert.equal(await f.inputValue(),'1+cos(5θ)+2')
  await f.press('Control+z');assert.equal(await f.inputValue(),'1+cos()+2')
  await f.press('Control+z');assert.equal(await f.inputValue(),'1+77+2')
  await f.press('Control+Shift+z');assert.equal(await f.inputValue(),'1+cos()+2')
  await f.press('Control+Shift+z');assert.equal(await f.inputValue(),'1+cos(5θ)+2')
  await f.fill('5cos(θ)-cos(5θ)');await ready(p)
  await shot(p,'02-polar-editor',chart(p))
  const cdp=await p.context().newCDPSession(p)
  await f.focus();await f.press('End')
  await f.evaluate(e=>{
    window.lab73compose=[]
    for(const name of ['compositionstart','compositionupdate','compositionend','input'])
      e.addEventListener(name,ev=>window.lab73compose.push([ev.type,ev.data,ev.isTrusted,ev.isComposing]))
  })
  await cdp.send('Input.imeSetComposition',{text:'角',selectionStart:1,selectionEnd:1})
  await cdp.send('Input.imeSetComposition',{text:'角度',selectionStart:2,selectionEnd:2})
  await cdp.send('Input.insertText',{text:'角度'})
  assert.equal(await f.inputValue(),'5cos(θ)-cos(5θ)角度')
  const events=await p.evaluate(()=>window.lab73compose)
  assert.ok(events.some(([n,,trusted])=>n==='compositionstart'&&trusted))
  assert.ok(events.some(([n,data,trusted,composing])=>n==='input'&&data==='角度'&&trusted&&composing))
  assert.ok(events.some(([n,data])=>n==='compositionend'&&data==='角度'))
  await f.fill('5cos(θ)-cos(5θ)');await ready(p)
  for(const w of [900,899,320])await dims(p,w)
  await p.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'});await visEditor(p)
  if(!await panel.isVisible())await toggle.click()
  const cos=btn(panel,'cos');await cos.scrollIntoViewIfNeeded()
  const hit=await cos.evaluate(e=>{const b=e.getBoundingClientRect();return e.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))})
  assert.ok(hit,'narrow keyboard target is not occluded')
  await shot(p,'04-narrow-polar-panel',cos);await btn(p,'收起面板').click()
  await btn(p,'表达式与参数').click();await chart(p).focus();await chart(p).press('+');await ready(p)
  await cdp.detach()
})

test('#73 V3.1 生产路径坐标：教材显函数、横向、参数区间与隐式曲线不是空占位',async t=>{
  const p=await app(t);await label(p,'绘图角度单位').selectOption('RAD')
  const f=label(p,'表达式 1'),type=label(p,'坐标类型 1')
  for(const [expr,fn] of [['y=log(x)',Math.log10],['y=e^x',Math.exp],['y=x+sin(x)',x=>x+Math.sin(x)],['y=cot(x)',x=>1/Math.tan(x)]]){
    await f.fill(expr);await ready(p);const segments=await readPath(p),points=segments.flat()
    assert.ok(points.length>8,expr+' must render finite points')
    const interior=points.filter(([x,y])=>Math.abs(y)<4&&Math.abs(x)>.15)
    assert.ok(interior.length>5,expr+' must contain interior samples')
    for(const [x,y] of interior)near(y,fn(x),.02)
    if(expr.includes('log'))assert.ok(points.every(([x])=>x>0))
    if(expr.includes('cot'))for(const k of [-Math.PI,0,Math.PI])for(const seg of segments)
      assert.ok(seg.every(([x])=>x<k)||seg.every(([x])=>x>k),'no bridging cot pole at '+k)
  }
  await type.selectOption('inverse');await f.fill('x=y^2');await ready(p)
  let pts=(await readPath(p)).flat();assert.ok(pts.length>8);for(const [x,y] of pts)near(x,y*y,.025)
  await type.selectOption('parametric');await f.fill('cos(t)');await label(p,'参数 y 表达式 1').fill('sin(t)')
  await ready(p);pts=(await readPath(p)).flat();assert.ok(pts.some(([x])=>x<-.9));for(const [x,y] of pts)near(x*x+y*y,1,.01)
  await summary(p,'区间与样式').first().click();await label(p,'区间起点 1').fill('0');await label(p,'区间终点 1').fill('π/2')
  await ready(p);pts=(await readPath(p)).flat();assert.ok(pts.length>8&&pts.every(([x,y])=>x>=-.003&&y>=-.003))
  await label(p,'区间起点 1').fill('');await label(p,'区间终点 1').fill('')
  await type.selectOption('implicit')
  for(const [expr,fn] of [['x^2+y^2=4',(x,y)=>x*x+y*y-4],['x^2-y^2=1',(x,y)=>x*x-y*y-1]]){
    await f.fill(expr);await ready(p);pts=(await readPath(p)).flat();assert.ok(pts.length>8)
    assert.ok(pts.some(([x])=>x<-.8)&&pts.some(([x])=>x>.8))
    for(const [x,y] of pts)near(fn(x,y),0,.12)
  }
  await f.fill('x^2+y^2=4');await label(p,'表达式 2').fill('y=x+sin(x)');await ready(p)
  await shot(p,'01-2d-implicit-explicit',chart(p))
  // One invalid/rapidly-replaced row must not keep or wipe the other results.
  const other=await chart(p).locator('[data-curve=second]').getAttribute('d')
  await f.fill('sin(x*999)*sin(y*777)=0');await f.fill('x^2+=');await ready(p)
  assert.equal(await chart(p).locator('[data-curve=first]').count(),0)
  assert.equal(await chart(p).locator('[data-curve=second]').getAttribute('d'),other)
  await btn(p,'取消计算').click();await btn(p,'重新计算').click();await ready(p)
})

async function raster(p){
  return surface(p).evaluate(el=>{
    // Compare actual production pixels, not just aria state. Sample a deterministic
    // unscaled subset of pixels; include alpha so a transparent blank isn't a surface.
    const ctx=el.getContext('2d'),d=ctx.getImageData(0,0,el.width,el.height).data
    let sum=2166136261,chromatic=0
    for(let i=0;i<d.length;i+=20){
      if(d[i+3]>40&&Math.max(d[i],d[i+1],d[i+2])-Math.min(d[i],d[i+1],d[i+2])>40)chromatic++
      sum=Math.imul(sum^(d[i]|(d[i+1]<<8)|(d[i+2]<<16)|(d[i+3]<<24)),16777619)>>>0
    }
    return {sum,chromatic,triangles:Number(el.dataset.triangles),camera:el.dataset.camera}
  })
}
async function settle(p){
  await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
}
test('#73 V3.1 实际离线三维：五个教材曲面、双曲面叠加、视角输入、原文与资源释放',async t=>{
  const p=await app(t,{prepare:true});await btn(p,'三维曲面').click();await ready(p,true)
  const f=label(p,'曲面表达式 1'),kind=label(p,'曲面类型 1'),c=surface(p)
  const masks=new Set()
  for(const [type,expr,residual] of [
    ['explicit','z=x^2+y^2',(x,y,z)=>z-x*x-y*y],['implicit','x^2+y^2+z^2=9',(x,y,z)=>x*x+y*y+z*z-9],
    ['implicit','x^2+y^2=4',(x,y)=>x*x+y*y-4],['implicit','x^2-2y^2=1',(x,y)=>x*x-2*y*y-1],
    ['implicit','x^2+3y^2-2z^2=-1',(x,y,z)=>x*x+3*y*y-2*z*z+1],
  ]){
    await kind.selectOption(type);await f.fill(expr);await ready(p,true);await settle(p)
    const image=await raster(p)
    assert.ok(image.triangles>16&&image.chromatic>30,expr+' must actually paint triangles '+JSON.stringify(image))
    assert.equal(await f.inputValue(),expr)
    const sample=await p.evaluate(()=>window.lab73surface)
    assert.ok(sample?.length===60)
    for(const vertex of sample)near(residual(...vertex),0,.26)
    if(expr==='x^2+y^2=4'||expr==='x^2-2y^2=1')assert.ok(sample.some(v=>v[2]<-3)&&sample.some(v=>v[2]>3),'extends along z')
    assert.ok(!masks.has(image.sum),'different teaching surfaces must produce different images');masks.add(image.sum)
  }
  await f.fill('x^2+y^2+z^2=9');await ready(p,true)
  await btn(p,'添加曲面').click();await label(p,'曲面类型 2').selectOption('explicit');await label(p,'曲面表达式 2').fill('z=-y/2')
  await label(p,'曲面颜色 2').fill('#cf4a24')
  const opacity=label(p,'曲面透明度 2');const a=await opacity.inputValue()
  await opacity.focus();await opacity.press('ArrowLeft');assert.notEqual(await opacity.inputValue(),a)
  await ready(p,true);await settle(p)
  await p.getByText(/曲面叠加预览，不提供精确交线/).waitFor()
  const both=await raster(p);await label(p,'显示曲面 2').uncheck();await ready(p,true);await settle(p)
  const one=await raster(p);assert.ok(one.triangles<both.triangles);assert.notEqual(one.sum,both.sum)
  await label(p,'显示曲面 2').check();await label(p,'曲面表达式 2').fill('z=')
  await p.getByRole('alert').filter({hasText:'曲面 2'}).waitFor();await ready(p,true);await settle(p)
  const stillVisible=await raster(p)
  assert.equal(stillVisible.sum,one.sum,'bad second row must not erase or change the valid sphere')
  await label(p,'曲面表达式 2').fill('z=-y/2');await ready(p,true);await settle(p)
  await shot(p,'03-3d-sphere-plane',c)
  const initial=await raster(p)
  await c.scrollIntoViewIfNeeded()
  const r=await c.boundingBox();assert.ok(r.width>60&&r.height>60)
  const x=r.x+r.width*.5,y=r.y+r.height*.5
  async function drag(dx,dy){await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x+dx,y+dy,{steps:6});await p.mouse.up();await ready(p,true);await settle(p)}
  await drag(38,22);let after=await raster(p);assert.notEqual(after.camera,initial.camera);assert.notEqual(after.sum,initial.sum)
  await label(p,'三维拖动方式').selectOption('pan');const prev=after;await drag(-32,14);after=await raster(p)
  assert.notEqual(after.camera,prev.camera);assert.notEqual(after.sum,prev.sum)
  await btn(p,'放大三维视图').click();await settle(p);assert.notEqual((await raster(p)).camera,after.camera)
  await btn(p,'重置三维视角').click();await ready(p,true);await settle(p);assert.equal((await raster(p)).camera,initial.camera)
  await label(p,'三维坐标轴').uncheck();await label(p,'三维网格').uncheck();await settle(p)
  assert.notEqual((await raster(p)).sum,initial.sum)
  await label(p,'三维坐标轴').check();await label(p,'三维网格').check()
  for(const w of [900,899,320])await dims(p,w)
  await p.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'});await ready(p,true);await settle(p)
  await shot(p,'05-narrow-3d',c)
  // Trusted Chromium touch events on a 320px viewport, not a physical digitizer.
  await c.scrollIntoViewIfNeeded()
  const rect=await c.boundingBox(),cx=rect.x+rect.width/2,cy=rect.y+rect.height/2
  const s=await p.context().newCDPSession(p)
  await s.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:2})
  const touches=(half,offset)=>[{id:1,x:cx-half+offset,y:cy},{id:2,x:cx+half+offset,y:cy}]
  const beforePinch=JSON.parse(await c.getAttribute('data-camera'))
  await s.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:touches(14,0)})
  await s.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:touches(26,6)})
  await s.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
  await ready(p,true);const afterPinch=JSON.parse(await c.getAttribute('data-camera'))
  assert.ok(afterPinch.zoom>beforePinch.zoom*1.3,'two-finger pinch must zoom')
  assert.ok(Math.abs(afterPinch.px-beforePinch.px)>.001,'two-finger center shift must pan')
  await s.detach()
  await btn(p,'工具实验室').click();await p.waitForFunction(()=>window.lab73live()===0)
  await p.locator('[data-tool-entry=matrix]').click();await btn(p,'计算矩阵').click()
  await p.getByRole('table',{name:'矩阵计算结果'}).waitFor()
})

test('#73 V3.1 丢弃过期曲面、本地线程失败/重试、取消和切换工具释放资源',async t=>{
  const p=await app(t)
  await btn(p,'三维曲面').click();await ready(p,true)
  const f=label(p,'曲面表达式 1'),old='x^2+y^2+z^2=9',latest='x^2+y^2=4'
  await label(p,'曲面类型 1').selectOption('implicit')
  await f.fill(latest);await ready(p,true);await settle(p);const cylinder=await raster(p)
  await summary(p,'坐标范围与网格质量').click();await label(p,'曲面采样质量').selectOption('high');await f.fill('sin(9*x)*sin(9*y)+sin(9*z)=0')
  await f.fill(old);await f.fill(latest);await label(p,'曲面采样质量').selectOption('normal')
  await ready(p,true);await settle(p);assert.equal((await raster(p)).sum,cylinder.sum)
  await btn(p,'取消曲面计算').click();await btn(p,'重新计算曲面').waitFor()
  assert.equal(await surface(p).getAttribute('data-ready'),'false')
  await btn(p,'重新计算曲面').click();await ready(p,true)
  await p.evaluate(()=>window.lab73failNextWorker=true);await f.fill('x^2+y^2=4.1')
  await p.getByText(/模拟本地工作线程启动失败/).waitFor()
  await btn(p,'重新计算曲面').click();await ready(p,true);assert.equal(await f.inputValue(),'x^2+y^2=4.1')
  await f.fill('x^^2');await p.getByRole('alert').filter({hasText:/曲面|第.*行|位置/}).first().waitFor()
  assert.equal(await f.inputValue(),'x^^2')
  await btn(p,'二维曲线').click();await ready(p);assert.equal(await label(p,'表达式 1').inputValue(),'x^2')
  await btn(p,'三维曲面').click();assert.equal(await f.inputValue(),'x^^2')
  await btn(p,'工具实验室').click();await p.waitForFunction(()=>window.lab73live()===0)
})
