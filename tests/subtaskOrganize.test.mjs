// Issue #29. All UI paths use the production build in an isolated offline Chromium profile.
// IDB reads are an independent oracle for stable IDs, completedAt and database revisions.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { before, test } from 'node:test'
import { build } from 'vite'
import { origin, profile } from './browserProfile.mjs'

const button = (p,name) => p.getByRole('button',{name,exact:true})
const label = (p,name) => p.getByLabel(name,{exact:true})
const dialog = (p,name) => p.getByRole('dialog',{name,exact:true})
const detail = p => dialog(p,'任务详情')
const titleField = (d,n) => label(d,'子任务标题 '+n)
const handle = (d,n) => button(d,'拖动排序子任务 '+n)
const input = d => label(d,'每行一个子任务')
const joinButton = d => d.getByRole('button',{name:/^加入\s*\d+\s*项$/})
const titles = d => d.getByRole('textbox',{name:/^子任务标题 \d+$/}).evaluateAll(nodes=>nodes.map(e=>e.value))
const ids = d => d.locator('[data-subtask-row]').evaluateAll(nodes=>nodes.map(e=>e.dataset.subtaskRow))
let service
before(async ()=>{
  const result=await build({configFile:false,logLevel:'error',build:{write:false,
    lib:{entry:resolve('src/tasks/taskService.ts'),name:'organizeQA',formats:['iife']}}})
  service=(Array.isArray(result)?result[0]:result).output.find(x=>x.type==='chunk').code
})
async function prepare(t,width=1440){
  const profileData=await profile(t,width,false),p=profileData.page
  await p.clock.setFixedTime(new Date('2030-05-06T12:00:00'))
  await p.setViewportSize({width,height:width===320?710:1080})
  await p.emulateMedia({colorScheme:'light',reducedMotion:'reduce'})
  await p.goto(origin);await p.addScriptTag({content:service})
  return profileData
}
const createSeed=(p,title,subtasks)=>p.evaluate(([title,subtasks])=>organizeQA.taskService.create(
  {title,notes:'',dueDate:null,dueTime:null,priority:'medium',subtasks}),[title,subtasks])
async function enterTasks(p){
  await p.goto(origin)
  const card=p.locator('.module-card[data-module=tasks]');await card.waitFor({timeout:45000});await card.click()
  await p.locator('.task-heading button:not(:disabled)').first().waitFor()
}
async function snapshot(p){
  return p.evaluate(async()=>{
    const req=r=>new Promise((y,n)=>{r.onsuccess=()=>y(r.result);r.onerror=()=>n(r.error)})
    const db=await req(indexedDB.open('orbit.workspace'))
    try{
      const tx=db.transaction(['tasks','recurringSeries'])
      const [tasks,series]=await Promise.all(['tasks','recurringSeries'].map(x=>req(tx.objectStore(x).getAll())))
      return {tasks,series,version:db.version}
    }finally{db.close()}
  })
}
async function openCreate(p,series=false){
  const name=series?'添加周期任务':'添加任务'
  if(series)await button(p,'周期任务').click()
  await button(p.locator('.task-heading'),name).click()
  return dialog(p,name)
}
async function bulk(d,raw){
  await button(d,'批量添加').click()
  await input(d).fill(raw)
}
async function shot(p,name){
  const dir=process.env.ORBIT_ORGANIZE_SCREENSHOTS
  if(!dir)return
  await mkdir(dir,{recursive:true});await p.evaluate(()=>document.fonts.ready)
  for(const ext of ['jpg','png'])await p.screenshot({path:join(dir,'issue29-'+name+'.'+ext),animations:'disabled',
    ...(ext==='jpg'?{quality:85}:{})})
}
const point=(rect,fx=.5,fy=.5)=>({x:rect.x+rect.width*fx,y:rect.y+rect.height*fy})
const bounds=async locator=>{const box=await locator.boundingBox();assert.ok(box,'visible bounding box');return box}
async function startDrag(p,d,n){
  const h=handle(d,n);await h.scrollIntoViewIfNeeded()
  const pos=point(await bounds(h));await p.mouse.move(pos.x,pos.y);await p.mouse.down()
  await p.mouse.move(pos.x+9,pos.y,{steps:3})
  await p.locator('[data-subtask-ghost]').waitFor()
  return pos
}
async function moveTo(p,d,n,end=false){
  const r=await bounds(d.locator('[data-subtask-row]').nth(n-1)),pos=point(r,.42,end?.88:.12)
  await p.mouse.move(pos.x,pos.y,{steps:8});await p.locator('[data-subtask-insert]').waitFor()
}
async function paste(locator,text,start,end=start){
  await locator.focus()
  await locator.evaluate((e,[text,start,end])=>{
    e.setSelectionRange(start,end)
    const data=new DataTransfer();data.setData('text/plain',text)
    e.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:data}))
  },[text,start,end])
}
async function focusIs(p,locator){await locator.and(p.locator(':focus')).waitFor()}
async function theme(p,dark){
  const s=dark?'dark':'light';await p.emulateMedia({colorScheme:s,reducedMotion:'reduce'})
  await p.waitForFunction(s=>document.documentElement.dataset.theme===s,s)
}
const concise = a => a.map(({id,title})=>({id,title}))

