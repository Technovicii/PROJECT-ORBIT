// #25: production service against real IndexedDB and production React UI in offline Chromium.
// No pre-existing user data; every test gets isolated profiles. Simulated faults are marked below.
import assert from 'node:assert/strict'
import { fixturePage } from './reminderFixture.mjs'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { before, test } from 'node:test'
import { build } from 'vite'
import { ZipReader, Uint8ArrayReader, Uint8ArrayWriter } from '@zip.js/zip.js'
import { profile, enter as enterLibrary, origin } from './browserProfile.mjs'

let helper
before(async()=>{
  const built=await build({configFile:false,logLevel:'error',build:{write:false,
    lib:{entry:resolve('src/tasks/taskService.ts'),name:'cycleQA',formats:['iife']}}})
  helper=(Array.isArray(built)?built[0]:built).output.find(x=>x.type==='chunk').code
})
const btn=(p,name)=>p.getByRole('button',{name,exact:true})
const field=(p,name)=>p.getByLabel(name,{exact:true})
const daily=(endDate=null)=>({kind:'daily',interval:1,endDate})
const draft=(title,extra={})=>({title,notes:'合成任务演示',priority:'medium',dueDate:'2030-05-01',dueTime:null,...extra})
const load=async page=>{await page.goto(origin);await page.addScriptTag({content:helper})}
const run=(page,method,...args)=>page.evaluate(([method,args])=>cycleQA.taskService[method](...args),[method,args])
const advance=(page,current,series,action,time='2030-05-01T10:00:00')=>
  page.evaluate(([task,series,action,time])=>cycleQA.taskService.advance(task,series,action,new Date(time)),[current,series,action,time])
const resume=(page,task,series,mode,time)=>page.evaluate(([t,s,m,n])=>cycleQA.taskService.resume(t,s,m,new Date(n)),[task,series,mode,time])
async function snapshot(page, useHeldV1 = false) {
  return page.evaluate(async useHeldV1=>{
    const req=q=>new Promise((r,j)=>{q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error)})
    const db=useHeldV1 ? window.recurrenceV1Blocker : await req(indexedDB.open('orbit.workspace'))
    try {
      const names=[...db.objectStoreNames],tx=db.transaction(names), tasks=tx.objectStore('tasks')
      const [rows,series]=await Promise.all([req(tasks.getAll()),names.includes('recurringSeries')?req(tx.objectStore('recurringSeries').getAll()):[]])
      return {version:db.version,names,rows,series,indexes:[...tasks.indexNames].map(name=>[name,tasks.index(name).keyPath,tasks.index(name).unique])}
    } finally {if(!useHeldV1)db.close()}
  },useHeldV1)
}
const seriesFor=async (p,t)=>(await snapshot(p)).series.find(s=>s.id===t.seriesId)
function validActive(snap) {
  for(const series of snap.series) {
    const members=snap.rows.filter(r=>r.seriesId===series.id)
    const active=members.filter(r=>!r.completedAt&&!r.skippedAt)
    assert.equal(active.length,series.activeTaskId===null?0:1,'one active pointer including paused/trashed current')
    if (active.length) {
      assert.equal(active[0].id,series.activeTaskId)
      assert.equal(active[0].scheduledDate,series.cursorDate)
      assert.equal(active[0].ruleRevision,series.ruleRevision)
    }
    assert.equal(new Set(members.map(t=>t.occurrenceKey)).size,members.length)
    assert.ok(members.every(t=>t.occurrenceKey&&!(t.completedAt&&t.skippedAt)))
  }
}
async function unchangedAfterReject(page,op) {
  const before=await snapshot(page)
  await assert.rejects(op)
  assert.deepEqual(await snapshot(page),before)
}
async function card(page) {
  const c=page.locator('.module-card[data-module=tasks]')
  await c.waitFor({timeout:45000});await c.click()
}
const ready=p=>p.locator('.task-heading button:not(:disabled)').first().waitFor()
async function openTasks(page){await page.goto(origin);await card(page);await ready(page)}
async function seedV1(page,hold=false) {
  return page.evaluate(async hold=>{
    const rows=[
      {id:'v1-a',title:'旧库合成待办',notes:'正文\n示例',dueDate:'2030-03-10',dueTime:'00:00',priority:'high',completedAt:null,deletedAt:null},
      {id:'v1-b',title:'旧库合成完成',notes:'',dueDate:null,dueTime:null,priority:'medium',completedAt:120,deletedAt:null},
      {id:'v1-c',title:'旧库合成回收',notes:'',dueDate:null,dueTime:null,priority:'low',completedAt:120,deletedAt:130},
    ].map((x,i)=>({...x,projectId:null,createdAt:10+i,updatedAt:140+i,revision:3+i}))
    const req=indexedDB.open('orbit.workspace',10)
    req.onupgradeneeded=()=>{const t=req.result.createObjectStore('tasks',{keyPath:'id'});for(const r of rows)t.add(r)}
    const db=await new Promise((r,j)=>{req.onsuccess=()=>r(req.result);req.onerror=()=>j(req.error)})
    if(hold)window.recurrenceV1Blocker=db;else db.close()
    return rows
  },hold)
}

test('周期迁移：旧页阻塞不清库；释放后 v1 原字段逐项不变、索引唯一、低版本不能打开当前版本',async t=>{
  const {page,tab}=await profile(t,1200,false)
  await fixturePage(page);const old=await seedV1(page,true)
  const other=await tab({enterApp:false});await other.goto(origin);await card(other)
  await other.getByRole('alert').filter({hasText:/等待|旧页面|其他标签页/}).waitFor()
  assert.ok(await btn(other.locator('.task-heading'),'添加任务').isDisabled())
  assert.deepEqual(await snapshot(page,true),{version:10,names:['tasks'],rows:old,series:[],indexes:[]})
  await page.evaluate(()=>window.recurrenceV1Blocker.close())
  await openTasks(other)
  const migrated=await snapshot(other)
  assert.equal(migrated.version,40);assert.deepEqual(migrated.rows,old);assert.deepEqual(migrated.series,[])
  assert.deepEqual(migrated.names,['recurringSeries','reminderEvents','tasks'])
  assert.ok(migrated.indexes.some(([n,k,u])=>n==='occurrenceKey'&&k==='occurrenceKey'&&u))
  assert.equal(await page.evaluate(()=>new Promise(resolve=>{
    const q=indexedDB.open('orbit.workspace',10);q.onerror=()=>resolve(q.error.name);q.onsuccess=()=>{q.result.close();resolve('opened')}
  })),'VersionError')
  assert.deepEqual(await snapshot(other),migrated)
})

