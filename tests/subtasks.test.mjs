// #27: production task service / React build, native IndexedDB, isolated offline Chromium.
// All task text is synthetic. No real user data or external assets.
import assert from 'node:assert/strict'
import { fixturePage } from './reminderFixture.mjs'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { before, test } from 'node:test'
import { build } from 'vite'
import { origin, profile } from './browserProfile.mjs'

let service
before(async () => {
  const result = await build({ configFile: false, logLevel: 'error', build: {
    write: false, lib: { entry: resolve('src/tasks/taskService.ts'), name: 'checklistQA', formats: ['iife'] },
  } })
  service = (Array.isArray(result) ? result[0] : result).output.find(x => x.type === 'chunk').code
})
const day = '2030-05-06'
const daily = { kind: 'daily', interval: 1, endDate: null }
const draft = (title, subs, extra = {}) => ({ title, priority: 'medium', dueDate: day, dueTime: null,
  notes: '', ...(subs === undefined ? {} : { subtasks: subs }), ...extra })
const original = [{ id: 'first', title: '同名资料' }, { id: 'second', title: '同名资料' }, { id: 'third', title: '汇总演示报告' }]
const instance = (subs) => subs.map(x => ({ ...x, completedAt: null }))
const templateOf = (subs) => subs.map(({ id, title }) => ({ id, title }))
const run = (p, name, ...args) => p.evaluate(([name, args]) => checklistQA.taskService[name](...args), [name, args])
const toggle = async (p,...args) => (await run(p,'setSubtaskCompleted',...args)).task
const load = async p => { await p.goto(origin); await p.addScriptTag({ content: service }) }
const at = (p, row, series, action, confirm = false) => p.evaluate(([r,s,a,c]) =>
  checklistQA.taskService.advance(r,s,a,new Date(2030,4,6,10,0),c), [row,series,action,confirm])
async function snap(p, held = false) {
  return p.evaluate(async held => {
    const req = request => new Promise((yes,no) => {request.onsuccess=()=>yes(request.result);request.onerror=()=>no(request.error)})
    const db = held ? window.checklistHeld : await req(indexedDB.open('orbit.workspace'))
    try {
      const tx = db.transaction([...db.objectStoreNames]); const t=tx.objectStore('tasks')
      return { version:db.version, stores:[...db.objectStoreNames], indexes:[...t.indexNames].map(n=>[n,t.index(n).unique]),
        rows: await req(t.getAll()), series: await req(tx.objectStore('recurringSeries').getAll()) }
    } finally { if(!held) db.close() }
  },held)
}
const latest = async (p,id) => (await snap(p)).rows.find(r=>r.id===id)
const seriesFor = async (p,row) => (await snap(p)).series.find(s=>s.id===row.seriesId)
async function unchanged(p, op) { const before=await snap(p);await assert.rejects(op);assert.deepEqual(await snap(p),before) }
const button = (p,name) => p.getByRole('button',{name,exact:true})
const field = (p,name) => p.getByLabel(name,{exact:true})
const checkbox = (p,name) => p.getByRole('checkbox',{name,exact:true})
const dialog = (p,name) => p.getByRole('dialog',{name,exact:true})
async function tasks(p) {
  await p.goto(origin)
  const card=p.locator('.module-card[data-module=tasks]');await card.waitFor({timeout:45000});await card.click()
  await p.locator('.task-heading button:not(:disabled)').first().waitFor()
}
async function shot(page,name) {
  const dir=process.env.ORBIT_SUBTASK_SCREENSHOTS
  if(!dir)return
  await mkdir(dir,{recursive:true});await page.evaluate(()=>document.fonts.ready)
  for(const format of ['png','jpg'])await page.screenshot({
    path:join(dir,'issue27-'+name+'.'+format),animations:'disabled',...(format==='jpg'?{quality:86}:{})})
}
async function fixed(p) {await p.clock.setFixedTime(await p.evaluate(()=>new Date(2030,4,6,9,10).valueOf()))}
async function theme(p,s) {await p.emulateMedia({colorScheme:s,reducedMotion:'reduce'});await p.waitForFunction(s=>document.documentElement.dataset.theme===s,s)}
const fits = p => p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)
async function seedV2(p, hold=false) {
  return p.evaluate(async hold=>{
    const d={title:'旧版合成',notes:'原位保留',priority:'high',dueDate:'2030-05-06',dueTime:null}
    const ordinary={...d,id:'ordinary',createdAt:100,updatedAt:120,completedAt:null,deletedAt:119,revision:6,projectId:null}
    const s={id:'series',template:{...d},rule:{kind:'daily',interval:1,endDate:null},
      anchorDate:'2030-05-05',cursorDate:'2030-05-06',consumedThrough:'2030-05-05',activeTaskId:'current',status:'active',
      projectId:null,ruleRevision:1,revision:3,createdAt:100,updatedAt:120}
    const cur={...ordinary,id:'current',seriesId:s.id,occurrenceKey:'series:1:2030-05-06',scheduledDate:'2030-05-06',
      scheduledTime:null,ruleRevision:1,deletedAt:null,skippedAt:null}
    const old={...cur,id:'history',dueDate:'2030-05-05',scheduledDate:'2030-05-05',occurrenceKey:'series:1:2030-05-05',completedAt:112}
    const q=indexedDB.open('orbit.workspace',20)
    q.onupgradeneeded=()=>{const a=q.result.createObjectStore('tasks',{keyPath:'id'})
      a.createIndex('occurrenceKey','occurrenceKey',{unique:true});a.createIndex('seriesId','seriesId')
      const b=q.result.createObjectStore('recurringSeries',{keyPath:'id'});[cur,old,ordinary].forEach(r=>a.add(r));b.add(s)}
    const db=await new Promise((r,j)=>{q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error)})
    if(hold)window.checklistHeld=db;else db.close()
  },hold)
}