test('真实入口：批量创建 → 勾选 → 整理 → 鼠标移至首尾；同名项 ID/完成时间、列表与刷新一致',async t=>{
  const {page:p}=await prepare(t);await enterTasks(p)
  const d=await openCreate(p);await label(d,'新任务标题').fill('提交设计报告')
  const raw='• 查资料\n- [x] 绘图\n1. 绘图'
  await bulk(d,raw);await joinButton(d).waitFor()
  assert.match(await d.innerText(),/3\s*\/\s*100/);assert.match(await d.innerText(),/同名|重复/)
  await input(d).scrollIntoViewIfNeeded();await shot(p,'01-bulk-preview')
  await joinButton(d).click();assert.deepEqual(await titles(d),['查资料','绘图','绘图'])
  assert.equal((await snapshot(p)).tasks.length,0)
  await button(d,'创建任务').click();await d.waitFor({state:'hidden'})
  const before=(await snapshot(p)).tasks[0]
  assert.equal(new Set(before.subtasks.map(x=>x.id)).size,3);assert.ok(before.subtasks.every(x=>x.completedAt===null))
  // Reopen after creation: the short-lived creation banner must not move our pointer target mid-screenshot.
  await enterTasks(p)
  const expanded=button(p,'收起子任务：提交设计报告')
  await button(p,'展开子任务：提交设计报告').click()
  await p.getByRole('checkbox',{name:'子任务：绘图',exact:true}).nth(1).press('Space')
  await expanded.filter({hasText:/1\s*\/\s*3/}).waitFor()
  const saved=(await snapshot(p)).tasks[0];const original=saved.subtasks;assert.ok(original[2].completedAt)
  const organize=button(p,'整理子任务')
  await organize.click();const edit=detail(p)
  await edit.waitFor();assert.ok(await edit.locator('.subtask-fields').evaluate(el=>el.contains(document.activeElement)))
  await startDrag(p,edit,3);await moveTo(p,edit,1)
  const placeholder=await bounds(edit.locator('[data-subtask-placeholder]')),ghost=await bounds(p.locator('[data-subtask-ghost]'))
  assert.ok(Math.abs(ghost.width-placeholder.width)<=2);assert.ok(Math.abs(ghost.height-placeholder.height)<=2)
  // A transient banner can move the entire list without firing a pointermove/scroll event.
  // Move it by a controlled 6px, then restore it before the genuine screenshot.
  const list=edit.locator('.subtask-edit-list'),line=p.locator('[data-subtask-insert]')
  const y=(await bounds(line)).y
  await list.evaluate(el=>{el.style.transform='translateY(-6px)'})
  await p.waitForFunction(y=>Math.abs(document.querySelector('[data-subtask-insert]').getBoundingClientRect().y-(y-6))<1,y)
  assert.deepEqual((await snapshot(p)).tasks[0],saved)
  await list.evaluate(el=>el.style.removeProperty('transform'))
  await p.waitForFunction(y=>Math.abs(document.querySelector('[data-subtask-insert]').getBoundingClientRect().y-y)<1,y)
  await shot(p,'02-drag-landing');await p.mouse.up()
  const a=original.map(x=>x.id);assert.deepEqual(await ids(edit),[a[2],a[0],a[1]])
  await startDrag(p,edit,1);await moveTo(p,edit,3,true);await p.mouse.up();assert.deepEqual(await ids(edit),a)
  await handle(edit,3).press('ArrowUp');await focusIs(p,handle(edit,2));await button(edit,'上移子任务 2').click()
  assert.deepEqual(await ids(edit),[a[2],a[0],a[1]]);assert.equal(await button(edit,'上移子任务 1').isDisabled(),true)
  assert.equal(await button(edit,'下移子任务 3').isDisabled(),true)
  assert.match(await edit.locator('[aria-live]').allTextContents().then(x=>x.join(' ')),/绘图.*第\s*1\s*项.*3\s*项/)
  assert.deepEqual((await snapshot(p)).tasks[0],saved)
  await theme(p,true);await shot(p,'03-keyboard-dark')
  await button(edit,'保存').click();await edit.waitFor({state:'hidden'});await expanded.waitFor()
  await focusIs(p,organize)
  await enterTasks(p);await button(p,'展开子任务：提交设计报告').click()
  assert.deepEqual((await snapshot(p)).tasks[0].subtasks,[original[2],original[0],original[1]])
  assert.ok(await p.getByRole('checkbox',{name:'子任务：绘图',exact:true}).first().isChecked())
  assert.equal(await p.getByRole('checkbox',{name:'子任务：绘图',exact:true}).last().isChecked(),false)
})