test('模式升级中途 abort 原子回退 v1；重新加载后可无损升级',async t=>{
  const {page}=await profile(t,1200,false)
  await fixturePage(page);await page.addScriptTag({content:helper});const old=await seedV1(page)
  await page.evaluate(()=>{
    const original=IDBDatabase.prototype.createObjectStore
    IDBDatabase.prototype.createObjectStore=function(...args){
      const store=original.apply(this,args)
      if(this.name==='orbit.workspace'&&args[0]==='recurringSeries'){window.recurringUpgradeAborted=true;store.transaction.abort()}
      return store
    }
  })
  await assert.rejects(()=>run(page,'createRecurring',draft('不应部分写入'),daily()))
  assert.equal(await page.evaluate(()=>!!window.recurringUpgradeAborted),true)
  assert.deepEqual(await snapshot(page),{version:10,names:['tasks'],rows:old,series:[],indexes:[]})
  await openTasks(page);assert.deepEqual((await snapshot(page)).rows,old)
})

test('创建、准时/逾期推进与提前跳过；不补虚构历史，含结束日、安全逆转最后一步和过期凭证',async t=>{
  const {page}=await profile(t,1200,false);await load(page)
  const task=await run(page,'createRecurring',draft('每日定时复习',{dueTime:'09:30'}),daily('2030-05-06'))
  const ser=await seriesFor(page,task)
  assert.equal(task.scheduledDate,'2030-05-01');assert.equal(task.scheduledTime,'09:30')
  const delayed=await advance(page,task,ser,'complete','2030-05-04T09:30:00')
  assert.equal(delayed.next.scheduledDate,'2030-05-05');assert.ok(delayed.task.completedAt);assert.ok(!delayed.task.skippedAt)
  assert.equal(delayed.bypassed,3)
  const early=await advance(page,delayed.next,delayed.series,'skip','2030-05-04T09:30:00')
  assert.equal(early.next.scheduledDate,'2030-05-06');assert.ok(early.task.skippedAt);assert.equal(early.task.completedAt,null)
  const ended=await advance(page,early.next,early.series,'complete','2030-05-04T10:00:00')
  assert.equal(ended.next,null);assert.equal(ended.series.status,'ended')
  const done=await snapshot(page);validActive(done);assert.equal(done.rows.length,3)
  assert.equal(done.rows.filter(t=>t.completedAt).length,2);assert.equal(done.rows.filter(t=>t.skippedAt).length,1)
  await unchangedAfterReject(page,()=>run(page,'undoAdvance',early.undo))
  const restored=await run(page,'undoAdvance',ended.undo)
  assert.equal(restored.id,early.next.id);assert.equal(restored.completedAt,null)
  validActive(await snapshot(page));await unchangedAfterReject(page,()=>run(page,'undoAdvance',ended.undo))
  const another=await run(page,'createRecurring',draft('全天逾期'),daily())
  const completed=await advance(page,another,await seriesFor(page,another),'complete','2030-05-04T18:30:00')
  assert.equal(completed.next.scheduledDate,'2030-05-04');assert.equal(completed.bypassed,2)
  await load(page);assert.deepEqual((await snapshot(page)).rows.filter(r=>r.seriesId===another.seriesId).map(r=>r.scheduledDate).sort(),['2030-05-01','2030-05-04'])
})

test('两页同版本完成/跳过只有一个胜者；撤销同时撤回未改的下一实例，另一页更改后拒绝旧撤销',async t=>{
  const {page,tab}=await profile(t,1200,false);const other=await tab({enterApp:false})
  await Promise.all([load(page),load(other)])
  const first=await run(page,'createRecurring',draft('两页争用'),daily())
  const s=await seriesFor(page,first), before=await snapshot(page)
  const writes=await Promise.allSettled([advance(page,first,s,'complete'),advance(other,first,s,'skip')])
  assert.equal(writes.filter(x=>x.status==='fulfilled').length,1);assert.equal(writes.filter(x=>x.status==='rejected').length,1)
  const win=writes.find(x=>x.status==='fulfilled').value
  assert.equal(win.next.scheduledDate,'2030-05-02')
  const after=await snapshot(page);validActive(after);assert.equal(after.rows.length,2)
  const original=await run(other,'undoAdvance',win.undo)
  assert.equal(original.id,first.id);assert.equal(original.occurrenceKey,first.occurrenceKey)
  assert.ok(!original.completedAt&&!original.skippedAt)
  const undone=await snapshot(page);validActive(undone);assert.equal(undone.rows.length,before.rows.length)
  assert.equal(undone.series[0].cursorDate,s.cursorDate);assert.equal(undone.series[0].consumedThrough ?? null,null)
  const advanced=await advance(page,original,undone.series[0],'skip')
  await run(other,'updateOccurrence',advanced.next,advanced.series,{...advanced.next,title:'另一页改过的实例'})
  await unchangedAfterReject(page,()=>run(page,'undoAdvance',advanced.undo))
  await unchangedAfterReject(page,()=>run(page,'setCompleted',advanced.task.id,advanced.task.revision,false))
})

