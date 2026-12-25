// #31: offline built application with synthetic data. Clock/notification permission
// stubs below test browser integration, not real OS delivery or lock-screen appearance.
import assert from 'node:assert/strict'
import {before,test} from 'node:test'
import {mkdir} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {build} from 'vite'
import {profile,origin} from './browserProfile.mjs'
import {fixturePage} from './reminderFixture.mjs'

const btn=(p,name)=>p.getByRole('button',{name,exact:true})
const field=(p,name)=>p.getByLabel(name,{exact:true})
const bell=p=>p.getByRole('button',{name:/^通知中心(?:[，,（(]|$)/})
const panel=p=>p.getByRole('dialog',{name:'通知中心',exact:true})
const card=p=>p.getByRole('region',{name:'截止提醒',exact:true})
const create=p=>p.getByRole('dialog',{name:'添加任务',exact:true})
const detail=p=>p.getByRole('dialog',{name:'任务详情',exact:true})
const hidden=e=>e.waitFor({state:'hidden'})
const shot=async(p,name)=>{
  const dir=process.env.ORBIT_REMINDER_SCREENSHOTS;if(!dir)return
  await mkdir(dir,{recursive:true});await p.evaluate(()=>document.fonts.ready)
  for(const ext of ['png','jpg'])await p.screenshot({path:join(dir,name+'.'+ext),animations:'disabled',...(ext==='jpg'?{quality:82}:{})})
}
async function noOverlap(card,action){
  const [a,b]=await Promise.all([card.boundingBox(),action.boundingBox()]);assert.ok(a&&b)
  assert.ok(a.x+a.width<=b.x || b.x+b.width<=a.x || a.y+a.height<=b.y || b.y+b.height<=a.y,'card does not cover primary controls')
}
let bundle
before(async()=>{
  const output=await build({configFile:false,logLevel:'error',build:{write:false,
    lib:{entry:resolve('src/tasks/taskService.ts'),name:'reminderQa',formats:['iife']}}})
  bundle=(Array.isArray(output)?output[0]:output).output.find(e=>e.type==='chunk').code
})
const base={title:'提交设计报告',notes:'仅本地保存的合成备注',dueDate:'2030-05-06',dueTime:'20:00',
  priority:'medium',reminder:{kind:'minutes',minutes:60}}
const setTime=(p,hhmm)=>p.clock.setFixedTime(new Date('2030-05-06T'+hhmm+':00'))
const wake=p=>p.evaluate(()=>window.dispatchEvent(new Event('pageshow')))
async function jump(p,at){await setTime(p,at);await wake(p)}
async function rows(p){
  return p.evaluate(async()=>{
    const req=q=>new Promise((r,j)=>{q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error)})
    const db=await req(indexedDB.open('orbit.workspace'))
    try{const tx=db.transaction(['tasks','recurringSeries','reminderEvents'])
      const [tasks,series,events]=await Promise.all(['tasks','recurringSeries','reminderEvents'].map(n=>req(tx.objectStore(n).getAll())))
      return {tasks,series,events,version:db.version}
    }finally{db.close()}
  })
}
async function setup(t,drafts=[],width=1440){
  const data=await profile(t,width,false),p=data.page
  await p.setViewportSize({width,height:width<600?710:900})
  await p.emulateMedia({colorScheme:'light',reducedMotion:'reduce'});await setTime(p,'18:30')
  await fixturePage(p);await p.addScriptTag({content:bundle})
  for(const d of drafts)await p.evaluate(d=>reminderQa.taskService.create(d),d)
  return data
}
async function start(p,module='tasks'){
  await p.goto(origin)
  await p.locator('.module-card[data-module='+module+']').click({timeout:45000})
  await (module==='tasks'?p.locator('.task-heading button:not(:disabled)').first():btn(p,'备份与恢复')).waitFor()
}
const note=p=>btn(p,'查看任务')
async function openCenter(p){await bell(p).click();await panel(p).waitFor();return panel(p)}
async function setReminderUI(p,d,title,time='20:00'){
  await field(d,'新任务标题').fill(title);await d.getByRole('button',{name:/^截止提醒：/}).click()
  assert.equal(await field(d,'新任务截止日期').evaluate(e=>e===document.activeElement),true)
  await field(d,'新任务截止日期').fill(base.dueDate)
  if(time)await field(d,'新任务截止时间').fill(time)
  if(!await field(d,'提醒方式').isVisible())await d.getByRole('button',{name:/^截止提醒：/}).click()
  const select=field(d,'提醒方式')
  await select.selectOption(time?'60':'today')
  assert.match(await d.innerText(),/预计提醒/)
}