test('选区多行粘贴：Esc 恢复原行和选区；保证单行身份，批次重排、编辑确认与精确撤销',async t=>{
  const {page:p}=await prepare(t);const old=await createSeed(p,'校订汇报',[{id:'a',title:'左原右'},{id:'b',title:'旧项'}])
  const other=await createSeed(p,'另一份质量记录',[{id:'independent',title:'不应串入'}])
  await enterTasks(p);await button(p,old.title).click();const d=detail(p),first=titleField(d,1)
  await paste(first,'新\r\n后',1,2);assert.equal(await input(d).inputValue(),'左新\n后右')
  await input(d).press('Escape');await input(d).waitFor({state:'hidden'});await focusIs(p,first)
  assert.deepEqual(await first.evaluate(e=>[e.value,e.selectionStart,e.selectionEnd]),['左原右',1,2])
  assert.deepEqual((await snapshot(p)).tasks.find(x=>x.id===old.id),old)
  await button(p,other.title).click();await focusIs(p,input(d));assert.deepEqual(await ids(d),['a','b'])
  assert.equal(await input(d).inputValue(),'左新\n后右')
  await joinButton(d).click();assert.deepEqual(await titles(d),['左新','旧项','后右'])
  const added=(await ids(d))[2];assert.notEqual(added,'a')
  assert.deepEqual((await ids(d)).slice(0,2),['a','b'])
  await button(d,'上移子任务 3').click();await titleField(d,2).fill('后来编辑');await titleField(d,3).fill('保留此编辑')
  const undo=button(d,'撤销本次添加')
  let asked=0;p.once('dialog',x=>{asked++;return x.dismiss()});await undo.click()
  assert.equal(asked,1);assert.deepEqual(await titles(d),['左新','后来编辑','保留此编辑'])
  p.once('dialog',x=>x.accept());await undo.click();assert.deepEqual(await ids(d),['a','b'])
  assert.deepEqual(await titles(d),['左原右','保留此编辑'])
  await button(d,'保存').click();await d.waitFor({state:'hidden'})
  const both=(await snapshot(p)).tasks,after=both.find(x=>x.id===old.id);assert.deepEqual(after.subtasks.map(x=>x.title),['左原右','保留此编辑'])
  assert.deepEqual(both.find(x=>x.id===other.id),other);await button(p,other.title).click();assert.deepEqual(await ids(d),['independent']);assert.equal(await undo.count(),0)
})