test('转换保留 id；仅本次调整不平移计划，本次及以后新版本不改旧历史',async t=>{
  const {page}=await profile(t,1200,false);await load(page)
  const base=await run(page,'create',draft('工程计划'))
  const first=await run(page,'convertToRecurring',base,{...base},daily())
  assert.equal(first.id,base.id);assert.equal(first.createdAt,base.createdAt)
  const series=await seriesFor(page,first)
  const adjusted=await run(page,'updateOccurrence',first,series,{...first,title:'仅本次改名',notes:'临时备注',dueDate:'2030-05-11',dueTime:'18:30',priority:'high'})
  assert.equal(adjusted.occurrenceKey,first.occurrenceKey);assert.equal(adjusted.scheduledDate,'2030-05-01')
  const adjSeries=await seriesFor(page,adjusted)
  const advanced=await advance(page,adjusted,adjSeries,'complete')
  assert.deepEqual([advanced.next.title,advanced.next.notes,advanced.next.priority,advanced.next.dueDate,advanced.next.dueTime],['工程计划','合成任务演示','medium','2030-05-02',null])
  const next=advanced.next, oldHistory=advanced.task
  const updated=await run(page,'updateSeries',next,advanced.series,{...next,title:'未来模板',dueDate:'2030-05-22',dueTime:'12:00'},daily('2030-05-23'))
  const snap=await snapshot(page);validActive(snap)
  assert.equal(updated.scheduledDate,'2030-05-22');assert.notEqual(updated.occurrenceKey,next.occurrenceKey)
  assert.ok(updated.ruleRevision>next.ruleRevision);assert.equal(snap.series[0].anchorDate,'2030-05-22')
  assert.deepEqual(snap.rows.find(t=>t.id===oldHistory.id),oldHistory)
  await unchangedAfterReject(page,()=>run(page,'undoAdvance',advanced.undo))
  const further=await advance(page,updated,snap.series[0],'complete','2030-05-21T12:00:00')
  assert.equal(further.next.title,'未来模板');assert.equal(further.next.dueDate,'2030-05-23')
  assert.ok(further.next.scheduledTime==='12:00');assert.deepEqual((await snapshot(page)).rows.find(t=>t.id===oldHistory.id),oldHistory)
})

test('暂停及恢复两种选择；手动结束可保留普通任务或取消到回收站，旧历史绝不改写',async t=>{
  const {page}=await profile(t,1200,false);await load(page)
  for(const mode of ['detach','cancel']){
    const origin=await run(page,'createRecurring',draft('系列结束示例 '+mode),daily())
    const step=await advance(page,origin,await seriesFor(page,origin),'complete')
    const past=step.task
    async function current() {
      const pick=await snapshot(page), series=pick.series.find(s=>s.id===origin.seriesId)
      return [pick.rows.find(t=>t.id===series.activeTaskId),series]
    }
    await run(page,'pause',...await current())
    const [paused,ps]=await current()
    assert.equal(ps.status,'paused');assert.equal(paused.scheduledDate,'2030-05-02')
    await unchangedAfterReject(page,()=>advance(page,paused,ps,'complete'))
    await resume(page,paused,ps,'keep','2030-05-06T10:00:00')
    const [kept,ks]=await current()
    assert.equal(kept.id,paused.id);assert.equal(ks.status,'active');assert.equal(kept.dueDate,'2030-05-02')
    await run(page,'pause',...await current())
    await resume(page,...await current(),'skip','2030-05-06T10:00:00')
    const [now,ns]=await current()
    assert.equal(now.scheduledDate,'2030-05-06');assert.equal(ns.status,'active')
    const beforeEnd=await snapshot(page)
    const skipped=beforeEnd.rows.find(t=>t.id===kept.id)
    assert.ok(skipped.skippedAt);assert.equal(skipped.completedAt,null);assert.deepEqual(beforeEnd.rows.find(r=>r.id===past.id),past)
    await run(page,'end',now,ns,mode)
    const snap=await snapshot(page), detached=snap.rows.find(r=>r.id===now.id), series=snap.series.find(s=>s.id===ns.id)
    validActive(snap);assert.equal(series.status,'ended');assert.equal(series.activeTaskId,null)
    assert.ok(!detached.seriesId&&!detached.occurrenceKey&&!detached.completedAt&&!detached.skippedAt)
    assert.equal(!!detached.deletedAt,mode==='cancel')
    assert.deepEqual(snap.rows.find(r=>r.id===past.id),past);assert.deepEqual(snap.rows.find(r=>r.id===skipped.id),skipped)
    if(mode==='cancel'){
      await run(page,'restore',detached.id,detached.revision)
      const standalone=await snapshot(page)
      assert.deepEqual(standalone.series,snap.series);assert.ok(!standalone.rows.find(r=>r.id===now.id).deletedAt)
    }
  }
})

test('软删活动项只暂停；恢复原状态须精确凭证，永久删除旧历史不复写游标或级联，清除当前不留指针',async t=>{
  const {page}=await profile(t,1200,false);await load(page)
  const first=await run(page,'createRecurring',draft('回收与游标'),daily()),s=await seriesFor(page,first)
  const step=await advance(page,first,s,'complete')
  await run(page,'moveToTrash',step.next.id,step.next.revision,step.series)
  const trash=await snapshot(page), old=trash.rows.find(r=>r.id===step.next.id), paused=trash.series[0]
  assert.ok(old.deletedAt);assert.equal(paused.status,'paused');assert.equal(paused.activeTaskId,old.id)
  assert.equal(trash.rows.length,2)
  await unchangedAfterReject(page,()=>run(page,'restore',old.id,old.revision,step.series))
  await run(page,'restore',old.id,old.revision,paused)
  const restored=await snapshot(page);validActive(restored)
  assert.equal(restored.series[0].status,'active');assert.ok(!restored.rows.find(r=>r.id===old.id).deletedAt)
  await unchangedAfterReject(page,()=>run(page,'purge',old.id,old.revision,paused))
  const done=restored.rows.find(r=>r.id===first.id)
  await run(page,'moveToTrash',done.id,done.revision,restored.series[0])
  const histTrash=await snapshot(page),rem=histTrash.rows.find(t=>t.id===done.id)
  assert.ok(rem.deletedAt&&rem.completedAt);assert.equal(histTrash.series[0].activeTaskId,old.id)
  await run(page,'purge',rem.id,rem.revision,histTrash.series[0])
  const purged=await snapshot(page);validActive(purged);assert.equal(purged.series[0].cursorDate,step.series.cursorDate)
  assert.equal(purged.rows.length,1);assert.equal(purged.series[0].consumedThrough,first.scheduledDate)
  // Removing the only surviving history row must not allow that planned date to be reused.
  await unchangedAfterReject(page,()=>run(page,'updateSeries',purged.rows[0],purged.series[0],
    {...purged.rows[0],dueDate:first.scheduledDate},daily()))
  const moved=await advance(page,purged.rows[0],purged.series[0],'skip')
  assert.equal(moved.next.scheduledDate,'2030-05-03')
  await run(page,'pause',moved.next,moved.series)
  const sleep=await snapshot(page), cur=sleep.rows.find(r=>r.id===moved.next.id)
  await run(page,'moveToTrash',cur.id,cur.revision,sleep.series[0])
  let state=await snapshot(page),current=state.rows.find(r=>r.id===cur.id)
  await run(page,'restore',cur.id,current.revision,state.series[0])
  state=await snapshot(page);current=state.rows.find(r=>r.id===cur.id)
  assert.equal(state.series[0].status,'paused');assert.ok(!current.deletedAt)
  await run(page,'moveToTrash',current.id,current.revision,state.series[0])
  state=await snapshot(page);current=state.rows.find(r=>r.id===cur.id)
  await run(page,'purge',current.id,current.revision,state.series[0])
  const ended=await snapshot(page);validActive(ended);assert.equal(ended.series[0].status,'ended')
  assert.deepEqual(ended.rows,[moved.task])
})

