// Actual offline application. Seeds consist only of example formulas, not private coursework.
import test from 'node:test'
import assert from 'node:assert/strict'
import {origin,profile} from './browserProfile.mjs'

test('示例追加不动原文；逐行角度独立于全局，模式和恢复后含义不变',async t=>{
  const {page}=await profile(t,1440,false)
  const btn=name=>page.getByRole('button',{name,exact:true}),field=name=>page.getByLabel(name,{exact:true})
  const summary=name=>page.locator('summary').filter({hasText:name})
  const ready=()=>page.locator('svg[aria-label="函数绘图区"][data-ready="true"]').waitFor({timeout:30000})
  await page.goto(origin);await page.locator('.module-card[data-module=laboratory]').click();await btn('绘图工作台').click()
  await ready();await field('表达式 1').fill('y=x+sin(x)')
  await summary('使用示例').click();await btn('单位圆').click();await ready()
  assert.equal(await field('表达式 1').inputValue(),'y=x+sin(x)');assert.equal(await field('参数 y 表达式 3').inputValue(),'sin(t)')
  await btn('极坐标').click();await field('表达式 1').fill('r=sin(θ)')
  await field('绘图角度单位').selectOption('RAD');await summary('区间与样式').first().click();await field('本行角度单位 1').selectOption('DEG')
  await field('极角 θ').fill('90');await ready();assert.match(await field('极坐标读数').innerText(),/r = 1\b/)
  await summary('使用示例').click();await btn('心形线').click();assert.equal(await field('表达式 1').inputValue(),'r=sin(θ)')
  assert.equal(await field('表达式 2').inputValue(),'r=1+cos(θ)')
  await btn('二维曲线').click();assert.equal(await field('表达式 1').inputValue(),'y=x+sin(x)');assert.equal(await field('表达式 3').inputValue(),'cos(t)')
  await btn('极坐标').click();await ready();await summary('刷新恢复').click();await btn('暂存当前曲线草稿').click()
  await page.reload();await page.locator('.module-card[data-module=laboratory]').click();await btn('绘图工作台').click();await btn('极坐标').click()
  assert.equal(await field('表达式 1').inputValue(),'')
  await summary('刷新恢复').click();await btn('恢复暂存草稿').click();await ready()
  await summary('区间与样式').first().click()
  assert.equal(await field('本行角度单位 1').inputValue(),'DEG');assert.equal(await field('绘图角度单位').inputValue(),'RAD')
  await field('极角 θ').fill('90');assert.match(await field('极坐标读数').innerText(),/r = 1\b/)
  assert.ok(await page.evaluate(()=>!sessionStorage.getItem('orbit.laboratory.plot.tabDraft.v1.polar')))
  // A scoped clear must erase opted-in snapshots from BOTH plane modes but never other keys.
  await btn('暂存当前曲线草稿').click();await btn('二维曲线').click();await summary('刷新恢复').click();await btn('暂存当前曲线草稿').click()
  await page.evaluate(()=>sessionStorage.setItem('unrelated-test-key','other-tool'))
  page.once('dialog',d=>d.accept());await btn('清空此组').click()
  await page.getByText('已清空此工具组',{exact:true}).waitFor()
  const keys=await page.evaluate(()=>[sessionStorage.getItem('orbit.laboratory.plot.tabDraft.v1.polar'),sessionStorage.getItem('orbit.laboratory.plot.tabDraft.v1.plane'),sessionStorage.getItem('unrelated-test-key')])
  assert.deepEqual(keys,[null,null,'other-tool'])
})