test('中文选词和父级草稿：回车换行，切换标记、原始行号，重复提交只加一次，创建并继续仅在成功后重置',async t=>{
  const {page:p}=await prepare(t);await enterTasks(p);const d=await openCreate(p),box=input(d)
  await label(d,'新任务标题').fill('编制测试说明');await bulk(d,'- [x] 说明\n\n1. 核对\nC++\n3.14\n2026-12-25')
  const marker=label(d,'去除列表标记');await marker.uncheck();assert.match(await d.innerText(),/- \[x\] 说明/);await marker.check()
  await box.evaluate(e=>{
    e.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true,data:'中'}))
    e.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,cancelable:true,key:'Enter',ctrlKey:true,isComposing:true,keyCode:229}))
    e.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'中'}))
  })
  assert.equal(await box.isVisible(),true);assert.equal((await snapshot(p)).tasks.length,0)
  await box.press('End');await box.press('Enter');assert.ok((await box.inputValue()).endsWith('\n'))
  await button(d,'创建并继续').click();await focusIs(p,box);assert.equal((await snapshot(p)).tasks.length,0)
  await box.press('Escape');await box.waitFor({state:'hidden'})
  await button(d,'关闭添加任务').click();await focusIs(p,box);assert.match(await box.inputValue(),/3\.14/)
  // Two key commands in the same turn can never append twice; a stale click must also be harmless.
  await box.evaluate(e=>{for(let i=0;i<2;i++)e.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',metaKey:true,bubbles:true,cancelable:true}))})
  assert.deepEqual(await titles(d),['说明','核对','C++','3.14','2026-12-25'])
  await button(d,'关闭添加任务').click();await button(dialog(p,'放弃未保存的草稿？'),'继续编辑').click()
  await p.evaluate(()=>{const old=IDBObjectStore.prototype.add
    IDBObjectStore.prototype.add=function(...args){if(this.transaction.db.name==='orbit.workspace'&&window.failBatchOnce){
      window.failBatchOnce=false;window.batchFaultFired=true;throw new DOMException('synthetic','QuotaExceededError')}
      return old.apply(this,args)};window.failBatchOnce=true})
  await button(d,'创建并继续').click();await d.getByRole('alert').filter({hasText:/存储|空间/}).waitFor()
  assert.equal(await p.evaluate(()=>window.batchFaultFired),true);assert.equal((await snapshot(p)).tasks.length,0)
  assert.equal(await button(d,'撤销本次添加').count(),1)
  await button(d,'创建并继续').click();await focusIs(p,label(d,'新任务标题'))
  assert.equal(await label(d,'新任务标题').inputValue(),'');assert.equal(await button(d,'撤销本次添加').count(),0)
  assert.equal((await snapshot(p)).tasks[0].subtasks.length,5)
})

test('98 项加 2/3 项、200/201 个 Unicode 字符、预览外错误行、无效标记和空行均不截断或部分写入',async t=>{
  const {page:p}=await prepare(t);const base=await createSeed(p,'百项检查表',
    Array.from({length:98},(_,i)=>({id:'r'+i,title:'资料编号 '+String(i+1).padStart(2,'0')})))
  await enterTasks(p);await button(p,base.title).click();const d=detail(p),box=input(d)
  await bulk(d,'交叉核对\n\n完成归档\n附加说明')
  const group=d.getByRole('group',{name:'批量添加子任务'})
  assert.match(await group.innerText(),/第\s*4\s*行/);assert.match(await group.innerText(),/2\s*(个|项)/)
  assert.equal(await joinButton(d).isDisabled(),true);assert.match(await group.innerText(),/101\s*\/\s*100/)
  await group.scrollIntoViewIfNeeded();await shot(p,'04-over-limit');assert.equal(await box.inputValue(),'交叉核对\n\n完成归档\n附加说明')
  await box.fill('  \n \n');assert.equal(await joinButton(d).isDisabled(),true)
  await box.fill('\n- [x] ');assert.match(await group.innerText(),/第\s*2\s*行/);assert.equal(await joinButton(d).isDisabled(),true)
  const emoji='📘'.repeat(200);await box.fill(emoji+'📘')
  assert.match(await group.innerText(),/200/);assert.equal(await joinButton(d).isDisabled(),true)
  const extra=Array.from({length:13},(_,i)=>'步骤 '+(i+1)).join('\n')+'\n\n'+emoji+'📘'
  await box.fill(extra);await button(d,'下一页').click();assert.match(await group.innerText(),/第\s*15\s*行/);assert.equal(await box.inputValue(),extra)
  await box.fill(emoji+'\n最终归档');await joinButton(d).click()
  assert.equal((await ids(d)).length,100);assert.equal(await titleField(d,99).inputValue(),emoji)
  assert.deepEqual((await snapshot(p)).tasks[0],base)
  await button(d,'保存').click();await d.waitFor({state:'hidden'})
  const after=(await snapshot(p)).tasks[0];assert.deepEqual(after.subtasks.slice(0,98),base.subtasks)
  assert.deepEqual(after.subtasks.slice(-2).map(x=>x.title),[emoji,'最终归档'])
})