test('原生写事务第 2 项写入时注入失败及配额错误；两表原样、可重试、不会残留半条历史',async t=>{
  const {page}=await profile(t,1200,false);await load(page)
  const first=await run(page,'createRecurring',draft('原子性合成记录'),daily()),s=await seriesFor(page,first)
  await page.evaluate(()=>{
    // Fail only the second actual per-store mutation, AFTER at least one successful request.
    for(const name of ['put','add','delete']){
      const f=IDBObjectStore.prototype[name]
      IDBObjectStore.prototype[name]=function(...args){
        const fault=window.cycleFault
        if(fault&&this.transaction.db.name==='orbit.workspace'){
          fault.attempts++
          if(fault.attempts===2){
            fault.fired=true
            if(fault.type==='abort')this.transaction.abort()
            else throw new DOMException('synthetic quota','QuotaExceededError')
          }
        }
        return f.apply(this,args)
      }
    }
  })
  for(const type of ['abort','quota']){
    await page.evaluate(type=>{window.cycleFault={type,attempts:0,fired:false}},type)
    await unchangedAfterReject(page,()=>advance(page,first,s,'complete'))
    const fault=await page.evaluate(()=>{const fault=window.cycleFault;delete window.cycleFault;return fault})
    assert.ok(fault.fired);assert.ok(fault.attempts>=2)
  }
  const fin=await advance(page,first,s,'complete');assert.equal(fin.next.scheduledDate,'2030-05-02')
  const fresh=await snapshot(page);validActive(fresh);assert.equal(fresh.rows.length,2)
})

test('资料库 V1/V2 实际归档不含系列模板、计划键、完成/跳过历史；不修改 Tasks',async t=>{
  const {page}=await profile(t,1150,false);await load(page)
  const privateChild={id:'SUBTASK_ARCHIVE_ID',title:'SUBTASK_ARCHIVE_TITLE'}
  const row=await run(page,'createRecurring',draft('CYCLE_ARCHIVE_SENTINEL',{subtasks:[privateChild]}),daily())
  const marked=(await run(page,'setSubtaskCompleted',row,privateChild.id,true,await seriesFor(page,row))).task
  const done=await advance(page,marked,await seriesFor(page,marked),'complete')
  await advance(page,done.next,done.series,'skip')
  const work=await snapshot(page);validActive(work)
  await enterLibrary(page)
  const wires=await page.evaluate(async()=>{
    const {service,encodeBackup,writeStreamBackup}=backupQA
    await service.importFile(new File(['合成归档示例'],'说明示例.txt',{type:'text/plain'}))
    const chunks=[]
    await writeStreamBackup(await service.streamingBackupSnapshot(),new WritableStream({write:c=>chunks.push(c)}))
    const bytes=async blob=>[...new Uint8Array(await blob.arrayBuffer())]
    return [await bytes(await encodeBackup(await service.backupSnapshot())),await bytes(new Blob(chunks))]
  })
  for(const bytes of wires){
    const z=new ZipReader(new Uint8ArrayReader(Uint8Array.from(bytes)),{useWebWorkers:false})
    try{
      const members=await z.getEntries()
      assert.equal(members.length,2)
      const tokens=[row.title,row.seriesId,privateChild.id,privateChild.title,...work.rows.flatMap(t=>[t.id,t.occurrenceKey])]
      for(const m of members){
        const text=m.filename+' '+new TextDecoder().decode(await m.getData(new Uint8ArrayWriter()))
        for(const token of tokens)assert.ok(!text.includes(token))
      }
    }finally{await z.close()}
  }
  assert.deepEqual(await snapshot(page),work)
})

const dialog=p=>p.getByRole('dialog',{name:'添加任务',exact:true})
const details=p=>p.getByRole('dialog',{name:'任务详情',exact:true})
const nameOf=t=>'查看系列：'+t
const day='2030-05-06' // Monday (synthetic local clock; never today's actual data).
async function fixed(page) {
  await page.clock.setFixedTime(await page.evaluate(()=>new Date(2030,4,6,9,10).valueOf()))
}
async function capture(page,name) {
  const dir=process.env.ORBIT_RECURRING_SCREENSHOTS
  if(!dir)return
  await mkdir(dir,{recursive:true});await page.evaluate(()=>document.fonts.ready)
  await page.screenshot({path:join(dir,'issue25-'+name+'.png'),animations:'disabled'})
  await page.screenshot({path:join(dir,'issue25-'+name+'.jpg'),animations:'disabled',quality:85})
}
async function theme(page,colorScheme) {
  await page.emulateMedia({colorScheme,reducedMotion:'reduce'})
  await page.waitForFunction(theme=>document.documentElement.dataset.theme===theme,colorScheme)
}
async function openCreate(page) {await btn(page.locator('.task-heading'),'添加任务').click();await dialog(page).waitFor()}
const datesOf=d=>d.locator('.task-recur-preview time').evaluateAll(es=>es.map(e=>e.dateTime))
const widthFits=p=>p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)
async function visibleButtonInFrame(page,b) {
  const box=await b.boundingBox(),vp=page.viewportSize()
  assert.ok(box&&box.x>=-1&&box.y>=-1&&box.x+box.width<=vp.width+1&&box.y+box.height<=vp.height+1)
}

