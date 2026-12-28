import test from 'node:test'
import assert from 'node:assert/strict'
import {profile,origin} from './browserProfile.mjs'
const button=(page,name)=>page.getByRole('button',{name,exact:true})
const region=p=>p.getByLabel('三维曲面绘图区',{exact:true})
const ready=async p=>{await region(p).and(p.locator('[data-ready=true]')).waitFor({timeout:45000})}
async function open(t,width){
  const {page}=await profile(t,width,false)
  await page.goto(origin);await page.locator('.module-card[data-module=laboratory]').click({timeout:45000})
  await page.locator('[data-tool-entry=plot]').click();await button(page,'三维曲面').click();await ready(page)
  return page
}
async function camera(p){return JSON.parse(await region(p).getAttribute('data-camera'))}
test('三维：合成双指缩放和平移、键盘兜底和重置；收拢编辑区不挡画布',async t=>{
  const p=await open(t,320),c=region(p),initial=await camera(p),tri=await c.getAttribute('data-triangles')
  assert.ok(Number(tri)>100);assert.equal(await p.getByLabel('曲面表达式 1',{exact:true}).isVisible(),false)
  await c.scrollIntoViewIfNeeded()
  const b=await c.boundingBox(),x=Math.round(b.x+b.width/2),y=Math.round(b.y+b.height/2)
  const session=await p.context().newCDPSession(p)
  await session.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:2})
  const touch=(type,points)=>session.send('Input.dispatchTouchEvent',{type,touchPoints:points.map(([dx,dy],i)=>({x:x+dx,y:y+dy,id:i+1}))})
  await touch('touchStart',[[-19,0],[19,0]])
  await touch('touchMove',[[-27,13],[44,13]])
  await touch('touchEnd',[])
  await ready(p);const pinch=await camera(p)
  assert.ok(pinch.zoom>initial.zoom*1.3);assert.ok(Math.abs(pinch.py-initial.py)>.01)
  await c.focus();await c.press('Shift+ArrowRight');await ready(p);assert.ok((await camera(p)).px>pinch.px)
  await c.press('ArrowUp');await ready(p);assert.ok((await camera(p)).pitch<pinch.pitch)
  await c.press('Home');await ready(p);assert.deepEqual(await camera(p),initial);assert.equal(await c.getAttribute('data-triangles'),tri)
  await session.detach()
})
test('三维：坏表达式和局部重算不擦除其余网格，全局范围错误暂停并可恢复',async t=>{
  const p=await open(t,1440),c=region(p),tri=Number(await c.getAttribute('data-triangles'))
  const field=n=>p.getByLabel('曲面表达式 '+n,{exact:true})
  await button(p,'添加曲面').click();await field(2).fill('z=bad(z)');await ready(p)
  await p.getByRole('alert').filter({hasText:'曲面 2'}).waitFor();assert.equal(Number(await c.getAttribute('data-triangles')),tri)
  await field(2).fill('z=x+y');await ready(p);assert.ok(Number(await c.getAttribute('data-triangles'))>tri)
  await p.getByLabel('显示曲面 2',{exact:true}).uncheck();await ready(p);assert.equal(Number(await c.getAttribute('data-triangles')),tri)
  await p.locator('summary').filter({hasText:'坐标范围与网格质量'}).click()
  const upper=p.getByLabel('三维范围 z 终点',{exact:true});await upper.fill('-10')
  await p.getByRole('status').filter({hasText:'空间范围无效，已暂停采样。'}).waitFor()
  assert.equal(Number(await c.getAttribute('data-triangles')),0)
  assert.ok(await button(p,'取消曲面计算').isDisabled())
  await upper.fill('4');await ready(p);assert.equal(Number(await c.getAttribute('data-triangles')),tri)
  await p.getByLabel('曲面类型 2',{exact:true}).selectOption('implicit');assert.equal(await field(2).inputValue(),'z=x+y')
})
