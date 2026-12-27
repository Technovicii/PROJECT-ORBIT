import assert from 'node:assert/strict'
import test from 'node:test'
import {mkdir} from 'node:fs/promises'
import {join} from 'node:path'
import {origin,profile} from './browserProfile.mjs'
const key='orbit.laboratory.calculator.v1'
const btn=(p,name)=>p.getByRole('button',{name,exact:true})
const entry=async p=>{
  await p.goto(origin);await p.locator('.module-card[data-module="laboratory"]').click()
  await btn(p,'科学计算器').click();await p.getByLabel('表达式',{exact:true}).waitFor()
}
const drawer=async p=>{await p.locator('summary').filter({hasText:'本次计算记录'}).click()}
const calc=async(p,s)=>{const e=p.getByLabel('表达式',{exact:true});await e.fill(s);await e.press('Enter');await p.locator('output[aria-label="计算结果"]').waitFor()}
const shot=async(p,name)=>{if(process.env.ORBIT_LAB_SHOTS){await mkdir(process.env.ORBIT_LAB_SHOTS,{recursive:true});await p.screenshot({path:join(process.env.ORBIT_LAB_SHOTS,'issue61-math-'+name+'.png')})}}
async function saved(p){return p.evaluate(k=>JSON.parse(localStorage.getItem(k)),key)}
test('计算器抽屉：默认无记录落盘；圆截面积试算、重开/编辑/搜索/重名、角度提示与删除；窄屏无溢出',{timeout:150000},async t=>{
  const {page:p}=await profile(t,320,false);p.on('dialog',d=>d.accept());await entry(p);await calc(p,'8714+6');await drawer(p)
  assert.equal(await saved(p),null);await btn(p,'我的公式').click();await btn(p,'新建公式').click()
  const title=p.getByLabel('公式名称',{exact:true}),expr=p.getByLabel('公式表达式',{exact:true})
  await title.fill('圆截面积');await expr.fill('π×(d/2)^2');await p.getByLabel('变量 d',{exact:true}).fill('10')
  const out=p.locator('output[aria-label="公式试算结果"]');assert.ok(Math.abs(Number(await out.textContent())-25*Math.PI)<1e-10)
  await btn(p,'保存公式').click();await btn(p,'编辑公式').waitFor()
  let data=await saved(p);assert.equal(data.history.length,0);assert.deepEqual(Object.keys(data.formulas[0]).sort(),['angle','expression','id','name']);assert.equal(data.formulas.length,1)
  await out.scrollIntoViewIfNeeded();await shot(p,'narrow')
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await entry(p);await drawer(p);await p.getByText('尚无记录。',{exact:true}).waitFor();await btn(p,'我的公式').click()
  await p.getByLabel('搜索我的公式').fill('不存在');await p.getByText('没有匹配的公式。').waitFor()
  await p.getByLabel('搜索我的公式').fill('面积');await btn(p,'圆截面积 DEG').click()
  assert.equal(await p.getByLabel('变量 d',{exact:true}).inputValue(),'');await p.getByLabel('变量 d',{exact:true}).fill('10')
  assert.ok(Math.abs(Number(await out.textContent())-25*Math.PI)<1e-10)
  await btn(p,'RAD · 弧度').click();await p.getByText(/与计算器的 RAD 不同/).waitFor()
  await p.setViewportSize({width:1440,height:900});await out.scrollIntoViewIfNeeded();await shot(p,'desktop')
  await btn(p,'新建公式').click();await title.fill(' 圆截面积 ');await expr.fill('2+1')
  await btn(p,'保存公式').click();await p.getByRole('alert').filter({hasText:'同名'}).waitFor();assert.equal((await saved(p)).formulas.length,1)
  await p.getByRole('alert').scrollIntoViewIfNeeded();await shot(p,'error')
  await btn(p,'取消编辑').click();await btn(p,'编辑公式').click();await title.fill('圆面积');await btn(p,'保存公式').click();await btn(p,'编辑公式').waitFor()
  assert.equal((await saved(p)).formulas[0].name,'圆面积')
  await btn(p,'删除公式').click();await p.waitForFunction(k=>JSON.parse(localStorage.getItem(k)).formulas.length===0,key)
})
test('明确开启后才记录、上限、单条代回/收藏/复制、关闭保留或清除、配额失败不报成功',{timeout:150000},async t=>{
  const {page:p}=await profile(t,1000,false);p.on('dialog',d=>d.accept())
  await p.addInitScript(()=>{Object.defineProperty(navigator,'clipboard',{value:{writeText:async v=>{window.__copied=v}}})})
  await entry(p);await calc(p,'2+3');await drawer(p);await p.getByLabel('跨会话保存计算历史').click()
  await p.waitForFunction(k=>JSON.parse(localStorage.getItem(k))?.enabled,key)
  assert.equal((await saved(p)).history.length,0)
  await p.getByLabel('跨会话历史上限').fill('1');await btn(p,'应用上限').click()
  await p.waitForFunction(k=>JSON.parse(localStorage.getItem(k)).limit===1,key)
  await calc(p,'12-2');await calc(p,'15+5')
  await p.waitForFunction(k=>JSON.parse(localStorage.getItem(k)).history[0]?.expression==='15+5',key);assert.equal((await saved(p)).history.length,1)
  await entry(p);await drawer(p);const row=p.locator('.lab-history li').filter({hasText:'15+5'});await row.getByRole('button',{name:/15\+5 = 20/}).click()
  assert.equal(await p.getByLabel('表达式',{exact:true}).inputValue(),'15+5')
  await btn(row,'复制此结果').click();assert.equal(await p.evaluate(()=>window.__copied),'20')
  await btn(row,'收藏为公式').click();assert.equal(await p.getByLabel('公式表达式').inputValue(),'15+5')
  await p.getByLabel('公式名称').fill('未写入');await p.evaluate(k=>{
    const original=Storage.prototype.setItem;Storage.prototype.setItem=function(name,value){if(name===k)throw new DOMException('full','QuotaExceededError');original.call(this,name,value)}
  },key);await btn(p,'保存公式').click();await p.getByRole('alert').filter({hasText:'未将此次更改保存'}).waitFor();assert.equal((await saved(p)).formulas.length,0)
  await entry(p);await drawer(p);await p.getByLabel('跨会话保存计算历史').click();await btn(p,'关闭，保留本机副本').click()
  await p.waitForFunction(k=>JSON.parse(localStorage.getItem(k))?.enabled===false,key)
  await calc(p,'8811+12');assert.equal((await saved(p)).history[0].expression,'15+5')
  await entry(p);await drawer(p);await p.getByText('尚无记录。').waitFor()
  await p.getByLabel('跨会话保存计算历史').click();await p.locator('.lab-history li').filter({hasText:'15+5'}).waitFor()
  await btn(p,'删除此记录').click();await p.waitForFunction(k=>JSON.parse(localStorage.getItem(k)).history.length===0,key)
  await calc(p,'2*3');await p.locator('.lab-history li').filter({hasText:'2*3'}).waitFor()
  await p.getByLabel('跨会话保存计算历史').click();await btn(p,'关闭并清除历史').click()
  await p.waitForFunction(k=>{const b=JSON.parse(localStorage.getItem(k));return !b.enabled&&!b.history.length},key)
  await p.locator('summary').filter({hasText:'本机数据说明与清除'}).click();await btn(p,'清除全部计算器存储').click()
  await p.waitForFunction(k=>localStorage.getItem(k)===null,key)
})