test('生产创建窗：显式建议首日、预览不写库、结束边界；配额失败保留草稿，双击只保存一次',async t=>{
  const {page}=await profile(t,1440,false);await fixed(page);await openTasks(page)
  await openCreate(page);const d=dialog(page),mode=field(d,'重复'),title=field(d,'新任务标题')
  assert.equal(await mode.inputValue(),'none');assert.equal(await d.locator('.task-recur-preview').count(),0)
  await title.fill('周三工程读书会');await mode.selectOption('weekly')
  await d.locator('[data-recurrence-error]').waitFor()
  await field(d,'新任务截止日期').fill(day)
  await btn(d,'周三').click();await btn(d,'周一').click() // Only Wednesday is selected; Monday is NOT silently rewritten.
  const suggest=btn(d,'采用建议首日：2030-05-08');await suggest.waitFor()
  assert.equal(await field(d,'新任务截止日期').inputValue(),day)
  await suggest.click();await field(d,'新任务截止时间').fill('17:30')
  await field(d,'重复结束方式').selectOption('date');await field(d,'重复结束日期').fill('2030-05-15')
  assert.deepEqual(await datesOf(d),['2030-05-08','2030-05-15']);await d.getByText(/仅有 2 次/).waitFor()
  assert.deepEqual((await snapshot(page)).series,[])
  await page.evaluate(()=>{
    for(const name of ['add','put']){
      const original=IDBObjectStore.prototype[name]
      IDBObjectStore.prototype[name]=function(...args){
        if(this.transaction.db.name==='orbit.workspace'&&window.cycleSaveFault) {
          window.cycleSaveFaultFired=true
          throw new DOMException('synthetic quota','QuotaExceededError')
        }
        return original.apply(this,args)
      }
    }
    window.cycleSaveFault=true
  })
  await btn(d,'创建任务').click();await d.getByRole('alert').waitFor()
  assert.equal(await page.evaluate(()=>window.cycleSaveFaultFired),true)
  assert.deepEqual([(await snapshot(page)).rows.length,(await snapshot(page)).series.length],[0,0])
  assert.equal(await title.inputValue(),'周三工程读书会');assert.equal(await mode.inputValue(),'weekly')
  assert.equal(await btn(d,'周三').getAttribute('aria-pressed'),'true');assert.equal(await field(d,'重复结束日期').inputValue(),'2030-05-15')
  await page.evaluate(()=>{window.cycleSaveFault=false})
  await btn(d,'创建任务').evaluate(b=>{b.click();b.click()});await d.waitFor({state:'hidden'})
  const saved=await snapshot(page);validActive(saved);assert.equal(saved.series.length,1);assert.equal(saved.rows.length,1)
  assert.deepEqual(saved.series[0].rule,{kind:'weekly',interval:1,weekdays:[3],endDate:'2030-05-15'})
  await openCreate(page);await mode.selectOption('custom');await field(d,'重复间隔').fill('4')
  await mode.selectOption('none');await mode.selectOption('daily')
  assert.equal(await field(d,'重复间隔').count(),0);await mode.selectOption('none')
  await page.keyboard.press('Escape');await dialog(page).waitFor({state:'hidden'})
  await btn(page.locator('.task-heading'),'添加任务').and(page.locator(':focus')).waitFor()
})

test('生产界面实拍和操作：深浅完整弹窗、混排/组合筛选、系列与历史、窄屏及键盘',async t=>{
  const {page}=await profile(t,1440,false);await fixed(page);await load(page)
  const title='工程英语复习', ordinary='整理课堂演示资料'
  for(const d of [draft(ordinary,{dueDate:day}),draft('核对图纸尺寸',{dueDate:'2030-05-07',priority:'high'}),
    draft('阅读课程讲义',{dueDate:null,priority:'low'})])await run(page,'create',d)
  const c=await run(page,'createRecurring',draft(title,{priority:'high',dueDate:'2030-05-04',dueTime:'18:30'}),daily())
  const completed=await advance(page,c,await seriesFor(page,c),'complete','2030-05-04T09:00:00')
  await advance(page,completed.next,completed.series,'skip','2030-05-05T10:00:00')
  const paused=await run(page,'createRecurring',draft('整理月末笔记',{dueDate:'2030-05-31'}),{kind:'monthly',day:'last',interval:1,endDate:null})
  await run(page,'pause',paused,await seriesFor(page,paused))
  await openTasks(page);await page.setViewportSize({width:1440,height:1050});await theme(page,'light')
  await btn(page,title).waitFor();await btn(page,ordinary).waitFor();assert.equal(await btn(page,paused.title).count(),0)
  await capture(page,'03-mixed-list')
  const kind=field(page,'筛选任务类型'),search=field(page,'搜索任务'),priority=field(page,'筛选优先级')
  await kind.selectOption('recurring');await search.fill('英语');await priority.selectOption('high')
  await btn(page,title).waitFor();assert.equal(await page.locator('button.task-title').count(),1)
  await kind.selectOption('ordinary');assert.equal(await btn(page,title).count(),0);await btn(page,'清除筛选').click()
  await openCreate(page);const d=dialog(page)
  await field(d,'新任务标题').fill('实验室记录复盘')
  await field(d,'新任务备注').fill('核对本周实验记录，补齐图表与结论。')
  await field(d,'新任务截止日期').fill(day);await field(d,'新任务截止时间').fill('20:00')
  await field(d,'重复').selectOption('weekly');await btn(d,'周三').click();await btn(d,'周五').click()
  await d.getByRole('radio',{name:'高优先级',exact:true}).check();await field(d,'新任务标题').focus()
  const preview=await datesOf(d);assert.deepEqual(preview,[day,'2030-05-08','2030-05-10'])
  assert.equal((await snapshot(page)).series.length,2)
  for(const [themeName,shot] of [['light','01-light-dialog'],['dark','02-dark-dialog']]){
    await theme(page,themeName);assert.ok(await widthFits(page));await visibleButtonInFrame(page,btn(d,'创建任务'))
    await capture(page,shot)
  }
  await page.setViewportSize({width:390,height:740});await field(d,'重复').scrollIntoViewIfNeeded()
  assert.ok(await widthFits(page));await visibleButtonInFrame(page,btn(d,'创建任务'));await capture(page,'05-narrow-dialog')
  await btn(d,'创建任务').click();await d.waitFor({state:'hidden'})
  const created=(await snapshot(page)).rows.find(r=>r.title==='实验室记录复盘')
  assert.equal(created.scheduledDate,preview[0])
  await page.setViewportSize({width:1440,height:1000});await theme(page,'light')
  const mark=page.getByRole('checkbox',{name:'完成：实验室记录复盘',exact:true})
  await mark.press('Space')
  const notice=page.getByRole('status').filter({hasText:/已完成.*下一次：2030-05-08/s})
  await notice.waitFor();await btn(notice,'撤销').click()
  await page.getByRole('status').filter({hasText:/已撤销/}).waitFor()
  assert.equal((await snapshot(page)).rows.filter(r=>r.seriesId===created.seriesId).length,1)
  await btn(page,'周期任务').click()
  const lookup=field(page,'搜索系列'), status=field(page,'筛选系列状态')
  await status.selectOption('paused');await btn(page,nameOf(paused.title)).waitFor()
  assert.equal(await btn(page,nameOf(title)).count(),0);await status.selectOption('all')
  await lookup.fill(title);await btn(page,nameOf(title)).waitFor();assert.equal(await btn(page,nameOf(paused.title)).count(),0)
  await lookup.fill('');await btn(page,nameOf(title)).click()
  const history=page.locator('.task-series-history')
  await history.waitFor();assert.equal(await history.locator('li').count(),2)
  assert.match(await history.innerText(),/完成/);assert.match(await history.innerText(),/跳过/)
  await capture(page,'04-series-history');await page.setViewportSize({width:320,height:600})
  assert.ok(await widthFits(page));await history.locator('button').first().click()
  await details(page).waitFor();await page.keyboard.press('Escape');await details(page).waitFor({state:'hidden'})
  await page.setViewportSize({width:1440,height:900})
  await btn(page,'暂停系列').click();await status.selectOption('paused');await btn(page,nameOf(title)).waitFor()
  await btn(page,'待办').click();assert.equal(await btn(page,title).count(),0)
  await btn(page,'已完成').click();assert.equal(await page.locator('button.task-title').count(),1)
})

