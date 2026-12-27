import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {origin,profile} from './browserProfile.mjs'
const btn=(p,name)=>p.getByRole('button',{name,exact:true}),inp=(p,name)=>p.getByLabel(name,{exact:true})
const ready=p=>p.locator('svg[aria-label="函数绘图区"][data-ready="true"]').waitFor({timeout:30000})
const graph=p=>p.locator('svg[aria-label="函数绘图区"]')
async function enter(t,w=1440){const {page:p}=await profile(t,w,false);await p.goto(origin);await p.locator('.module-card[data-module=laboratory]').click();await btn(p,'绘图工作台').click();await ready(p);return p}
test('绘图实际工作台：行错误隔离、重复和移除、共享滑杆、区间样式和撤销重算',async t=>{
  const p=await enter(t),cv=graph(p).locator('[data-curve]')
  await inp(p,'表达式 1').fill('a*x');await inp(p,'表达式 2').fill('a*x^2');await inp(p,'参数 a 当前值').fill('2');await ready(p);assert.equal(await cv.count(),2)
  assert.equal(await p.getByRole('slider',{name:'参数 a 滑杆'}).count(),1)
  await inp(p,'表达式 1').fill('x(');await p.getByRole('alert').filter({hasText:'第 1 行'}).waitFor();assert.equal(await cv.count(),1)
  await inp(p,'表达式 1').fill('1/x');await p.locator('summary').filter({hasText:'区间与样式'}).first().click()
  await inp(p,'区间起点 1').fill('-2');await inp(p,'区间终点 1').fill('3');await ready(p)
  await btn(p,'复制曲线 1').click();await inp(p,'表达式 3').waitFor();assert.equal(await inp(p,'表达式 3').inputValue(),'1/x')
  await btn(p,'移除曲线 1').click();await ready(p);assert.equal(await cv.count(),2)
  await btn(p,'取消计算').click();await p.getByText('已取消计算。',{exact:true}).waitFor();assert.equal(await cv.count(),0)
  await btn(p,'重新计算').click();await ready(p);assert.equal(await cv.count(),2)
})
test('320px 底部编辑板、可访问键盘缩放、极坐标负半径和仅绘图区导出',async t=>{
  const p=await enter(t,320),g=graph(p)
  await btn(p,'表达式与参数').click();await inp(p,'坐标类型 1').selectOption('polar');await inp(p,'表达式 1').fill('-1-cos(θ)')
  await ready(p);assert.match(await inp(p,'极坐标读数').textContent(),/r = -2.*x = -2/)
  await btn(p,'表达式与参数').click();assert.equal(await inp(p,'表达式 1').isVisible(),false)
  const path=g.locator('[data-curve=first]'),before=await path.getAttribute('d');await g.focus();await g.press('+');await ready(p)
  assert.notEqual(await path.getAttribute('d'),before);await btn(p,'复位视图').click();await ready(p);assert.equal(await path.getAttribute('d'),before)
  await p.locator('summary').filter({hasText:'导出图像'}).click();await inp(p,'网格').uncheck();await inp(p,'坐标轴').uncheck()
  const [d]=await Promise.all([p.waitForEvent('download'),btn(p,'导出 SVG').click()]);const text=await readFile(await d.path(),'utf8')
  assert.match(text,/r\(θ\) = -1-cos\(θ\)/);assert.doesNotMatch(text,/data-layer="(?:grid|axes|cursor)"|foreignObject|<input/)
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
})