test('真实表单选择与取消：预览同规则、逾期变更须确认、清除时间/日期不残留',async t=>{
  const {page:p}=await setup(t);await start(p)
  await btn(p.locator('.task-heading'),'添加任务').click()
  const d=create(p);await setReminderUI(p,d,base.title)
  await shot(p,'31-reminder-settings')
  await btn(d,'创建任务').click();await hidden(d)
  const [saved]=(await rows(p)).tasks
  assert.deepEqual(saved.reminder,base.reminder)
  await btn(p,saved.title).click()
  const ed=detail(p);await field(ed,'任务标题').waitFor();await ed.getByRole('button',{name:/^截止提醒：/}).click()
  const date=ed.locator('input[type=date]').first(),time=ed.locator('input[type=time]').first()
  await time.fill('')
  const sel=field(ed,'提醒方式');if(!await sel.isVisible())await ed.getByRole('button',{name:/^截止提醒：/}).click()
  assert.equal(await sel.inputValue(),'off');await sel.selectOption('before')
  await date.fill('');assert.equal((await rows(p)).tasks[0].dueTime,'20:00')
  // The entire edit is abandoned: stored trigger and original task remain identical.
  p.once('dialog',d=>d.accept());await p.keyboard.press('Escape')
  await hidden(ed);assert.deepEqual((await rows(p)).tasks,[saved])
  await jump(p,'19:30');await btn(p.locator('.task-heading'),'添加任务').click()
  await setReminderUI(p,d,'过去的触发点');p.once('dialog',x=>x.dismiss())
  await btn(d,'创建任务').click();await d.waitFor();assert.equal((await rows(p)).tasks.length,1)
  p.once('dialog',x=>x.accept());await btn(d,'创建任务').click();await hidden(d)
  assert.equal((await rows(p)).tasks.length,2)
})
test('在资料库提醒、保持焦点、稍后持久化，关掉所有应用页后逾期补查一次',async t=>{
  const {page:p,tab}=await setup(t,[base]);await start(p,'knowledge')
  const f=p.getByLabel('搜索资料');await f.fill('查找我的资料');await f.focus()
  await jump(p,'19:00');await card(p).waitFor();assert.match(await card(p).innerText(),/提交设计报告/);await noOverlap(card(p),btn(p,'备份与恢复'))
  assert.ok(await f.evaluate(e=>e===document.activeElement));await shot(p,'31-single-in-library')
  await btn(card(p),'10 分钟后提醒').click();await hidden(card(p))
  const c=await openCenter(p);await btn(c,'稍后提醒').click()
  assert.match(await c.innerText(),/19:10/);assert.equal((await rows(p)).tasks[0].dueTime,'20:00')
  await p.close()
  const resumed=await tab({enterApp:false});await setTime(resumed,'20:15');await resumed.goto(origin)
  await card(resumed).waitFor();assert.match(await card(resumed).innerText(),/逾期/)
  await btn(card(resumed),'收起提醒').click();await hidden(card(resumed));await resumed.reload();await bell(resumed).waitFor()
  const center=await openCenter(resumed);assert.match(await center.innerText(),/提交设计报告/)
  assert.equal((await rows(resumed)).events.length,1)
  await note(center).click()
  assert.equal(await field(detail(resumed),'任务标题').inputValue(),base.title)
  await hidden(panel(resumed));await btn(resumed,'通知中心').waitFor();assert.equal((await rows(resumed)).events[0].status,'read')
})
test('多条汇总、原生模态内不遮挡、收起仍未读、窄屏长标题不撑宽，全部已读不改任务',async t=>{
  const {page:p}=await setup(t,[base,{...base,title:'核对设计稿与长标题'.repeat(14)}],320)
  await p.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'});await start(p)
  await btn(p.locator('.task-heading'),'添加任务').click()
  const d=create(p);await jump(p,'20:15');await p.waitForFunction(()=>/2.*未读/.test(document.querySelector('header [aria-label^="通知中心"]')?.getAttribute('aria-label')??''))
  assert.equal(await card(p).isVisible(),false)
  await btn(d,'取消').click();await hidden(d);await card(p).waitFor()
  assert.match(await card(p).innerText(),/2\s*项/);assert.equal(await card(p).count(),1);await noOverlap(card(p),btn(p.locator('.task-heading'),'添加任务'))
  await shot(p,'31-summary-narrow');await btn(card(p),'打开通知中心').click()
  const c=panel(p);await c.waitFor();assert.equal(await note(c).count(),2)
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
  await shot(p,'31-center-narrow-dark')
  await btn(c,'全部已读').click();await btn(c,'已读').click();await c.getByText(base.title,{exact:true}).waitFor()
  assert.ok((await rows(p)).tasks.every(x=>x.completedAt===null))
  await p.keyboard.press('Escape');await hidden(c);assert.ok(await bell(p).evaluate(e=>e===document.activeElement))
})
test('两标签页同时唤醒只展示一张卡；同步角标，悬停与键盘暂停超时，未读待处理保留',async t=>{
  const {page:p,tab}=await setup(t,[base]);const b=await tab({enterApp:false});for(const x of [p,b])await x.clock.install({time:new Date('2030-05-06T18:30:00')});await setTime(b,'18:30')
  await start(p,'knowledge');await start(b,'knowledge');await b.bringToFront()
  await Promise.all([setTime(p,'19:00'),setTime(b,'19:00')]);await Promise.all([wake(p),wake(b)])
  const winner=await Promise.any([p,b].map(async page=>{await card(page).waitFor();return page}))
  const c=card(winner);await c.hover()
  const other=winner===b?p:b;await other.getByRole('button',{name:/通知中心.*1.*未读/}).waitFor()
  assert.equal(await card(other).isVisible(),false);assert.equal((await rows(p)).events.length,1)
  // Fast-forward browser timers without sleeping 10 seconds for each protected state.

  await winner.clock.fastForward(11000);await c.waitFor()
  const control=btn(c,'查看任务');await control.focus();await winner.mouse.move(10,10)
  await winner.clock.fastForward(11000);await c.waitFor()
  await bell(winner).focus();await winner.clock.fastForward(11000);await hidden(c)
  const center=await openCenter(winner);await center.getByText(base.title,{exact:true}).waitFor()
  await btn(center,'全部已读').click();await other.getByRole('button',{name:'通知中心',exact:true}).waitFor()
})
test('查看任务按稳定 ID 处理同名和筛选；拒绝离开保留原草稿与未读',async t=>{
  const a={...base,priority:'low',notes:'唯一目标备注'}
  const {page:p}=await setup(t,[{...base,reminder:null,priority:'high',notes:'非目标'},a])
  await start(p);await field(p,'筛选优先级').selectOption('high')
  await btn(p,base.title).click();const ed=detail(p);await field(ed,'备注').fill('尚未保存的输入')
  await jump(p,'19:00');await bell(p).waitFor()
  await p.getByRole('button',{name:/通知中心.*1.*未读/}).waitFor()
  const c=await openCenter(p);await p.keyboard.press('Escape');await hidden(c);assert.equal(await field(ed,'备注').inputValue(),'尚未保存的输入');await openCenter(p);p.once('dialog',d=>d.dismiss());await note(c).click()
  assert.equal(await field(ed,'备注').inputValue(),'尚未保存的输入')
  await p.getByRole('button',{name:/通知中心.*1.*未读/}).waitFor()
  if(!await c.isVisible())await openCenter(p)
  p.once('dialog',d=>d.accept());await note(c).click();await hidden(c)
  await field(ed,'备注').and(p.locator('textarea')).waitFor()
  assert.equal(await field(ed,'备注').inputValue(),'唯一目标备注')
  const target=(await rows(p)).tasks.find(x=>x.notes==='唯一目标备注')
  assert.equal(await ed.getAttribute('data-detail-task-id'),target.id)
  assert.equal(await field(ed,'任务标题').evaluate(el=>el===document.activeElement),true)
})
test('系统通知真实权限 grant/deny 与 API 缺失：均需显式启用，可拒绝、撤权，站内仍可查',async t=>{
  const {page:p,context}=await setup(t,[base]);await start(p,'knowledge');const c=await openCenter(p)
  await c.locator('summary').click()
  const cdp=await context.newCDPSession(p)
  const {targetInfo}=await cdp.send('Target.getTargetInfo')
  const perm=setting=>cdp.send('Browser.setPermission',{permission:{name:'notifications'},setting,origin,browserContextId:targetInfo.browserContextId})
  await perm('granted');await p.evaluate(()=>window.dispatchEvent(new Event('focus')))
  const actual=await p.evaluate(async()=>({permission:(await navigator.permissions.query({name:'notifications'})).state,effective:Notification.permission}))
  assert.equal(actual.permission,'granted')
  if(actual.effective==='granted'){
    await btn(c,'开启系统通知').click();await btn(c,'关闭系统通知').waitFor()
  }else{
    // Headless Chromium can expose a granted Permissions API but a denied native
    // Notification.permission: the UI must honor that denial, not claim delivery.
    assert.equal(actual.effective,'denied');await c.getByText(/浏览器已禁止通知/).waitFor()
  }
  t.diagnostic('native grant: '+JSON.stringify(actual))
  assert.ok(await c.getByLabel('在系统通知中隐藏任务标题').isChecked())
  await perm('denied');assert.equal(await p.evaluate(async()=>(await navigator.permissions.query({name:'notifications'})).state),'denied');await p.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await c.getByText(/浏览器已禁止通知/).waitFor()
  assert.equal(await btn(c,'开启系统通知').count(),0)
  await p.addInitScript(()=>Object.defineProperty(window,'Notification',{configurable:true,value:undefined}))
  await p.reload();const unsupported=await openCenter(p);await unsupported.locator('summary').click()
  await unsupported.getByText(/不支持安全的后台通知/).waitFor();await p.keyboard.press('Escape')
  await jump(p,'19:00');await card(p).waitFor();await btn(card(p),'收起提醒').click()
  assert.ok((await rows(p)).events.length===1)
})
test('系统送达尝试（模拟后台及平台 API）：不泄露备注或子项，调用异常回退，前台不重复提示',async t=>{
  const {page:p}=await setup(t,[base,{...base,title:'核对评定材料',dueTime:'21:00'}])
  await p.addInitScript(()=>{
    window.qaNotificationCalls=[];window.qaPromptCount=0
    window.qaForeground=true
    Object.defineProperty(document,'hidden',{configurable:true,get:()=>!window.qaForeground})
    Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>window.qaForeground?'visible':'hidden'})
    Object.defineProperty(document,'hasFocus',{configurable:true,value:()=>window.qaForeground})
    window.Notification=class {
      static permission='default'
      static async requestPermission(){window.qaPromptCount++;return this.permission='granted'}
      constructor(title,options){window.qaNotificationCalls.push({title,options});if(window.qaFail)throw Error('Synthetic unsupported desktop notification')}
      close(){}
    }
  })
  await start(p,'knowledge');let c=await openCenter(p);await c.locator('summary').click()
  assert.equal(await p.evaluate(()=>window.qaPromptCount),0);await btn(c,'开启系统通知').click()
  await btn(c,'关闭系统通知').waitFor();await p.keyboard.press('Escape')
  const foreground=async active=>p.evaluate(active=>{window.qaForeground=active;document.dispatchEvent(new Event('visibilitychange'))},active)
  await foreground(false);await jump(p,'19:00');await p.waitForFunction(()=>window.qaNotificationCalls.length===1)
  const calls=await p.evaluate(()=>window.qaNotificationCalls);assert.doesNotMatch(JSON.stringify(calls),/提交设计报告|仅本地保存/)
  assert.equal((await rows(p)).events.length,1)
  await p.evaluate(()=>{window.qaFail=true});await jump(p,'20:00')
  await p.waitForFunction(()=>window.qaNotificationCalls.length===2)
  await foreground(true);await card(p).waitFor();assert.match(await card(p).innerText(),/核对评定材料/)
  await wake(p);assert.equal(await p.evaluate(()=>window.qaNotificationCalls.length),2)
  c=await openCenter(p);assert.equal(await note(c).count(),2)
  await c.locator('summary').click();await btn(c,'关闭系统通知').waitFor()
  await p.evaluate(()=>{Notification.permission='denied';window.dispatchEvent(new Event('focus'))})
  await c.getByText(/浏览器已禁止通知/).waitFor();assert.equal(await p.evaluate(()=>window.qaPromptCount),1)
  // Explicit rejection of a fresh request, with no subsequent automatic retry.
  await p.evaluate(()=>{Notification.permission='default';Notification.requestPermission=async()=>{window.qaPromptCount++;return Notification.permission='denied'};window.dispatchEvent(new Event('focus'))})
  await btn(c,'开启系统通知').click();await c.getByText(/浏览器已禁止通知/).waitFor()
  await wake(p);assert.equal(await p.evaluate(()=>window.qaPromptCount),2)

})
test('周期专用入口和编辑范围：仅本次不改模板，本次及以后独立计算下一期提醒',async t=>{
  const {page:p}=await setup(t);await start(p)
  await btn(p,'周期任务').click();await btn(p.locator('.task-heading'),'添加周期任务').click()
  const d=p.getByRole('dialog',{name:'添加周期任务',exact:true})
  await field(d,'新任务标题').fill('整理实验记录');await field(d,'新任务截止日期').fill(base.dueDate);await field(d,'新任务截止时间').fill('20:00')
  await d.getByRole('button',{name:/^截止提醒：/}).click();await field(d,'提醒方式').selectOption('60')
  await btn(d,'创建周期任务').click();await hidden(d);await btn(p,'待办').click();await btn(p,'整理实验记录').click()
  const ed=detail(p);await ed.getByRole('button',{name:/^截止提醒：/}).click();await field(ed,'提醒方式').selectOption('10')
  await btn(ed,'保存').click();await hidden(ed);let db=await rows(p)
  assert.deepEqual(db.tasks[0].reminder,{kind:'minutes',minutes:10});assert.deepEqual(db.series[0].template.reminder,base.reminder)
  await btn(p,'整理实验记录').click();await field(ed,'编辑范围').selectOption('future')
  const sel=field(ed,'提醒方式');if(!await sel.isVisible())await ed.getByRole('button',{name:/^截止提醒：/}).click()
  await sel.selectOption('0');await btn(ed,'保存').click()
  const ok=btn(ed,'确认应用新规则');if(await ok.isVisible())await ok.click()
  await hidden(ed);db=await rows(p)
  assert.deepEqual(db.series[0].template.reminder,{kind:'minutes',minutes:0})
  await btn(p,'整理实验记录').click();await btn(ed,'跳过本次').click();await hidden(ed);db=await rows(p)
  const next=db.tasks.find(r=>!r.skippedAt);assert.ok(next);assert.equal(next.dueDate,'2030-05-07');assert.deepEqual(next.reminder,db.series[0].template.reminder)
  assert.equal(db.events.length,0)
})
test('旧 v3 已有任务原位升级：子项/历史数据无改写、不为旧任务开启提醒',async t=>{
  const {page:p}=await profile(t,1280,false);await fixturePage(p)
  const old=await p.evaluate(async()=>{
    const rows=Array.from({length:36},(_,i)=>({id:'old-'+i,title:'本地合成旧任务 '+i,notes:'示例',dueDate:'2020-01-01',dueTime:'10:00',priority:'medium',completedAt:null,deletedAt:null,createdAt:15,updatedAt:20,revision:1,projectId:null,subtasks:[{id:'s',title:'旧子项',completedAt:19}]}))
    const q=indexedDB.open('orbit.workspace',30);q.onupgradeneeded=()=>{
      const a=q.result.createObjectStore('tasks',{keyPath:'id'});a.createIndex('occurrenceKey','occurrenceKey',{unique:true});a.createIndex('seriesId','seriesId');q.result.createObjectStore('recurringSeries',{keyPath:'id'});rows.forEach(x=>a.put(x))}
    await new Promise((r,j)=>{q.onsuccess=()=>{q.result.close();r()};q.onerror=()=>j(q.error)})
    return rows.sort((a,b)=>a.id<b.id?-1:1)
  })
  await start(p);await bell(p).waitFor();const db=await rows(p)
  assert.equal(db.version,40);assert.deepEqual(db.tasks,old);assert.deepEqual(db.events,[])
  assert.equal(await card(p).count(),0)
})
test('不发模拟唤醒：最近触发点单次定时，截止前一秒不提醒，稍后可撤销且不重复弹卡',async t=>{
  const {page:p}=await profile(t,1440,false)
  await fixturePage(p);await p.addScriptTag({content:bundle});await p.evaluate(d=>reminderQa.taskService.create(d),base)
  // Only offset the wall-clock date, not browser timers, RAF or Dexie. This tests
  // the actual shell timer callback, with no pageshow/visibility/focus injection.
  await p.addInitScript(()=>{
    const RealDate=Date, offset=new RealDate('2030-05-06T18:59:38').valueOf()-RealDate.now()
    const now=()=>RealDate.now()+offset, due=new RealDate('2030-05-06T19:00:00').valueOf()
    window.Date=new Proxy(RealDate,{get:(t,k)=>k==='now'?now:Reflect.get(t,k),construct:(t,a)=>Reflect.construct(t,a.length?a:[now()]),apply:()=>new RealDate(now()).toString()})
    window.qaTimer={due}
    const schedule=window.setTimeout.bind(window)
    window.setTimeout=function(fn,ms,...args){
      if(typeof fn==='function' && ms>1000 && Math.abs(now()+ms-due)<25){
        window.qaTimer.armedAt=now()
        return schedule((...xs)=>{window.qaTimer.firedAt=now();return fn(...xs)},ms,...args)
      }
      return schedule(fn,ms,...args)
    }
    schedule(()=>{window.qaTimer.before={at:now(),card:!!document.querySelector('.reminder-float')}},due-now()-1000)
  })
  await start(p,'knowledge')
  await card(p).waitFor({timeout:45000})
  const clock=await p.evaluate(()=>window.qaTimer)
  assert.ok(clock.armedAt<clock.due);assert.ok(clock.firedAt>=clock.due-1)
  assert.ok(clock.before.at<clock.due);assert.equal(clock.before.card,false)
  t.diagnostic('native timer '+JSON.stringify(clock))
  await btn(card(p),'10 分钟后提醒').click();await hidden(card(p))
  await btn(p,'撤销稍后').click()
  await p.getByRole('button',{name:/通知中心.*1.*未读/}).waitFor()
  const center=await openCenter(p);await center.getByText(base.title,{exact:true}).waitFor()
  await btn(center,'标为已读').click();await btn(center,'已读').click();await center.getByText(base.title,{exact:true}).waitFor()
  assert.equal((await rows(p)).tasks[0].dueTime,'20:00')
})