test('生产详情：单次转换与未来规则须二次确认；仅本次改期、删除选择及停止重复均可区分',async t=>{
  const {page}=await profile(t,1280,false);await fixed(page);await load(page)
  const first=await run(page,'create',draft('检查样例索引',{dueDate:day}))
  await openTasks(page);await btn(page,first.title).click()
  const d=details(page)
  await field(d,'重复').selectOption('daily');await btn(d,'保存').click()
  assert.equal((await snapshot(page)).series.length,0)
  await btn(d,'确认应用新规则').click();await d.waitFor({state:'hidden'})
  let snap=await snapshot(page);assert.equal(snap.rows[0].id,first.id);assert.equal(snap.series.length,1)
  await btn(page,first.title).click();assert.equal(await field(d,'编辑范围').inputValue(),'this')
  await field(d,'截止日期').fill('2030-05-16');await btn(d,'保存').click();await d.waitFor({state:'hidden'})
  await btn(page,first.title).click();await d.getByText(/本次已调整：2030-05-16/).waitFor()
  await btn(d,'跳过本次').click();await d.waitFor({state:'hidden'})
  await page.getByRole('status').filter({hasText:/已跳过.*下一次：2030-05-07/s}).waitFor()
  snap=await snapshot(page);const skipped=snap.rows.find(r=>r.id===first.id);assert.ok(skipped.skippedAt)
  await btn(page,first.title).click();await field(d,'编辑范围').selectOption('future')
  await field(d,'任务标题').fill('按月核对索引');await field(d,'截止日期').fill('2030-05-31')
  await field(d,'重复').selectOption('monthly');await field(d,'每月安排').selectOption('last')
  await btn(d,'保存').click()
  assert.equal((await snapshot(page)).series[0].rule.kind,'daily')
  await btn(d,'确认应用新规则').click();await d.waitFor({state:'hidden'})
  await btn(page,'按月核对索引').click();await btn(d,'移入回收站').click()
  const decision=page.getByRole('dialog',{name:'如何处理当前重复任务？',exact:true})
  await decision.waitFor();await btn(decision,'移入回收站并暂停').waitFor();await btn(decision,'跳过本次').waitFor()
  await btn(decision,'结束重复').click()
  const stop=page.getByRole('dialog',{name:'结束重复',exact:true});await btn(stop,'保留为单次待办').click()
  await stop.waitFor({state:'hidden'})
  snap=await snapshot(page);validActive(snap);assert.deepEqual(snap.rows.find(r=>r.id===first.id),skipped)
  const oneOff=snap.rows.find(t=>t.title==='按月核对索引');assert.ok(oneOff&&!oneOff.seriesId&&!oneOff.deletedAt)
  assert.equal(snap.series[0].status,'ended')
})