test('工作区 v2→当前：持有旧连接时不清库；释放后原位升级、旧版不能重新打开',async t=>{
  const {page,tab}=await profile(t,1280,false);await fixturePage(page);await page.addScriptTag({content:service});await seedV2(page,true)
  const before=await snap(page,true),other=await tab({enterApp:false});await fixturePage(other);await other.addScriptTag({content:service})
  await assert.rejects(()=>run(other,'create',draft('被阻塞的写入',original)))
  assert.deepEqual(await snap(page,true),before)
  await page.evaluate(()=>window.checklistHeld.close());await tasks(other)
  assert.deepEqual(await snap(other),{...before,version:40,stores:['recurringSeries','reminderEvents','tasks'],indexes:[['occurrenceKey',true],['reminderVersion',false],['seriesId',false]]})
  assert.deepEqual(before.stores,['recurringSeries','tasks'])
  assert.deepEqual(before.indexes,[['occurrenceKey',true],['seriesId',false]])
  assert.equal(await page.evaluate(()=>new Promise(resolve=>{
    const q=indexedDB.open('orbit.workspace',20);q.onerror=()=>resolve(q.error.name);q.onsuccess=()=>{q.result.close();resolve('opened')}
  })),'VersionError')
})
test('工作区 v2 升级 abort 回滚完整历史与回收站，刷新重试不补写空数组',async t=>{
  const {page}=await profile(t,1280,false);await fixturePage(page);await page.addScriptTag({content:service});await seedV2(page)
  const before=await snap(page)
  await page.evaluate(()=>{const open=IDBFactory.prototype.open;IDBFactory.prototype.open=function(...args) {
    const q=open.apply(this,args)
    if(args[0]==='orbit.workspace'&&args[1]===40)q.addEventListener('upgradeneeded',()=>{window.checklistAborted=true;q.transaction.abort()})
    return q
  }})
  await assert.rejects(()=>run(page,'create',draft('不会留下',original)))
  assert.equal(await page.evaluate(()=>window.checklistAborted),true);assert.deepEqual(await snap(page),before)
  await tasks(page);assert.deepEqual(await snap(page),{...before,version:40,stores:['recurringSeries','reminderEvents','tasks'],indexes:[['occurrenceKey',true],['reminderVersion',false],['seriesId',false]]})
})
test('普通清单：相同标题独立 id；确认前不完成；精确撤销、长期重新打开和回收生命周期',async t=>{
  const {page}=await profile(t,1200,false);await load(page)
  const row=await run(page,'create',draft('按步骤归档',original))
  assert.deepEqual(row.subtasks,instance(original))
  let part=await toggle(page,row,'second',true)
  assert.ok(part.subtasks[1].completedAt);assert.equal(part.completedAt,null)
  part=await run(page,'update',part.id,part.revision,draft('仅改父标题'))
  assert.equal(part.subtasks[1].id,'second');assert.ok(part.subtasks[1].completedAt)
  await unchanged(page,()=>run(page,'completeTask',part))
  await unchanged(page,()=>run(page,'setCompleted',part.id,part.revision,true))
  const done=await run(page,'completeTask',part,true)
  assert.ok(done.task.completedAt);assert.ok(done.task.subtasks.every(s=>s.completedAt))
  assert.equal(done.task.subtasks[1].completedAt,part.subtasks[1].completedAt)
  await unchanged(page,()=>run(page,'setSubtaskCompleted',done.task,'second',false))
  const undone=await run(page,'undoComplete',done.undo)
  assert.equal(undone.completedAt,null);assert.deepEqual(undone.subtasks,part.subtasks)
  await unchanged(page,()=>run(page,'undoComplete',done.undo))
  const again=await run(page,'completeTask',undone,true),reopened=await run(page,'setCompleted',undone.id,again.task.revision,false)
  assert.deepEqual(reopened.subtasks,again.task.subtasks);assert.equal(reopened.completedAt,null)
  await unchanged(page,()=>run(page,'undoComplete',again.undo))
  const removed=await run(page,'moveToTrash',reopened.id,reopened.revision)
  assert.deepEqual(removed.subtasks,reopened.subtasks);await unchanged(page,()=>run(page,'appendSubtask',removed,'回收站禁止追加'))
  const restored=await run(page,'restore',removed.id,removed.revision)
  assert.deepEqual(restored.subtasks,again.task.subtasks)
  const trash=await run(page,'moveToTrash',restored.id,restored.revision);await run(page,'purge',trash.id,trash.revision)
  assert.deepEqual((await snap(page)).rows,[])
})
test('当前实例和模板按 id 匹配：临时覆盖/临时项有确认；旧历史保持，下一实例全部清零',async t=>{
  const {page}=await profile(t,1200,false);await load(page)
  const first=await run(page,'createRecurring',draft('逐期整理',original),daily)
  assert.deepEqual(first.subtasks,instance(original));assert.deepEqual((await seriesFor(page,first)).template.subtasks,original)
  let current=await toggle(page,first,'second',true,await seriesFor(page,first))
  const stamp=current.subtasks[1].completedAt
  const local=[{id:'third',title:'临时修改'},original[1],{id:'local',title:'仅此一次'}]
  current=await run(page,'updateOccurrence',current,await seriesFor(page,current),draft('本次任务',local))
  assert.deepEqual(templateOf(current.subtasks),local);assert.equal(current.subtasks[1].completedAt,stamp)
  const s=await seriesFor(page,current)
  assert.deepEqual(s.template.subtasks,original)
  // Merely changing a parent/rule field must not silently remove instance-only items.
  current=await run(page,'updateSeries',current,s,draft('调整父标题'),daily)
  assert.deepEqual(templateOf(current.subtasks),local);assert.deepEqual((await seriesFor(page,current)).template.subtasks,original)
  const changed=[original[1],{id:'fourth',title:'未来新增'},{id:'third',title:'未来改名'}],series=await seriesFor(page,current)
  await unchanged(page,()=>run(page,'updateSeries',current,series,draft('修改未来清单',changed),daily,false))
  current=await run(page,'updateSeries',current,series,draft('修改未来清单',changed),daily,true)
  assert.deepEqual(templateOf(current.subtasks),changed);assert.equal(current.subtasks[0].completedAt,stamp)
  assert.deepEqual(current.subtasks.slice(1),instance(changed.slice(1)))
  const step=await at(page,current,await seriesFor(page,current),'skip')
  assert.ok(step.task.skippedAt);assert.equal(step.task.completedAt,null);assert.deepEqual(step.task.subtasks,current.subtasks)
  assert.deepEqual(step.next.subtasks,instance(changed));assert.deepEqual(step.series.template.subtasks,changed)
  let checked=await toggle(page,step.next,'fourth',true,step.series)
  await unchanged(page,()=>run(page,'undoAdvance',step.undo))
  await unchanged(page,()=>at(page,checked,step.series,'complete'))
  const currentSeries=await seriesFor(page,checked)
  await unchanged(page,()=>at(page,checked,currentSeries,'complete'))
  const completed=await at(page,checked,currentSeries,'complete',true)
  assert.ok(completed.task.subtasks.every(x=>x.completedAt));assert.deepEqual(completed.next.subtasks,instance(changed))
  const exact=await run(page,'undoAdvance',completed.undo)
  assert.deepEqual(exact.subtasks,checked.subtasks);assert.equal(exact.completedAt,null)
  assert.deepEqual(await latest(page,first.id),step.task)
})
test('普通转换保留实例；模板不携带完成状态；暂停/恢复/结束保留当期；历史副本独立',async t=>{
  const {page}=await profile(t,1200,false);await load(page)
  const r=await run(page,'create',draft('转换示例',original)),part=await toggle(page,r,'first',true)
  const first=await run(page,'convertToRecurring',part,draft(part.title),daily)
  assert.equal(first.id,r.id);assert.deepEqual(first.subtasks,part.subtasks)
  assert.deepEqual((await seriesFor(page,first)).template.subtasks,original)
  const s=await seriesFor(page,first);await run(page,'pause',first,s)
  const paused=await seriesFor(page,first)
  await unchanged(page,()=>run(page,'setSubtaskCompleted',first,'second',true,paused))
  await unchanged(page,()=>run(page,'appendSubtask',first,'禁止追加',paused))
  await run(page,'resume',first,paused,'keep')
  assert.deepEqual((await latest(page,first.id)).subtasks,part.subtasks)
  const step=await at(page,first,await seriesFor(page,first),'skip')
  const copy=await run(page,'create',draft('独立历史副本',templateOf(step.task.subtasks)))
  assert.deepEqual(copy.subtasks,instance(original));assert.ok(!copy.seriesId);assert.deepEqual(await latest(page,first.id),step.task)
  const edit=await toggle(page,step.next,'third',true,step.series), es=await seriesFor(page,edit)
  const trashed=await run(page,'moveToTrash',edit.id,edit.revision,es)
  assert.deepEqual(trashed.subtasks,edit.subtasks)
  const back=await run(page,'restore',edit.id,trashed.revision,await seriesFor(page,trashed))
  await run(page,'end',back,await seriesFor(page,back),'detach')
  const detached=await latest(page,back.id);assert.ok(!detached.seriesId);assert.deepEqual(detached.subtasks,edit.subtasks)
})
test('两页并发修改仅一人成功；过期完成/确认/下一实例撤销不会覆盖；失败注入没有部分提交',async t=>{
  const {page,tab}=await profile(t,1150,false),other=await tab({enterApp:false})
  await Promise.all([load(page),load(other)])
  const first=await run(page,'createRecurring',draft('并发清单',original),daily),s=await seriesFor(page,first)
  const writes=await Promise.allSettled([run(page,'setSubtaskCompleted',first,'first',true,s),run(other,'setSubtaskCompleted',first,'second',true,s)])
  assert.equal(writes.filter(x=>x.status==='rejected').length,1);assert.equal(writes.filter(x=>x.status==='fulfilled').length,1)
  await unchanged(page,()=>at(other,first,s,'complete',true))
  let row=await latest(page,first.id),cs=await seriesFor(page,row)
  assert.equal(row.subtasks.filter(x=>x.completedAt).length,1)
  row=await toggle(other,row,row.subtasks.find(x=>!x.completedAt).id,true,cs);cs=await seriesFor(page,row)
  await page.evaluate(()=>{for(const method of ['add','put','delete']){
    const fn=IDBObjectStore.prototype[method];IDBObjectStore.prototype[method]=function(...a){
      const f=window.subFault
      if(f&&this.transaction.db.name==='orbit.workspace'&&++f.count===2){
        f.fired=true;if(f.kind==='quota')throw new DOMException('synthetic quota','QuotaExceededError');this.transaction.abort()
      }
      return fn.apply(this,a)
    }
  }})
  for(const kind of ['quota','abort']){
    await page.evaluate(kind=>{window.subFault={kind,count:0,fired:false}},kind)
    await unchanged(page,()=>at(page,row,cs,'complete',true))
    assert.ok(await page.evaluate(()=>{const v=window.subFault.fired;delete window.subFault;return v}))
  }
  const completed=await at(other,row,cs,'complete',true)
  assert.deepEqual(completed.next.subtasks,instance(original))
  await toggle(page,completed.next,'first',true,completed.series)
  await unchanged(page,()=>run(other,'undoAdvance',completed.undo))
  await load(other);assert.deepEqual(await snap(other),await snap(page))
})
test('畸形持久化清单明确报错且不被空清单覆盖',async t=>{
  const {page}=await profile(t,1280,false);await load(page)
  const row=await run(page,'create',draft('错误留存演示',original))
  const bad=[
    [{id:'a',title:'重复键甲',completedAt:null},{id:'a',title:'重复键乙',completedAt:null}],
    [{id:'a',title:'时间无效',completedAt:'2020'}],
    '不是数组',
  ]
  for(const subtasks of bad){
    await page.evaluate(async row=>{
      const req=indexedDB.open('orbit.workspace'),db=await new Promise((yes,no)=>{req.onsuccess=()=>yes(req.result);req.onerror=()=>no(req.error)})
      const tx=db.transaction('tasks','readwrite');tx.objectStore('tasks').put(row)
      await new Promise((yes,no)=>{tx.oncomplete=yes;tx.onerror=()=>no(tx.error)});db.close()
    },{...row,subtasks})
    await unchanged(page,()=>run(page,'update',row.id,row.revision,draft('不得覆盖',[])))
    await unchanged(page,()=>run(page,'completeTask',row,true))
  }
  await page.goto(origin);await page.locator('.module-card[data-module=tasks]').click()
  await page.getByRole('alert').filter({hasText:/子任务|清单|异常/}).first().waitFor()
  assert.equal((await latest(page,row.id)).subtasks,'不是数组')
})
const subField=(d,n)=>field(d,'子任务标题 '+n)
async function populate(d, titles){
  await button(d,'添加子任务').click()
  for(const [i,title] of titles.entries()){
    const input=subField(d,i+1);await input.fill(title)
    if(i<titles.length-1)await input.press('Enter')
  }
}