test('普通和周期入口连续创建：旧提醒原样保存，新草稿只有一个日期和提醒控件且默认关闭',async t=>{
  const {page:p}=await setup(t);await start(p)
  for(const series of [false,true]){
    if(series)await btn(p,'周期任务').click()
    const name=series?'添加周期任务':'添加任务'
    await btn(p.locator('.task-heading'),name).click();const d=p.getByRole('dialog',{name,exact:true})
    for(let i=0;i<2;i++){
      const title=series?'合成周期计划 '+i:'合成一次性计划 '+i
      await field(d,'新任务标题').fill(title)
      const date=field(d,'新任务截止日期'),toggle=d.getByRole('button',{name:/^截止提醒：/})
      assert.equal(await date.count(),1);assert.equal(await toggle.count(),1)
      await date.fill('2030-05-08');await field(d,'新任务截止时间').fill('20:00')
      await toggle.click();const mode=field(d,'提醒方式');assert.equal(await mode.inputValue(),'off')
      await mode.selectOption('60');await btn(d,'创建并继续').click()
      await field(d,'新任务标题').and(p.locator(':focus')).waitFor()
      assert.equal(await field(d,'新任务标题').inputValue(),'');assert.equal(await date.count(),1);assert.equal(await toggle.count(),1)
      assert.equal(await date.inputValue(),series?base.dueDate:'')
      assert.equal(await field(d,'新任务截止时间').inputValue(),'')
      assert.equal(await field(d,'提醒方式').isVisible(),false)
      const db=await rows(p),saved=db.tasks.find(row=>row.title===title)
      assert.deepEqual(saved.reminder,base.reminder)
    }
    await btn(d,'取消').click();await hidden(d)
  }
})