test('生产 DST：纽约春季缺时，单次拒绝；周期保留 02:30、告警按全天，下一实例仍为 02:30',async t=>{
  const {page,context}=await profile(t,1280,false)
  const cdp=await context.newCDPSession(page)
  await cdp.send('Emulation.setTimezoneOverride',{timezoneId:'America/New_York'})
  await page.clock.setFixedTime(new Date('2028-03-12T16:00:00Z')) // local noon, after the spring shift
  await openTasks(page)
  assert.deepEqual(await page.evaluate(()=>[Intl.DateTimeFormat().resolvedOptions().timeZone,
    new Date(2028,2,12,2,30).getHours(),new Date(2028,2,12,12).getDay()]),['America/New_York',3,0])
  const title='夏令时日历测试',d=dialog(page)
  await openCreate(page);await field(d,'新任务标题').fill(title)
  await field(d,'新任务截止日期').fill('2028-03-12');await field(d,'新任务截止时间').fill('02:30')
  await btn(d,'创建任务').click();await d.getByRole('alert').filter({hasText:/没有这个本地时刻/}).waitFor()
  assert.equal((await snapshot(page)).rows.length,0)
  await field(d,'重复').selectOption('daily')
  await d.getByText(/在当前时区不存在.*按全天/).first().waitFor()
  const preview=await datesOf(d);assert.deepEqual(preview,['2028-03-12','2028-03-13','2028-03-14'])
  await btn(d,'创建任务').click();await d.waitFor({state:'hidden'})
  const first=(await snapshot(page)).rows[0]
  assert.deepEqual([first.scheduledDate,first.scheduledTime,first.dueDate,first.dueTime],['2028-03-12','02:30','2028-03-12','02:30'])
  await page.locator('[data-group=today]').getByText(/在当前时区不存在.*按全天/).waitFor()
  await page.getByRole('checkbox',{name:'完成：'+title,exact:true}).press('Space')
  await page.getByRole('status').filter({hasText:/下一次：2028-03-13.*02:30/}).waitFor()
  const snap=await snapshot(page);validActive(snap)
  const next=snap.rows.find(r=>r.id!==first.id)
  assert.deepEqual([next.scheduledDate,next.scheduledTime,next.dueDate,next.dueTime],['2028-03-13','02:30','2028-03-13','02:30'])
  // Advance once more: the first history item no longer has a safe reopening receipt.
  await page.getByRole('checkbox',{name:'完成：'+title,exact:true}).press('Space')
  await page.getByRole('status').filter({hasText:/下一次：2028-03-14.*02:30/}).waitFor()
  const intact=await snapshot(page)
  await btn(page,'已完成').click()
  await page.locator('button.task-title[data-task-id="'+first.id+'"]').click()
  const duplicate=btn(details(page),'另建单次任务'),copy=page.getByRole('dialog',{name:'另建单次任务',exact:true})
  await duplicate.click();await btn(copy,'改为全天并另建单次任务').waitFor()
  assert.equal(await btn(copy,'确认另建单次任务').count(),0)
  assert.deepEqual(await snapshot(page),intact)
  await btn(copy,'取消').click();await duplicate.and(page.locator(':focus')).waitFor()
  await duplicate.click();await btn(copy,'改为全天并另建单次任务').click();await copy.waitFor({state:'hidden'})
  const copied=await snapshot(page),one=copied.rows.filter(t=>!t.seriesId)
  assert.deepEqual(copied.series,intact.series);assert.deepEqual(copied.rows.filter(t=>t.seriesId),intact.rows)
  assert.equal(one.length,1);assert.deepEqual([one[0].title,one[0].dueDate,one[0].dueTime],[title,'2028-03-12',null])

})

// PR #28: both entry points use the same persisted series/occurrence model.
const seriesDialog=p=>p.getByRole('dialog',{name:'添加周期任务',exact:true})
const seriesEntry=p=>btn(p.locator('.task-heading'),'添加周期任务')
async function entryShot(page,file) {
  const dir=process.env.ORBIT_RECURRING_ENTRY_SCREENSHOTS
  if(!dir)return
  await mkdir(dir,{recursive:true});await page.evaluate(()=>document.fonts.ready)
  await page.screenshot({path:join(dir,file+'.png'),animations:'disabled'})
}
async function assertDirectDefaults(d) {
  assert.equal(await field(d,'新任务标题').inputValue(),'')
  assert.equal(await field(d,'新任务截止日期').inputValue(),day)
  assert.equal(await field(d,'重复').inputValue(),'daily')
  assert.equal(await field(d,'重复').locator('option[value=none]').count(),0)
  assert.equal(await field(d,'重复结束方式').inputValue(),'never')
  assert.deepEqual(await datesOf(d),[day,'2030-05-07','2030-05-08'])
}

test('周期板块直建：空态和常驻入口；模板、当前实例与子任务一致，刷新后仍可找到',async t=>{
  const {page}=await profile(t,1440,false);await fixed(page);await openTasks(page)
  await page.setViewportSize({width:1440,height:1050});await theme(page,'light')
  await btn(page,'周期任务').click()
  const entry=seriesEntry(page), first=btn(page,'创建第一个周期任务'), d=seriesDialog(page)
  await first.waitFor();await entryShot(page,'01-desktop-empty')
  await entry.click();await assertDirectDefaults(d)
  await page.keyboard.press('Escape');await d.waitFor({state:'hidden'})
  await entry.and(page.locator(':focus')).waitFor()
  await first.click();await field(d,'新任务标题').and(page.locator(':focus')).waitFor()
  const title='每周整理课程资料', check='核对本周讲义'
  await field(d,'新任务标题').fill(title);await field(d,'新任务备注').fill('每周一整理课程讲义和复习笔记。')
  await field(d,'新任务截止时间').fill('18:30');await field(d,'重复').selectOption('weekly')
  await btn(d,'添加子任务').click();await field(d,'子任务标题 1').fill(check)
  await btn(d,'添加子任务').click();await field(d,'子任务标题 2').fill('归档复习笔记')
  await field(d,'重复').scrollIntoViewIfNeeded();await entryShot(page,'02-desktop-dialog')
  assert.deepEqual((await snapshot(page)).rows,[])
  await btn(d,'创建周期任务').click();await d.waitFor({state:'hidden'})
  await btn(page,nameOf(title)).waitFor()
  assert.equal(await btn(page,'周期任务').getAttribute('aria-pressed'),'true')
  assert.equal(await first.count(),0);await entry.and(page.locator(':focus')).waitFor()
  const saved=await snapshot(page);validActive(saved)
  assert.deepEqual([saved.series.length,saved.rows.length],[1,1])
  const [s]=saved.series, [r]=saved.rows
  assert.deepEqual([r.seriesId,r.dueDate,r.dueTime,s.template.title,s.anchorDate,s.rule],
    [s.id,day,'18:30',title,day,{kind:'weekly',interval:1,weekdays:[1],endDate:null}])
  assert.deepEqual(s.template.subtasks.map(x=>x.title),[check,'归档复习笔记'])
  assert.deepEqual(r.subtasks,s.template.subtasks.map(x=>({...x,completedAt:null})))
  const row=btn(page,nameOf(title));if(await row.getAttribute('aria-expanded')!=='true')await row.click()
  await btn(page,'查看本次任务').waitFor();await entryShot(page,'03-desktop-series')
  await openTasks(page);await btn(page,'周期任务').click();await btn(page,nameOf(title)).waitFor()
  assert.deepEqual(await snapshot(page),saved)
})