test('创建窗：输入法不把 Enter 当保存；未加入内容、重复标题、草稿取消、超长、写失败重试及连续创建',async t=>{
  const {page}=await profile(t,1360,false);await fixed(page);await tasks(page)
  const d=dialog(page,'添加任务');await button(page.locator('.task-heading'),'添加任务').click()
  await button(d,'添加子任务').click();const first=subField(d,1)
  assert.ok(await first.evaluate(e=>document.activeElement===e))
  await first.fill('收集演示资料')
  await first.evaluate(el=>{
    el.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true,data:'资料'}))
    el.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:'Enter',isComposing:true,keyCode:229}))
    el.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'资料'}))
  })
  assert.equal(await subField(d,2).count(),0);assert.deepEqual((await snap(page)).rows,[])
  await first.press('Escape');const discard=dialog(page,'放弃未保存的草稿？')
  await button(discard,'继续编辑').click();assert.equal(await first.inputValue(),'收集演示资料')
  await field(d,'新任务标题').fill('合成工程报告');await first.press('Enter')
  await subField(d,2).fill('收集演示资料');await subField(d,2).press('Enter')
  const partial=subField(d,3);await partial.fill('文'.repeat(201))
  await button(d,'创建任务').click();await d.getByRole('alert').filter({hasText:/200/}).waitFor()
  assert.equal(await partial.inputValue(),'文'.repeat(201));assert.equal((await snap(page)).rows.length,0)
  await partial.fill('校对格式');await field(d,'重复').selectOption('daily');await field(d,'新任务截止日期').fill(day)
  await page.evaluate(()=>{
    const method=IDBObjectStore.prototype.add;IDBObjectStore.prototype.add=function(...args){
      if(window.checklistFail&&this.transaction.db.name==='orbit.workspace'){
        window.checklistFired=true;throw new DOMException('synthetic','QuotaExceededError')
      }
      return method.apply(this,args)
    };window.checklistFail=true
  })
  await button(d,'创建并继续').click();await d.getByRole('alert').filter({hasText:/存储|空间/}).waitFor()
  assert.equal(await page.evaluate(()=>window.checklistFired),true);assert.equal(await partial.inputValue(),'校对格式')
  assert.equal(await field(d,'重复').inputValue(),'daily');assert.equal((await snap(page)).rows.length,0)
  await page.evaluate(()=>{window.checklistFail=false});await button(d,'创建并继续').click()
  await field(d,'新任务标题').and(page.locator(':focus')).waitFor();assert.equal(await field(d,'新任务标题').inputValue(),'')
  assert.equal(await subField(d,1).count(),0);assert.equal(await field(d,'重复').inputValue(),'none')
  const stored=(await snap(page)).rows[0];assert.deepEqual(stored.subtasks.map(x=>x.title),['收集演示资料','收集演示资料','校对格式'])
  assert.equal(new Set(stored.subtasks.map(x=>x.id)).size,3);assert.ok(stored.subtasks.every(x=>x.completedAt===null))
  await page.keyboard.press('Escape');await d.waitFor({state:'hidden'})
  await tasks(page);await button(page,stored.title).waitFor()
  assert.deepEqual((await latest(page,stored.id)).subtasks,stored.subtasks)
})
test('清单显示、排序、搜索、父完成确认与精确撤销；真实桌面及窄屏截图',async t=>{
  const {page}=await profile(t,1440,false);await fixed(page);await load(page)
  const titles=['收集参考资料','绘制工程图','完成计算说明','提交报告']
  const subs=titles.map((title,i)=>({id:'item-'+i,title})),title='提交机械设计报告'
  let row=await run(page,'create',draft(title,subs,{priority:'high',dueTime:'18:00',notes:'先核对图纸，再提交最终报告。'}))
  row=await toggle(page,row,subs[0].id,true);row=await toggle(page,row,subs[1].id,true)
  const ordinary=await run(page,'create',draft('借阅专业书籍',undefined,{dueDate:null}))
  const recurring=await run(page,'createRecurring',draft('阅读专业文献',[{id:'extract',title:'整理摘录'},{id:'read',title:'阅读两节'}],{dueDate:'2030-05-05'}),daily)
  const partial=await toggle(page,recurring,'read',true,await seriesFor(page,recurring));await at(page,partial,await seriesFor(page,partial),'skip')
  await tasks(page);await page.setViewportSize({width:1440,height:1030});await theme(page,'light')
  const expand=button(page,'展开子任务：'+title),collapse=button(page,'收起子任务：'+title)
  await expand.waitFor();assert.match(await expand.innerText(),/2\s*\/\s*4/);assert.equal(await expand.getAttribute('aria-expanded'),'false')
  assert.equal(await checkbox(page,'子任务：收集参考资料').count(),0)
  assert.equal(await button(page,'展开子任务：'+ordinary.title).count(),0)
  await shot(page,'02-list-collapsed')
  await expand.press('Enter');await checkbox(page,'子任务：收集参考资料').waitFor()
  assert.equal(await collapse.getAttribute('aria-expanded'),'true')
  assert.equal(await checkbox(page,'子任务：收集参考资料').isChecked(),true)
  assert.equal(await dialog(page,'任务详情').count(),0);await shot(page,'03-list-expanded')
  const details=dialog(page,'任务详情');await button(page,title).click()
  await subField(details,3).waitFor();await button(details,'上移子任务 3').click()
  assert.equal(await subField(details,2).inputValue(),'完成计算说明')
  await subField(details,2).fill('验算设计参数')
  await subField(details,1).focus();await theme(page,'dark');await shot(page,'04-details-sort')
  await button(details,'保存').click();await details.waitFor({state:'hidden'})
  const after=await latest(page,row.id)
  assert.deepEqual(after.subtasks.map(s=>s.id),[subs[0].id,subs[2].id,subs[1].id,subs[3].id])
  assert.equal(after.subtasks[0].completedAt,row.subtasks[0].completedAt);assert.equal(after.subtasks[2].completedAt,row.subtasks[1].completedAt)
  const search=field(page,'搜索任务');await search.fill('验算设计参数');await page.getByText(/匹配子任务/).first().waitFor()
  assert.equal(await page.locator('button.task-title').count(),1);await search.fill('')
  const parent=checkbox(page,'完成：'+title)
  await parent.press('Space');const confirm=dialog(page,'完成任务与剩余子任务')
  await button(confirm,'继续处理').and(page.locator(':focus')).waitFor();await button(confirm,'继续处理').click()
  assert.deepEqual(await latest(page,row.id),after)
  await parent.press('Space');await button(confirm,'同时完成剩余 2 项并完成任务').click();await confirm.waitFor({state:'hidden'})
  const notice=page.getByRole('status').filter({hasText:/已完成/});await button(notice,'撤销').click()
  await parent.waitFor();assert.deepEqual((await latest(page,row.id)).subtasks,after.subtasks)
  if(await expand.isVisible())await expand.click()
  await checkbox(page,'子任务：验算设计参数').press('Space');await collapse.filter({hasText:/3\s*\/\s*4/}).waitFor()
  await checkbox(page,'子任务：提交报告').press('Space');await collapse.filter({hasText:/4\s*\/\s*4/}).waitFor()
  assert.equal((await latest(page,row.id)).completedAt,null);await page.getByText(/子任务已完成/).first().waitFor()
  await page.setViewportSize({width:390,height:740});await collapse.scrollIntoViewIfNeeded();assert.ok(await fits(page))
  await shot(page,'06-narrow-list');await parent.press('Space');await parent.waitFor({state:'hidden'})
  assert.equal(await confirm.count(),0)
  await button(page,'已完成').click();await button(page,title).waitFor()
  await button(page,title).click();await details.waitFor()
  assert.equal(await button(details,'添加子任务').count(),0);await page.keyboard.press('Escape')
  await page.setViewportSize({width:1440,height:1000});await theme(page,'light')
  await button(page,'周期任务').click();await button(page,'查看系列：'+partial.title).click()
  await page.locator('.task-series-history li button').first().click();await details.waitFor()
  const hist=details.locator('summary[aria-label="查看子任务明细"]');await hist.click()
  await details.getByText('阅读两节',{exact:true}).waitFor()
  assert.equal(await button(details,'添加子任务').count(),0);await shot(page,'05-series-history')
  await page.keyboard.press('Escape');await button(page,'待办').click()
  await button(page.locator('.task-heading'),'添加任务').click();const d=dialog(page,'添加任务')
  await field(d,'新任务标题').fill('准备材料实验复盘');await field(d,'新任务备注').fill('按清单核对，确认后归档。')
  await populate(d,['核对样品编号','整理图表和结论','归档记录']);await firstScroll(d);await shot(page,'01-create')
  await page.setViewportSize({width:390,height:740});await theme(page,'dark');await subField(d,3).scrollIntoViewIfNeeded()
  assert.ok(await fits(page));const box=await button(d,'创建任务').boundingBox();assert.ok(box&&box.y>=0&&box.y+box.height<=741)
  await shot(page,'07-narrow-create')
})
async function firstScroll(d){await subField(d,1).focus();await subField(d,1).scrollIntoViewIfNeeded()}
test('单个 100 项与 1000 条父任务：折叠不渲染子项、跨全库搜索返回父项且布局不溢出',async t=>{
  const {page}=await profile(t,1280,false);await load(page)
  page.setDefaultTimeout(60_000) // The full 1000-row DOM is intentionally exercised, including on shared CI.
  const sub=Array.from({length:100},(_,i)=>({id:'n'+i,title:i===99?'需要检索的中文超长尾项'+'文'.repeat(180):'演示步骤 '+(i+1)}))
  const title='百项合成清单',big=await run(page,'create',draft(title,sub))
  await unchanged(page,()=>run(page,'appendSubtask',big,'第 101 项'))
  await page.evaluate(async ()=>{
    const q=indexedDB.open('orbit.workspace'),db=await new Promise((r,j)=>{q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error)})
    const tx=db.transaction('tasks','readwrite'),s=tx.objectStore('tasks')
    for(let i=0;i<999;i++)s.add({id:'fixture-'+i,title:'普通演示 '+i,notes:'',priority:'medium',dueDate:null,dueTime:null,
      createdAt:42,updatedAt:42,completedAt:null,deletedAt:null,revision:1,projectId:null,
      subtasks:[{id:'old-'+i,title:'列表步骤 '+i,completedAt:null}]})
    await new Promise((r,j)=>{tx.oncomplete=r;tx.onabort=tx.onerror=()=>j(tx.error)});db.close()
  })
  await tasks(page);await page.locator('button.task-title').nth(999).waitFor()
  assert.equal(await page.getByRole('checkbox',{name:/^子任务：/}).count(),0)
  // Isolate browser-side input → matching result paint from Playwright's accessible
  // label resolution / process round-trips (which can dominate large DOM timings).
  await page.evaluate(()=>{
    const box=document.querySelector('input[aria-label="搜索任务"]')
    box.addEventListener('input',()=>{
      const start=performance.now()
      requestAnimationFrame(()=>requestAnimationFrame(()=>{
        if(document.querySelectorAll('button.task-title').length===1)window.subtaskPaintMs=performance.now()-start
      }))
    },{once:true})
  })
  const t0=performance.now();await page.locator('input[aria-label="搜索任务"]').fill('需要检索的中文超长尾项')
  await page.getByText(/匹配子任务/).first().waitFor()
  await page.waitForFunction(()=>Number.isFinite(window.subtaskPaintMs))
  const paintMs=await page.evaluate(()=>Math.round(window.subtaskPaintMs))
  assert.equal(await page.locator('button.task-title').count(),1)
  const t1=performance.now();await button(page,'展开子任务：'+title).click()
  const checks=page.getByRole('checkbox',{name:/^子任务：/});await checks.nth(99).waitFor()
  assert.equal(await checks.count(),100)
  const t2=performance.now();await page.setViewportSize({width:320,height:640})
  assert.ok(await fits(page));await checks.nth(99).press('Space');await button(page,'收起子任务：'+title).filter({hasText:/1\s*\/\s*100/}).waitFor()
  assert.equal((await latest(page,big.id)).subtasks.filter(s=>s.completedAt).length,1)
  t.diagnostic('1000 parents / 1099 child items: search '+Math.round(t1-t0)+' ms (input → two animation frames: '+paintMs+' ms), expand 100 items '+Math.round(t2-t1)+' ms (automation end-to-end, not a device benchmark).')
})
test('列表队列顺序执行、按行失败重试、单次追加；详情删除明确确认；旧父确认不能覆盖另一标签',async t=>{
  const {page,tab}=await profile(t,1280,false);await load(page)
  const title='现场验收清单',row=await run(page,'create',draft(title,original))
  await tasks(page)
  const open=button(page,'展开子任务：'+title),shut=button(page,'收起子任务：'+title)
  await open.click()
  const list=page.getByRole('list',{name:'子任务清单：'+title})
  // Same JS turn: dispatch two actual checkbox clicks before either transaction returns.
  await list.locator('input').evaluateAll(nodes=>{nodes[0].click();nodes[1].click()})
  await shut.filter({hasText:/2\s*\/\s*3/}).waitFor()
  assert.deepEqual((await latest(page,row.id)).subtasks.map(s=>s.completedAt!==null),[true,true,false])
  const item=page.locator('.task-row').filter({has:button(page,title)})
  await button(item,'追加子任务').click();const pending=field(item,'新子任务标题');await pending.fill('本次补充')
  await field(page,'搜索任务').fill('不在清单中的筛选');await button(page,title).waitFor({state:'hidden'})
  await field(page,'搜索任务').fill('');if(await open.isVisible())await open.click()
  await pending.waitFor();assert.equal(await pending.inputValue(),'本次补充')
  await checkbox(page,'完成：'+title).press('Space');await page.getByRole('alert').filter({hasText:/尚未添加的子任务/}).waitFor()
  assert.equal(await dialog(page,'完成任务与剩余子任务').count(),0);assert.equal((await latest(page,row.id)).completedAt,null)
  await page.evaluate(()=>{const put=IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put=function(...args){if(window.checklistInlineFault&&this.transaction.db.name==='orbit.workspace'){
      window.checklistInlineFired=true;throw new DOMException('synthetic','QuotaExceededError')
    }return put.apply(this,args)};window.checklistInlineFault=true})
  await pending.press('Enter');await item.getByRole('alert').filter({hasText:/请核对清单后重试/}).waitFor()
  assert.equal(await page.evaluate(()=>window.checklistInlineFired),true)
  assert.equal(await pending.inputValue(),'本次补充');assert.equal((await latest(page,row.id)).subtasks.length,3)
  await page.evaluate(()=>{window.checklistInlineFault=false});await button(item,'确认添加子任务').click()
  await shut.filter({hasText:/2\s*\/\s*4/}).waitFor()
  await button(page,title).click();const d=dialog(page,'任务详情')
  page.once('dialog',d=>d.dismiss());await button(d,'删除子任务 4').click()
  assert.equal(await subField(d,4).inputValue(),'本次补充')
  page.once('dialog',d=>d.accept());await button(d,'删除子任务 4').click()
  await subField(d,3).and(page.locator(':focus')).waitFor();assert.equal(await subField(d,4).count(),0)
  await button(d,'保存').click();await d.waitFor({state:'hidden'})
  await checkbox(page,'完成：'+title).press('Space');const decision=dialog(page,'完成任务与剩余子任务')
  await decision.waitFor();const other=await tab({enterApp:false});await load(other)
  const before=await latest(other,row.id);await toggle(other,before,'third',true)
  await button(decision,'同时完成剩余 1 项并完成任务').click()
  await decision.getByRole('alert').waitFor()
  const fresh=await latest(page,row.id);assert.equal(fresh.completedAt,null);assert.ok(fresh.subtasks.every(s=>s.completedAt))
  await button(decision,'继续处理').click();await decision.waitFor({state:'hidden'});await checkbox(page,'完成：'+title).press('Space')
  await checkbox(page,'完成：'+title).waitFor({state:'hidden'});assert.ok((await latest(page,row.id)).completedAt)
})
test('周期范围和历史副本：模板预览明确指出临时项；按稳定键保留当前勾选；旧跳过实例可查看并复制',async t=>{
  const {page}=await profile(t,1280,false);await fixed(page);await load(page)
  const base=await run(page,'createRecurring',draft('实验套件巡检',original),daily)
  const checked=await toggle(page,base,'first',true,await seriesFor(page,base))
  const local=(await run(page,'appendSubtask',checked,'仅当期的材料',await seriesFor(page,checked))).task
  await tasks(page);await button(page,local.title).click();const d=dialog(page,'任务详情')
  await field(d,'编辑范围').selectOption('future')
  assert.equal(await subField(d,4).count(),0)
  await subField(d,2).fill('新的模板步骤')
  await button(d,'保存').click();const preview=d.getByRole('region',{name:'子任务模板变更预览'})
  await preview.waitFor();assert.match(await preview.innerText(),/仅当期的材料/)
  assert.deepEqual((await latest(page,local.id)).subtasks,local.subtasks)
  await button(d,'确认应用新规则').click();await d.waitFor({state:'hidden'})
  const updated=await latest(page,local.id)
  assert.deepEqual(updated.subtasks.map(s=>s.title),[original[0].title,'新的模板步骤',original[2].title])
  assert.equal(updated.subtasks[0].completedAt,checked.subtasks[0].completedAt)
  await button(page,local.title).click();await button(d,'跳过本次').click();await d.waitFor({state:'hidden'})
  // Consume a later occurrence so the first is no longer the latest safely reversible step.
  await button(page,local.title).click();await button(d,'跳过本次').click();await d.waitFor({state:'hidden'})
  await button(page,'周期任务').click();await button(page,'查看系列：'+local.title).click()
  const history=page.locator('.task-series-history')
  await history.locator('li button').filter({hasText:'原计划 '+day}).click()
  const summary=d.locator('summary[aria-label="查看子任务明细"]');await summary.click()
  await d.getByText('新的模板步骤',{exact:true}).waitFor()
  const prior=await snap(page);await button(d,'另建单次任务').click()
  const copy=dialog(page,'另建单次任务');await button(copy,'确认另建单次任务').click();await copy.waitFor({state:'hidden'})
  const after=await snap(page),standalone=after.rows.filter(x=>!x.seriesId)
  assert.deepEqual(after.series,prior.series);assert.deepEqual(after.rows.filter(x=>x.seriesId),prior.rows)
  assert.equal(standalone.length,1);assert.deepEqual(standalone[0].subtasks,instance(templateOf(updated.subtasks)))
})
test('跨页普通任务 CAS：只有实际提交的一方收到成功；另一次重试保留两个修改',async t=>{
  const {page,tab}=await profile(t,1200,false),other=await tab({enterApp:false})
  await Promise.all([load(page),load(other)])
  for(let i=0;i<4;i++){
    const r=await run(page,'create',draft('并发普通清单 '+i,original))
    const ops=[[page,'first'],[other,'second']]
    const outcomes=await Promise.allSettled(ops.map(([p,id])=>run(p,'setSubtaskCompleted',r,id,true)))
    const got=await latest(page,r.id)
    assert.equal(got.revision,r.revision+1);assert.equal(got.subtasks.filter(s=>s.completedAt!==null).length,1)
    for(const [j,result] of outcomes.entries()){
      const persisted=got.subtasks.find(s=>s.id===ops[j][1]).completedAt!==null
      assert.equal(result.status==='fulfilled',persisted,'每次 Promise 的结果须与实际持久化的子项相符')
      if(persisted)assert.deepEqual(result.value.task,got)
    }
    const loser=outcomes.findIndex(x=>x.status==='rejected')
    assert.ok(loser>=0)
    const retried=await toggle(ops[loser][0],got,ops[loser][1],true)
    assert.deepEqual(retried.subtasks.map(s=>s.completedAt!==null),[true,true,false])
    assert.deepEqual(await latest(other,r.id),retried)
  }
})
