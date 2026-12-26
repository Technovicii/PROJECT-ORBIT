import {test,before} from 'node:test'
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {build} from 'vite'
import {profile} from './browserProfile.mjs'
import {fixturePage} from './reminderFixture.mjs'
import {button,create,enableViewFault,drag,pose,readRows,start,surface} from './canvasBrowserHelpers.mjs'
let helper
before(async()=>{
  const out=await build({configFile:false,logLevel:'error',build:{write:false,lib:{entry:resolve('src/tasks/taskService.ts'),name:'qaCanvasReminder',formats:['iife']}}})
  helper=(Array.isArray(out)?out[0]:out).output.find(f=>f.type==='chunk').code
})
test('工作台的查看任务也受画布离开保护；保留当前位置和未读，重试后按稳定 ID 打开',async t=>{
  const {page:p}=await profile(t,1440,false)
  await p.clock.setFixedTime(new Date('2030-05-06T17:10:00'));await fixturePage(p);await p.addScriptTag({content:helper})
  await p.evaluate(()=>qaCanvasReminder.taskService.create({title:'校核概念图',notes:'仅用于验收',dueDate:'2030-05-06',dueTime:'19:00',priority:'medium',reminder:{kind:'minutes',minutes:60}}))
  await start(p);await create(p,'通知跳转实验');await enableViewFault(p,true);await drag(p,88,23,'middle')
  const draft=await pose(p);await button(p,'重试保存').waitFor()
  await p.clock.setFixedTime(new Date('2030-05-06T18:05:00'));await p.evaluate(()=>window.dispatchEvent(new Event('pageshow')))
  const bell=p.getByRole('button',{name:/^通知中心.*未读/});await bell.waitFor();await bell.click()
  const center=p.getByRole('dialog',{name:'通知中心',exact:true});const answer=async d=>d.dismiss()
  p.on('dialog',answer);await button(center,'查看任务').click()
  await surface(p).waitFor();assert.equal(await p.locator('.task-heading').count(),0);await bell.waitFor()
  if(await center.isVisible())await p.keyboard.press('Escape')
  p.off('dialog',answer);await enableViewFault(p,false);await button(p,'重试保存').click()
  await p.getByText('已保存',{exact:true}).first().waitFor();assert.equal((await readRows(p)).views[0].cx,draft.cx)
  await bell.click();await button(center,'查看任务').click()
  const detail=p.getByRole('dialog',{name:'任务详情',exact:true});await detail.waitFor()
  assert.equal(await detail.getByLabel('任务标题',{exact:true}).inputValue(),'校核概念图')
  await button(p,'通知中心').waitFor()
})