test('周期板块直建：自定义后创建并继续重置；保留筛选并显式定位，普通入口仍可选择重复',async t=>{
  const {page}=await profile(t,1280,false);await fixed(page);await openTasks(page)
  await btn(page,'周期任务').click()
  const d=seriesDialog(page), q=field(page,'搜索系列'), status=field(page,'筛选系列状态')
  const first='每三天复习错题',second='每日整理草稿'
  await q.fill('不匹配的关键字');await status.selectOption('paused')
  await seriesEntry(page).click();await field(d,'新任务标题').fill(first)
  await field(d,'新任务备注').fill('检查继续创建时是否重置');await field(d,'新任务截止日期').fill('2030-05-11')
  await field(d,'重复').selectOption('custom');await field(d,'重复间隔').fill('3')
  await btn(d,'添加子任务').click();await field(d,'子任务标题 1').fill('检查例题')
  await btn(d,'创建并继续').click()
  await field(d,'新任务标题').and(page.locator(':focus')).waitFor();await assertDirectDefaults(d)
  assert.equal(await field(d,'新任务备注').inputValue(),'');assert.equal(await field(d,'子任务标题 1').count(),0)
  assert.equal(await field(d,'重复间隔').count(),0)
  await field(d,'新任务标题').fill(second);await field(d,'新任务标题').press('Enter')
  await d.waitFor({state:'hidden'});await btn(page,'查看系列').waitFor()
  assert.equal(await q.inputValue(),'不匹配的关键字');assert.equal(await status.inputValue(),'paused')
  assert.equal(await btn(page,nameOf(second)).count(),0)
  await btn(page,'查看系列').click();await btn(page,nameOf(second)).and(page.locator(':focus')).waitFor()
  assert.equal(await btn(page,nameOf(second)).getAttribute('aria-expanded'),'true')
  assert.equal(await btn(page,'周期任务').getAttribute('aria-pressed'),'true')
  assert.equal(await q.inputValue(),'');assert.equal(await status.inputValue(),'all')
  let saved=await snapshot(page);validActive(saved);assert.deepEqual([saved.series.length,saved.rows.length],[2,2])
  assert.deepEqual(saved.series.find(s=>s.template.title===first).rule,{kind:'daily',interval:3,endDate:null})
  assert.deepEqual(saved.series.find(s=>s.template.title===second).rule,daily())
  await btn(page,'待办').click();const normal=dialog(page)
  for(const [title,mode] of [['普通课程提醒','none'],['日常复盘','daily']]){
    await openCreate(page);assert.equal(await field(normal,'重复').inputValue(),'none')
    assert.equal(await field(normal,'新任务截止日期').inputValue(),'')
    await field(normal,'新任务标题').fill(title)
    if(mode!=='none'){await field(normal,'新任务截止日期').fill(day);await field(normal,'重复').selectOption(mode)}
    await btn(normal,'创建任务').click();await normal.waitFor({state:'hidden'})
  }
  saved=await snapshot(page);validActive(saved)
  assert.deepEqual([saved.series.length,saved.rows.length],[3,4])
  assert.equal(saved.rows.filter(x=>!x.seriesId).length,1)
  assert.equal(saved.rows.find(x=>!x.seriesId).title,'普通课程提醒')
})

test('周期板块直建：窄屏校验、草稿保护和模拟配额失败重试，不生成普通或重复记录',async t=>{
  const {page}=await profile(t,390,false);await fixed(page);await openTasks(page)
  await page.setViewportSize({width:390,height:844});await theme(page,'dark');await btn(page,'周期任务').click()
  const d=seriesDialog(page), title='每日整理学习笔记'
  await btn(page,'创建第一个周期任务').waitFor();assert.ok(await widthFits(page));await entryShot(page,'04-narrow-empty')
  await seriesEntry(page).click();await assertDirectDefaults(d)
  await field(d,'新任务标题').fill(title)
  await page.keyboard.press('Escape');await btn(page,'继续编辑').click()
  assert.equal(await field(d,'新任务标题').inputValue(),title)
  await field(d,'新任务截止日期').fill('');await btn(d,'创建周期任务').click()
  await d.locator('[aria-invalid=true], [data-recurrence-error]').first().waitFor()
  assert.deepEqual((await snapshot(page)).series,[]);assert.deepEqual((await snapshot(page)).rows,[])
  await field(d,'新任务截止日期').fill('2030-05-07');await field(d,'新任务截止时间').fill('20:30')
  await field(d,'重复').scrollIntoViewIfNeeded();await visibleButtonInFrame(page,btn(d,'创建周期任务'))
  assert.ok(await widthFits(page));await entryShot(page,'05-narrow-dialog')
  await page.evaluate(()=>{
    const orig=IDBObjectStore.prototype.add
    IDBObjectStore.prototype.add=function(...args){
      if(this.transaction.db.name==='orbit.workspace'&&this.name==='tasks'&&window.directCreateTestFault){
        window.directCreateTestFaultFired=true;throw new DOMException('simulated quota','QuotaExceededError')
      }
      return orig.apply(this,args)
    }
    window.directCreateTestFault=true
  })
  await btn(d,'创建周期任务').click();await d.getByRole('alert').first().waitFor()
  assert.equal(await page.evaluate(()=>!!window.directCreateTestFaultFired),true)
  assert.equal(await field(d,'新任务标题').inputValue(),title);assert.equal(await field(d,'重复').inputValue(),'daily')
  assert.equal(await field(d,'新任务截止日期').inputValue(),'2030-05-07')
  assert.deepEqual((await snapshot(page)).series,[]);assert.deepEqual((await snapshot(page)).rows,[])
  await page.evaluate(()=>{window.directCreateTestFault=false})
  await btn(d,'创建周期任务').evaluate(b=>{b.click();b.click()});await d.waitFor({state:'hidden'})
  await btn(page,nameOf(title)).waitFor();const snap=await snapshot(page);validActive(snap)
  assert.deepEqual([snap.series.length,snap.rows.length],[1,1])
  assert.deepEqual([snap.rows[0].scheduledDate,snap.rows[0].scheduledTime],['2030-05-07','20:30'])
  assert.ok(await widthFits(page));await entryShot(page,'06-narrow-series')
})