test('手柄阈值、原地、越界、Esc 和 pointercancel 不会改序；100 项清单边缘自动滚动确实停止',async t=>{
  const {page:p}=await prepare(t);const before=await createSeed(p,'长清单定位',
    Array.from({length:100},(_,i)=>({id:'n'+i,title:i===1?'需要自然折行的长标题。'.repeat(14):'合成步骤 '+i})))
  await enterTasks(p);await button(p,before.title).click();const d=detail(p),h=handle(d,1)
  await h.scrollIntoViewIfNeeded();const pos=point(await bounds(h));await p.mouse.move(pos.x,pos.y);await p.mouse.down()
  await p.mouse.move(pos.x+2,pos.y);assert.equal(await p.locator('[data-subtask-ghost]').count(),0);await p.mouse.up()
  const original=await ids(d);assert.deepEqual(original,before.subtasks.map(x=>x.id))
  await startDrag(p,d,1);await p.mouse.up();assert.deepEqual(await ids(d),original)
  await startDrag(p,d,1);await moveTo(p,d,3,true);await p.keyboard.press('Escape');await p.mouse.up()
  await p.locator('[data-subtask-ghost]').waitFor({state:'hidden'});assert.deepEqual(await ids(d),original)
  await startDrag(p,d,1);await p.mouse.move(1,1,{steps:8});await p.mouse.up()
  assert.deepEqual(await ids(d),original)
  await startDrag(p,d,1);await moveTo(p,d,3,true)
  await h.evaluate(el=>el.dispatchEvent(new PointerEvent('pointercancel',{bubbles:true,pointerId:1,pointerType:'mouse'})));await p.mouse.up()
  assert.deepEqual(await ids(d),original)
  const body=d.locator('.task-detail-body')
  await startDrag(p,d,1);const b=await bounds(body),list=await bounds(d.locator('.subtask-edit-list')),y=b.y+b.height-12
  const previous=await body.evaluate(e=>e.scrollTop)
  await p.mouse.move(list.x+list.width*.45,y,{steps:8})
  await p.waitForFunction(v=>document.querySelector('.task-detail-body').scrollTop>v+45,previous)
  await p.keyboard.press('Escape');await p.mouse.up();await p.locator('[data-subtask-ghost]').waitFor({state:'hidden'})
  const samples=await body.evaluate(e=>new Promise(resolve=>{
    const out=[];let i=0;function sample(){out.push(e.scrollTop);if(++i===8)resolve(out);else requestAnimationFrame(sample)}requestAnimationFrame(sample)
  }));assert.equal(new Set(samples.slice(-4)).size,1)
  assert.equal(await button(d,'保存').isDisabled(),true);assert.deepEqual(await ids(d),original)
  assert.deepEqual((await snapshot(p)).tasks[0],before)
})

