// Real multi-tab IndexedDB transactions through production service, synthetic
// fixtures only. Explicit clock inputs; this is not an OS notification test.
import assert from 'node:assert/strict'
import { before, test } from 'node:test'
import { resolve } from 'node:path'
import { build } from 'vite'
import { origin, profile } from './browserProfile.mjs'
let bundles
before(async()=>{
  bundles=await Promise.all([['taskService','taskOps'],['reminderService','alerts']].map(async([file,name])=>{
    const out=await build({configFile:false,logLevel:'error',build:{write:false,
      lib:{entry:resolve('src/tasks/'+file+'.ts'),formats:['iife'],name}}})
    return (Array.isArray(out)?out[0]:out).output.find(c=>c.type==='chunk').code
  }))
})
const row = (title, extra={})=>({title,priority:'medium',dueDate:'2030-05-01',dueTime:'20:00',
  notes:'',reminder:{kind:'minutes',minutes:60},...extra})
const op=(p,method,...args)=>p.evaluate(([method,args])=>taskOps.taskService[method](...args),[method,args])
const act=(p,method,...args)=>p.evaluate(([method,args])=>alerts[method](...args),[method,args])
async function load(p) {
  // A blank same-origin document keeps autonomous shell timers out of these
  // deterministic service tests. The separate UI tests run the actual shell.
  await p.route(origin+'/**',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><title>提醒事务验收</title>'}))
  await p.goto(origin)
  for(const content of bundles) await p.addScriptTag({content})
}
const snapshot=p=>p.evaluate(()=>new Promise((ok,no)=>{
  const stop=alerts.watchReminders(value=>{stop();ok(value)},no)
}))
const seriesFor=(p,t)=>p.evaluate(id=>new Promise((ok,no)=>{
  const stop=taskOps.taskService.watchWorkspace(s=>{stop();ok(s.series.find(x=>x.id===id))},no)
}),t.seriesId)
const daily={kind:'daily',interval:1,endDate:null}

test('双页同到点只领一次；改标题、稍后竞争、取消、刷新补查及旧轮次拒绝',async t=>{
  const {page:p,tab}=await profile(t,1100,false),q=await tab({enterApp:false})
  for(const page of [p,q])await load(page)
  const at=await p.evaluate(()=>new Date('2030-05-01T19:00:00').valueOf())
  for(const page of [p,q])await page.clock.setFixedTime(at)
  const task=await op(p,'create',row('合成同名'))
  await Promise.all([p,q].map(page=>act(page,'reconcileReminders',at)))
  const both=(await Promise.all([p,q].map(page=>act(page,'claimReminders',at)))).flat()
  assert.equal(both.length,1);const [ev]=both
  assert.equal(ev.taskId,task.id);assert.equal(ev.triggerAt,at)
  const renamed=await op(p,'update',task.id,task.revision,row('合成改名'))
  assert.equal(task.reminderVersion,renamed.reminderVersion)
  const before=(await snapshot(q)).events[0]
  assert.equal(before.title,'合成改名');assert.equal(before.id,ev.id)
  const results=await Promise.allSettled([p,q].map(page=>act(page,'snoozeReminder',ev,at)))
  assert.deepEqual(results.map(r=>r.status).sort(),['fulfilled','rejected'])
  const snoozed=(await snapshot(p)).events[0]
  assert.equal(snoozed.status,'snoozed');assert.equal(snoozed.snoozeUntil,at+600000)
  await act(q,'cancelSnooze',snoozed,at+1000)
  const restored=(await snapshot(p)).events[0]
  assert.equal(restored.status,'unread');assert.deepEqual(await act(p,'claimReminders',at),[])
  await act(p,'snoozeReminder',restored,at+2000)
  await q.reload();for(const content of bundles)await q.addScriptTag({content})
  const next=at+602000
  assert.deepEqual(await act(q,'claimReminders',next-1),[])
  const [again]=await act(q,'claimReminders',next)
  assert.notEqual(again.id,ev.id);assert.equal(again.round,1);assert.equal(again.triggerAt,next)
  await assert.rejects(()=>act(p,'readReminder',ev))
  await act(q,'readReminder',again)
  assert.equal((await snapshot(p)).events[0].status,'read')
  await act(q,'reconcileReminders',at+31*86400000)
  assert.deepEqual((await snapshot(p)).events,[])
  assert.deepEqual(await act(p,'claimReminders',at+60*86400000),[])
})

test('改期只发新计划；完成/删除/恢复/撤销复核消费记录，关闭提醒不再发',async t=>{
  const {page}=await profile(t,1100,false);await load(page)
  const at=await page.evaluate(()=>new Date('2030-05-01T19:00:00').valueOf())
  await page.clock.setFixedTime(at)
  let task=await op(page,'create',row('改期测试'))
  const [first]=await act(page,'claimReminders',at)
  task=await op(page,'update',task.id,task.revision,row(task.title,{dueTime:'20:30'}))
  assert.ok(task.reminderVersion>1);assert.deepEqual(await act(page,'claimReminders',at),[])
  const [second]=await act(page,'claimReminders',at+1800000)
  assert.notEqual(first.id,second.id);await assert.rejects(()=>act(page,'readReminder',first))
  const done=await op(page,'completeTask',task)
  assert.deepEqual(await act(page,'claimReminders',at+3600000),[])
  task=await op(page,'undoComplete',done.undo)
  assert.deepEqual(await act(page,'claimReminders',at+3600000),[])
  const trash=await op(page,'moveToTrash',task.id,task.revision)
  assert.deepEqual((await snapshot(page)).events,[])
  task=await op(page,'restore',trash.id,trash.revision)
  assert.deepEqual(await act(page,'claimReminders',at+3600000),[])
  await op(page,'update',task.id,task.revision,row(task.title,{reminder:null}))
  assert.deepEqual(await act(page,'claimReminders',at+86400000),[])
})

test('仅本次/以后的规则隔离；周期暂停时退场，新实例不继承已读或稍后',async t=>{
  const {page:p}=await profile(t,1100,false);await load(p)
  const at=await p.evaluate(()=>new Date('2030-05-01T20:00:00').valueOf())
  await p.clock.setFixedTime(at)
  let task=await op(p,'createRecurring',row('周期测试'),daily),serie=await seriesFor(p,task)
  task=await op(p,'updateOccurrence',task,serie,row(task.title,{reminder:{kind:'minutes',minutes:10}}));serie=await seriesFor(p,task)
  const sparse=row('只改系列标题');delete sparse.reminder
  task=await op(p,'updateSeries',task,serie,sparse,daily);serie=await seriesFor(p,task)
  assert.equal(task.reminder.minutes,10);assert.equal(serie.template.reminder.minutes,60)
  const [first]=await act(p,'claimReminders',at)
  await act(p,'snoozeReminder',first,at)
  serie=await op(p,'pause',task,serie);assert.deepEqual(await act(p,'claimReminders',at+600000),[])
  serie=await op(p,'resume',task,serie,'keep')
  assert.deepEqual(await act(p,'claimReminders',at+600000),[])
  const res=await p.evaluate(([t,s,n])=>taskOps.taskService.advance(t,s,'skip',new Date(n)),[task,serie,at])
  assert.notEqual(res.next.id,task.id);assert.equal(res.next.reminder.minutes,60)
  const [future]=await act(p,'claimReminders',at+86400000)
  assert.equal(future.taskId,res.next.id);assert.equal(future.round,0)
  await op(p,'undoAdvance',res.undo)
  assert.deepEqual(await act(p,'claimReminders',at+2*86400000),[])
})

test('已读中心最多 200 条；裁剪后同组 201 个事件不会被另一个标签页再次领取',async t=>{
  const {page:p,tab}=await profile(t,1100,false),q=await tab({enterApp:false})
  await load(p);await load(q)
  const at=await p.evaluate(()=>new Date('2030-05-01T19:00:00').valueOf())
  for(const tab of [p,q])await tab.clock.setFixedTime(at)
  await p.evaluate(async template=>{
    await Promise.all(Array.from({length:201},(_,i)=>taskOps.taskService.create({...template,title:'合成容量 '+i})))
  },row('历史上限'))
  assert.equal((await act(p,'claimReminders',at)).length,201)
  await act(q,'readAllReminders',at)
  await act(q,'reconcileReminders',at)
  const seen=(await snapshot(p)).events
  assert.equal(seen.length,200);assert.ok(seen.every(e=>e.status==='read'))
  assert.deepEqual(await act(p,'claimReminders',at+1000),[])
})
