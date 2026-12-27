import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { origin, profile } from './browserProfile.mjs'
const btn=(p,name)=>p.getByRole('button',{name,exact:true})
const val=(p,name)=>p.locator('.eng-results dl > div').filter({has:p.locator('dt').getByText(name,{exact:true})}).locator('dd')
async function enter(p){
  await p.goto(origin);await p.locator('.module-card[data-module="laboratory"]').click()
  await p.getByLabel('搜索工具').fill('齿轮');await btn(p,'工程工作台').click();await p.getByLabel('模数 m',{exact:true}).waitFor()
}
async function shot(p,s){if(process.env.ORBIT_LAB_SHOTS){await mkdir(process.env.ORBIT_LAB_SHOTS,{recursive:true});await p.screenshot({path:join(process.env.ORBIT_LAB_SHOTS,'issue63-engineering-'+s+'.png')})}}
test('离线工程页：标准齿轮及两级总比，新增、移除、方向，键盘、更改即失效与剪贴板',{timeout:150000},async t=>{
  const {page:p}=await profile(t,1440,false);p.on('dialog',d=>d.accept())
  await p.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>{window.__copied=value}}}))
  await enter(p)
  assert.deepEqual(await p.locator('.eng-results dd').allTextContents(),['40 mm','44 mm','35 mm','37.58770483144 mm','6.28318530718 mm'])
  await p.getByLabel('压力角 α').fill('90')
  await p.getByRole('alert').filter({hasText:'压力角'}).waitFor();assert.equal(await p.locator('.eng-results dl').count(),0)
  assert.equal(await btn(p,'复制结果').isDisabled(),true);await p.getByLabel('压力角 α').fill('20')
  const next=btn(p,'多级传动比');await next.focus();await p.keyboard.press('Enter')
  assert.equal(await val(p,'总传动比 i').innerText(),'6')
  assert.equal(await val(p,'输出转速').innerText(),'200 rpm');assert.equal(await val(p,'相对输入方向').innerText(),'同向')
  await btn(p,'复制结果').click();const copy=await p.evaluate(()=>window.__copied)
  assert.match(copy,/45 \/ 15 ≈ 3/);assert.match(copy,/1200 \/ 6 ≈ 200 rpm/);assert.match(copy,/仅供课程/)
  await btn(p,'添加一级').click();await p.getByRole('alert').filter({hasText:'第 3 级主动齿数'}).waitFor()
  await p.getByLabel('第 3 级主动齿数').fill('40');await p.getByLabel('第 3 级从动齿数').fill('20')
  assert.equal(await val(p,'输出转速').innerText(),'400 rpm');assert.equal(await val(p,'相对输入方向').innerText(),'反向')
  await btn(p,'移除第 2 级').click();assert.equal(await val(p,'输出转速').innerText(),'1200 rpm')
  await btn(p,'标准直齿圆柱齿轮').click();await p.locator('.eng-layout').scrollIntoViewIfNeeded();await shot(p,'gear')
})
test('实心与空心轴截面：国际/英制幂换算、替代复制、草稿隔离、320/899/900/1440 布局',{timeout:150000},async t=>{
  const {page:p}=await profile(t,320,false);p.on('dialog',d=>d.accept())
  await p.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async()=>{throw Error('offline')}}}))
  await enter(p);await btn(p,'圆轴截面').click()
  const numeric=async(label)=>Number((await val(p,label).innerText()).split(' ')[0])
  assert.ok(Math.abs(await numeric('截面积 A')-100*Math.PI)<1e-9)
  assert.ok(Math.abs(await numeric('极惯性矩 J')-5000*Math.PI)<1e-8)
  const d=p.getByLabel('内径 d',{exact:true}),u=p.getByLabel('结果长度单位')
  await d.fill('10');await u.selectOption('cm')
  assert.ok(Math.abs(await numeric('截面积 A')-.75*Math.PI)<1e-12)
  assert.match(await val(p,'抗弯截面系数 W').innerText(),/cm³$/)
  assert.match(await val(p,'极惯性矩 J').innerText(),/cm⁴$/)
  await btn(p,'复制结果').click();const manual=p.getByLabel('手动复制文本');assert.match(await manual.inputValue(),/换算 × \(0.1\)⁴/)
  await d.fill('20');assert.equal(await manual.count(),0);assert.equal(await p.locator('.eng-results dd').count(),0)
  await p.getByRole('alert').filter({hasText:'0 ≤ d < D'}).waitFor();await d.fill('10')
  await u.selectOption('in');await u.selectOption('mm');assert.ok(Math.abs(await numeric('截面积 A')-75*Math.PI)<1e-10)
  await btn(p,'标准直齿圆柱齿轮').click();await btn(p,'圆轴截面').click();assert.equal(await d.inputValue(),'10')
  for(const width of [320,899,900,1440]){
    await p.setViewportSize({width,height:850});assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    if(width===320||width===1440){await p.locator('.eng-figure').scrollIntoViewIfNeeded();await shot(p,width+'-shaft')}
  }
  await p.reload();await enter(p);await btn(p,'圆轴截面').click();assert.equal(await d.inputValue(),'0')
})