test('320px 模拟触屏：正文可纵向滚动，只有手柄启拖；百项草稿越过不等高行，取消/保存不误勾选',async t=>{
  const {page:p,context}=await prepare(t,320);const before=await createSeed(p,'移动端清单核对',
    Array.from({length:100},(_,i)=>({id:'t'+i,title:i===3?'这一项应当自然折行以便完整阅读。'.repeat(6):'测试记录 '+i})))
  const cdp=await context.newCDPSession(p)
  await cdp.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:2})
  await enterTasks(p);await theme(p,true);await button(p,before.title).click();const d=detail(p)
  const body=d.locator('.task-detail-body'),start=titleField(d,5)
  await start.scrollIntoViewIfNeeded()
  const at=point(await bounds(start)),startScroll=await body.evaluate(e=>e.scrollTop)
  const touch=(type,points)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:points.map(q=>({...q,id:1,radiusX:2,radiusY:2}))})
  await touch('touchStart',[at])
  for(let i=1;i<=8;i++)await touch('touchMove',[{x:at.x,y:at.y-i*12}])
  await touch('touchEnd',[])
  await p.waitForFunction(s=>document.querySelector('.task-detail-body').scrollTop>s+20,startScroll)
  assert.equal(await p.locator('[data-subtask-ghost]').count(),0);assert.equal(await button(d,'保存').isDisabled(),true)
  await handle(d,3).scrollIntoViewIfNeeded()
  const from=point(await bounds(handle(d,3))),row=await bounds(d.locator('[data-subtask-row]').nth(3))
  const dest=point(row,.3,.8);await touch('touchStart',[from]);await touch('touchMove',[{x:from.x+10,y:from.y}])
  await p.locator('[data-subtask-ghost]').waitFor();await touch('touchMove',[dest])
  await p.locator('[data-subtask-insert]').waitFor();await touch('touchEnd',[])
  const expected=before.subtasks.slice();[expected[2],expected[3]]=[expected[3],expected[2]]
  assert.deepEqual(await ids(d),expected.map(x=>x.id));assert.deepEqual((await snapshot(p)).tasks[0],before)
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));assert.ok(await d.evaluate(e=>e.scrollWidth<=e.clientWidth+1))
  const save=await bounds(button(d,'保存'));assert.ok(save.y>=0&&save.y+save.height<=711)
  await handle(d,4).focus();await shot(p,'05-narrow-touch')
  await button(d,'保存').click();await d.waitFor({state:'hidden'});assert.deepEqual((await snapshot(p)).tasks[0].subtasks,expected)
})

test('专用周期入口和双范围：未确认文本守卫、旧历史不变，本期同名项的时间与模板 ID 独立传递',async t=>{
  const {page:p}=await prepare(t,320);await enterTasks(p);await theme(p,true)
  const add=await openCreate(p,true);await label(add,'新任务标题').fill('每周整理设计记录')
  await bulk(add,'查资料\n绘图\n绘图');await button(add,'创建周期任务').click();await focusIs(p,input(add))
  await input(add).press('Escape');await input(add).waitFor({state:'hidden'});await button(add,'恢复批量输入').click()
  assert.equal(await input(add).inputValue(),'查资料\n绘图\n绘图')
  await input(add).press('Control+Enter');await button(add,'上移子任务 2').click();assert.deepEqual(await titles(add),['绘图','查资料','绘图'])
  await button(add,'创建周期任务').click();await add.waitFor({state:'hidden'})
  const {tasks:[orig],series:[series]}=await snapshot(p);const origIds=orig.subtasks.map(x=>x.id);assert.notEqual(origIds[0],origIds[2])
  assert.deepEqual(series.template.subtasks,concise(orig.subtasks))
  await button(p,'待办').click();await button(p,'展开子任务：'+orig.title).click()
  await p.getByRole('checkbox',{name:'子任务：绘图',exact:true}).nth(1).press('Space')
  await button(p,'收起子任务：'+orig.title).filter({hasText:/1\s*\/\s*3/}).waitFor()
  const checked=(await snapshot(p)).tasks[0];assert.ok(checked.subtasks[2].completedAt);assert.equal(checked.subtasks[0].completedAt,null)
  await button(p,'整理子任务').click();const d=detail(p),scope=label(d,'编辑范围')
  await bulk(d,'本期临时清单');assert.equal(await scope.inputValue(),'this')
  await scope.selectOption('future');assert.equal(await scope.inputValue(),'this')
  assert.equal(await input(d).inputValue(),'本期临时清单');await joinButton(d).click()
  await button(d,'上移子任务 3').click();await button(d,'上移子任务 2').click()
  await button(d,'保存').click();await d.waitFor({state:'hidden'})
  const first=(await snapshot(p)).tasks[0];assert.deepEqual((await snapshot(p)).series[0].template,series.template)
  assert.deepEqual(first.subtasks.slice(0,3),[checked.subtasks[2],checked.subtasks[0],checked.subtasks[1]])
  await enterTasks(p);await button(p,orig.title).click();await scope.selectOption('future')
  assert.deepEqual(await ids(d),origIds)
  await bulk(d,'编制新说明');await joinButton(d).click();await button(d,'上移子任务 3').click();await button(d,'上移子任务 2').click()
  await button(d,'保存').click();const preview=d.getByRole('region',{name:'子任务模板变更预览'})
  await preview.waitFor();assert.match(await preview.innerText(),/本期临时清单/);assert.deepEqual((await snapshot(p)).tasks[0],first)
  // Simulate failure of the second store: the preceding tasks.put must roll back as well.
  const beforeFailure=await snapshot(p)
  await p.evaluate(()=>{const put=IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put=function(...args){if(window.batchFailSeries&&this.transaction.db.name==='orbit.workspace'&&this.name==='recurringSeries'){
      window.batchFailSeries=false;window.seriesFaultFired=true;throw new DOMException('synthetic','QuotaExceededError')}
      return put.apply(this,args)};window.batchFailSeries=true})
  await button(d,'确认应用新规则').click();await d.getByRole('alert').filter({hasText:/空间|存储/}).waitFor()
  assert.equal(await p.evaluate(()=>window.seriesFaultFired),true);assert.deepEqual(await snapshot(p),beforeFailure)
  assert.equal((await titles(d)).at(-1),'编制新说明')
  if(await button(d,'保存').isVisible())await button(d,'保存').click()
  await button(d,'确认应用新规则').click();await d.waitFor({state:'hidden'})
  const active=(await snapshot(p)).tasks[0],template=(await snapshot(p)).series[0].template.subtasks
  assert.deepEqual(concise(active.subtasks),template);assert.equal(active.subtasks[0].completedAt,checked.subtasks[2].completedAt)
  await button(p,orig.title).click();await button(d,'跳过本次').click();await d.waitFor({state:'hidden'})
  const advanced=await snapshot(p),history=advanced.tasks.find(x=>x.id===orig.id),next=advanced.tasks.find(x=>x.id!==orig.id)
  assert.ok(history.skippedAt);assert.deepEqual(history.subtasks,active.subtasks)
  assert.deepEqual(next.subtasks,template.map(x=>({...x,completedAt:null})))
  await button(p,orig.title).click();await scope.selectOption('future');await bulk(d,'下期独立检查')
  await joinButton(d).click();await button(d,'保存').click();await button(d,'确认应用新规则').click();await d.waitFor({state:'hidden'})
  assert.deepEqual((await snapshot(p)).tasks.find(x=>x.id===orig.id),history)
  await button(p,'周期任务').click();await button(p,'查看系列：'+orig.title).click()
  await p.locator('.task-series-history li button').first().click();await d.waitFor()
  await d.locator('summary[aria-label="查看子任务明细"]').click();assert.equal(await button(d,'批量添加').count(),0)
  assert.equal(await d.locator('[data-subtask-handle]').count(),0)
})

test('两个真实标签页：A 草稿加入+重排不覆盖 B 的新勾选，重新核对后可保存',async t=>{
  const {page:a,tab}=await prepare(t),saved=await createSeed(a,'跨页检查',[{id:'first',title:'同名步骤'},{id:'second',title:'同名步骤'}])
  const b=await tab({enterApp:false});await Promise.all([enterTasks(a),enterTasks(b)])
  await button(a,saved.title).click();const edit=detail(a);await bulk(edit,'本期补充')
  await joinButton(edit).click();await button(edit,'上移子任务 2').click()
  const pending=await ids(edit)
  await button(b,'展开子任务：'+saved.title).click();await b.getByRole('checkbox',{name:'子任务：同名步骤',exact:true}).last().press('Space')
  await button(b,'收起子任务：'+saved.title).filter({hasText:/1\s*\/\s*2/}).waitFor()
  await edit.getByRole('alert').filter({hasText:/其他位置更改/}).waitFor()
  assert.deepEqual(await ids(edit),pending);assert.equal(await button(edit,'保存').isDisabled(),true)
  const remote=(await snapshot(b)).tasks[0];assert.equal(remote.revision,saved.revision+1);assert.ok(remote.subtasks[1].completedAt)
  a.once('dialog',x=>x.accept());await button(edit,'重新加载最新版本').click()
  assert.deepEqual(await ids(edit),['first','second']);assert.equal(await button(edit,'撤销本次添加').count(),0)
  await bulk(edit,'重新核对后添加');await joinButton(edit).click();await button(edit,'上移子任务 2').click()
  await button(edit,'保存').click();await edit.waitFor({state:'hidden'})
  const final=(await snapshot(b)).tasks[0]
  assert.deepEqual(final.subtasks.slice(0,2),[remote.subtasks[1],remote.subtasks[0]]);assert.equal(final.subtasks[2].title,'重新核对后添加')
})
