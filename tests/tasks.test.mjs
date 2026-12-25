// Issue #21: exercise production UI through both Dashboard and navigation, offline.
// Only fresh disposable browser contexts and deliberately fictional task/file text.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { build } from 'vite'
import { ZipReader, Uint8ArrayReader, Uint8ArrayWriter } from '@zip.js/zip.js'
import test from 'node:test'
import { profile, enter as enterLibrary, origin } from './browserProfile.mjs'

const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const field = (scope, name) => scope.getByLabel(name, {exact:true})
const quick = p => field(p, '快速添加任务')
const row = (p, title) => button(p, title)
const check = (p, title, completed = false) =>
  p.getByRole('checkbox', {name:(completed ? '重新打开：' : '完成：') + title, exact:true})
const visible = locator => locator.waitFor({state:'visible'})
const hidden = locator => locator.waitFor({state:'hidden'})
const focused = locator => locator.evaluate(el => document.activeElement === el)

async function enterTasks(page) {
  await page.goto(origin)
  const card = page.locator('.module-card[data-module=tasks]')
  await card.waitFor({timeout:45_000})
  await card.click()
  await visible(quick(page))
  // Wait for explicit ready/error output, not merely the composer shell. In
  // particular, opening IndexedDB ourselves before Dexie's schema exists could
  // create an empty database in a fresh profile and invalidate the test.
  await page.waitForFunction(() => {
    const form = document.querySelector('[aria-label="快速添加"]')
    const add = [...(form?.querySelectorAll('button') ?? [])].find(b => b.textContent === '添加')
    return (add && !add.disabled) || document.querySelector('.task-scroll [role=alert]')
  })
}
async function add(page, name) {
  const q = quick(page)
  await q.fill(name)
  await q.press('Enter')
  await visible(row(page, name.trim()))
  return row(page, name.trim())
}
async function nav(page, name) {
  const link = page.getByRole('navigation', {name:'主导航'}).getByRole('button', {name})
  if (!(await link.isVisible())) await button(page, '打开导航').click()
  await link.click()
}
async function stores(page) {
  return page.evaluate(async () => {
    const open = indexedDB.open('orbit.workspace')
    const db = await new Promise((res, rej) => {
      open.onsuccess = () => res(open.result); open.onerror = () => rej(open.error)
    })
    try {
      const req = db.transaction('tasks').objectStore('tasks').getAll()
      const rows = await new Promise((res, rej) => {
        req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error)
      })
      return {names:[...db.objectStoreNames], rows}
    } finally { db.close() }
  })
}
async function screenshot(page, name) {
  const dir = process.env.ORBIT_TASK_SCREENSHOTS
  if (!dir) return
  await mkdir(dir, {recursive:true})
  await page.evaluate(() => document.fonts.ready)
  for (const ext of ['png', 'jpg']) await page.screenshot({
    path:join(dir, 'issue21-' + name + '.' + ext),
    ...(ext === 'jpg' ? {quality:82} : {}), animations:'disabled',
  })
}
async function seedAndReopen(page, fixtures) {
  // Native IndexedDB does not emit Dexie's cross-tab mutations. Re-enter to load this
  // deterministic benchmark/demo fixture; actual mutation and subscription tests use UI.
  await page.evaluate(async fixtures => {
    const open = indexedDB.open('orbit.workspace')
    const db = await new Promise((res, rej) => {
      open.onsuccess = () => res(open.result); open.onerror = () => rej(open.error)
    })
    try {
      const tx = db.transaction('tasks', 'readwrite')
      const done = new Promise((res, rej) => {
        tx.oncomplete = res; tx.onabort = () => rej(tx.error)
      })
      const store = tx.objectStore('tasks')
      fixtures.forEach((item,i) => store.add({
        id:'synthetic-' + i, notes:'', priority:'medium', dueDate:null, dueTime:null, projectId:null,
        createdAt:1_800_000_000_000 + i, updatedAt:1_800_000_000_000 + i,
        completedAt:null, deletedAt:null, revision:1, ...item,
      }))
      await done
    } finally { db.close() }
  }, fixtures)
  await enterTasks(page)
}

test('Tasks 入口、中文选词/长按、快速添加三条、写入去重和刷新持久化', async t => {
  const {page} = await profile(t, 1280, false)
  await enterTasks(page)
  assert.equal(await page.locator('[aria-current=page]:visible').count(), 1)
  const q = quick(page)
  await q.fill('  模拟图纸校对  ')
  await q.dispatchEvent('compositionstart')
  await q.dispatchEvent('keydown', {key:'Enter', code:'Enter', isComposing:true, keyCode:229})
  await q.dispatchEvent('compositionend')
  await q.dispatchEvent('keydown', {key:'Enter', code:'Enter', repeat:true})
  assert.equal((await stores(page)).rows.length, 0)
  assert.equal(await q.inputValue(), '  模拟图纸校对  ')
  await q.press('Enter')
  await visible(row(page,'模拟图纸校对'))
  assert.equal(await q.inputValue(),'')
  assert.ok(await focused(q))
  await q.fill('虚构实验进度')
  await button(page,'添加').evaluate(b => { b.click(); b.click() })
  await visible(row(page,'虚构实验进度'))
  await add(page,'整理示例笔记')
  await enterTasks(page)
  for (const name of ['模拟图纸校对','虚构实验进度','整理示例笔记']) await visible(row(page,name))
  const {rows, names} = await stores(page)
  assert.deepEqual(names, ['tasks'])
  assert.equal(rows.length,3)
  assert.equal(new Set(rows.map(r=>r.id)).size,3)
  for (const r of rows) assert.deepEqual(
    [r.priority,r.dueDate,r.dueTime,r.projectId,r.completedAt,r.deletedAt,r.revision],
    ['medium',null,null,null,null,null,1])
  await nav(page,/Projects/); await hidden(q)
  await nav(page,/Tasks/); await visible(row(page,'模拟图纸校对'))
  await nav(page,/Library/); await visible(button(page,'备份与恢复'))
})

test('读取失败不是空库；写入失败保留原输入及选项；重试不重复或覆盖原数据', async t => {
  const {page} = await profile(t,1280,false)
  await enterTasks(page)
  await add(page,'已有合成样本')
  await page.addInitScript(() => {
    window.orbitFault = 'read'
    const tx = IDBDatabase.prototype.transaction
    IDBDatabase.prototype.transaction = function(stores, mode, ...args) {
      if (this.name === 'orbit.workspace') {
        if (window.orbitFault === 'read' && (!mode || mode === 'readonly'))
          throw new DOMException('Synthetic read failure','UnknownError')
        if (window.orbitFault === 'write' && mode === 'readwrite')
          throw new DOMException('Synthetic quota failure','QuotaExceededError')
      }
      return tx.call(this, stores, mode, ...args)
    }
  })
  await enterTasks(page)
  const retry = button(page,'重新读取')
  await visible(retry)
  assert.equal(await row(page,'已有合成样本').count(),0)
  await page.evaluate(() => { window.orbitFault = '' })
  await retry.click()
  await visible(row(page,'已有合成样本'))
  await page.evaluate(() => { window.orbitFault = 'write' })
  await button(page,'日期').click()
  await button(page,'明天').click()
  await button(page,'优先级').click()
  await field(page,'新任务优先级').selectOption('high')
  await quick(page).fill('保留输入')
  await quick(page).press('Enter')
  await visible(page.getByRole('alert').filter({hasText:/空间|配额|写入|失败/}).first())
  assert.equal(await quick(page).inputValue(),'保留输入')
  assert.equal((await stores(page)).rows.length,1)
  await page.evaluate(() => { window.orbitFault = '' })
  await quick(page).press('Enter')
  await visible(row(page,'保留输入'))
  const {rows} = await stores(page), saved = rows.find(r=>r.title==='保留输入')
  assert.equal(rows.length,2); assert.equal(saved.priority,'high'); assert.ok(saved.dueDate)
  await row(page,saved.title).click()
  await field(page,'备注').fill('失败后仍应保留的草稿')
  await page.evaluate(() => { window.orbitFault = 'write' })
  await button(page,'保存').click()
  await visible(page.getByRole('dialog',{name:'任务详情'}).getByRole('alert'))
  assert.equal(await field(page,'备注').inputValue(),'失败后仍应保留的草稿')
  assert.deepEqual((await stores(page)).rows.find(r=>r.id===saved.id),saved)
  await page.evaluate(() => { window.orbitFault = '' })
  await button(page,'保存').click(); await hidden(field(page,'备注'))
  assert.equal((await stores(page)).rows.find(r=>r.id===saved.id).notes,'失败后仍应保留的草稿')
})

test('标题、纯文本备注与日期编辑，冲突/切换模块不丢草稿；同库标签页收到变更', async t => {
  const {page,tab} = await profile(t,1440,false)
  await enterTasks(page)
  await add(page,'虚构协调会')
  const other = await tab({enterApp:false}); await enterTasks(other)
  await row(page,'虚构协调会').click()
  await field(page,'备注').fill('本页未保存的版本')
  let declined = false
  page.once('dialog', async dialog => { declined = true; await dialog.dismiss() })
  await nav(page,/Projects/)
  assert.ok(declined)
  assert.equal(await field(page,'备注').inputValue(),'本页未保存的版本')
  await row(other,'虚构协调会').click()
  await field(other,'备注').fill('外页改稿：<strong>不要执行标签</strong>')
  await field(other,'截止日期').fill('2028-05-11')
  await field(other,'截止时间').fill('00:00')
  await field(other,'任务优先级').selectOption('high')
  await button(other,'保存').click()
  await visible(page.getByRole('button',{name:/重新加载/}))
  assert.equal(await field(page,'备注').inputValue(),'本页未保存的版本')
  const before = (await stores(other)).rows[0]
  assert.deepEqual([before.priority,before.dueDate,before.dueTime,before.revision],
    ['high','2028-05-11','00:00',2])
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button',{name:/重新加载/}).click()
  assert.equal(await field(page,'备注').inputValue(),before.notes)
  await page.bringToFront()
  await page.keyboard.press('Escape')
  await hidden(field(page,'备注'))
  // The original DOM button moved from the undated group to a dated group in
  // the other tab. Focus can return to the replacement or to the quick composer.
  const focus = page.locator(':focus')
  await visible(row(page,'虚构协调会').or(quick(page)).and(focus))
  assert.equal(await page.locator('main strong').filter({hasText:'不要执行标签'}).count(),0)
  const search=field(page,'搜索任务')
  await search.fill('不要执行标签'); await visible(row(page,'虚构协调会'))
  await field(page,'筛选优先级').selectOption('low'); await hidden(row(page,'虚构协调会'))
  await button(page,'清除筛选').click(); await visible(row(page,'虚构协调会'))
  // Without a group change the originating row is still connected.
  await row(page,'虚构协调会').click()
  await page.keyboard.press('Escape')
  await visible(row(page,'虚构协调会').and(focus))
})

test('完成/撤销跨标签同步；两种状态均可恢复，已恢复任务不能被旧永久删除确认误删', async t => {
  const {page,tab} = await profile(t,1280,false)
  await enterTasks(page)
  const name='虚构版式检查'
  await add(page,name)
  const other=await tab({enterApp:false}); await enterTasks(other)
  await check(page,name).press('Space')
  await hidden(row(other,name))
  await button(other,'已完成').click(); await visible(row(other,name))
  await button(page,'撤销').click()
  await hidden(row(other,name))
  await visible(row(page,name))
  await row(page,name).click(); await button(page,'移入回收站').click()
  await button(page,'回收站').click(); await visible(button(page,'恢复：'+name))
  await button(page,'恢复：'+name).click(); await button(page,'待办').click()
  await visible(row(page,name)); await check(page,name).click()
  await button(page,'已完成').click(); await visible(row(page,name))
  const completedAt=(await stores(page)).rows[0].completedAt
  assert.ok(completedAt)
  await row(page,name).click(); await button(page,'移入回收站').click()
  await enterTasks(page); await button(page,'回收站').click()
  await button(page,'永久删除：'+name).click()
  const dialog=page.getByRole('dialog',{name:'永久删除任务'})
  await visible(dialog); assert.ok((await dialog.textContent()).includes(name))
  assert.ok(await focused(button(dialog,'取消')))
  await button(dialog,'取消').click()
  assert.equal((await stores(page)).rows.length,1)
  await button(page,'永久删除：'+name).click()
  await button(other,'回收站').click()
  await button(other,'恢复：'+name).click()
  await button(other,'已完成').click(); await visible(row(other,name))
  // Both acceptable UIs: proactively close stale dialog, or reject its stale token.
  if (await dialog.isVisible()) await button(dialog,'确认永久删除').click()
  const restored=(await stores(other)).rows[0]
  assert.equal(restored.deletedAt,null); assert.equal(restored.completedAt,completedAt)
  await check(other,name,true).click()
  await button(other,'待办').click(); await visible(row(other,name))
  await row(other,name).click(); await button(other,'移入回收站').click()
  await button(other,'回收站').click(); await button(other,'永久删除：'+name).click()
  await button(other.getByRole('dialog',{name:'永久删除任务'}),'确认永久删除').click()
  await hidden(button(other,'恢复：'+name)); assert.deepEqual((await stores(other)).rows,[])
})

test('页面单时钟在截止分钟、跨午夜及后台恢复时重算，即使无持久化写入', async t => {
  const {page} = await profile(t,1280,false)
  const start = await page.evaluate(() => new Date(2028,4,10,17,59,0).valueOf())
  await page.clock.install({time:start})
  await enterTasks(page)
  await seedAndReopen(page, [
    {title:'模拟分钟边界', dueDate:'2028-05-10', dueTime:'18:00'},
    {title:'全天虚构样本', dueDate:'2028-05-10'}, {title:'没有期限'},
  ])
  const inside = (group,title) => row(page.locator('[data-group='+group+']'),title)
  await visible(inside('today','模拟分钟边界')); await visible(inside('today','全天虚构样本'))
  const before=await stores(page)
  await page.clock.fastForward(60_000)
  await visible(inside('overdue','模拟分钟边界')); await hidden(inside('overdue','全天虚构样本'))
  const localEpoch = await page.evaluate(() => new Date(2028,4,11,0,0,0).valueOf())
  await page.clock.setSystemTime(localEpoch)
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await visible(inside('overdue','全天虚构样本')); await visible(inside('undated','没有期限'))
  assert.equal(await page.locator('[data-group=today]').count(),0)
  assert.equal(await row(page,'模拟分钟边界').count(),1)
  assert.deepEqual(await stores(page),before)
})

test('大量任务：1000 条真实 IndexedDB 行；备注搜索、筛选及切换不重复读取任务表',async t=>{
  const {page}=await profile(t,1440,false)
  await enterTasks(page)
  const sample=Array.from({length:1000},(_,i)=>({
    title:'示例清单 '+String(i).padStart(4,'0'), priority:i%2 ? 'high' : 'low',
    notes:i===763 ? '独特搜索标记' : '', completedAt:i<20 ? 1_800_000_000_100+i : null,
  }))
  await seedAndReopen(page,sample)
  const groups=page.locator('[data-group] .task-title')
  await visible(row(page,'示例清单 0999'))
  assert.equal(await groups.count(),980)
  await page.evaluate(() => {
    window.taskReads = 0
    const original = IDBDatabase.prototype.transaction
    IDBDatabase.prototype.transaction = function(stores,mode,...rest) {
      if (this.name==='orbit.workspace' && (!mode || mode==='readonly')) window.taskReads++
      return original.call(this, stores, mode, ...rest)
    }
  })
  const time = async (action, wait) => {
    const start=performance.now()
    await action(); await wait()
    return Math.round(performance.now()-start)
  }
  const search=field(page,'搜索任务')
  const msSearch=await time(()=>search.fill('独特搜索标记'),()=>hidden(row(page,'示例清单 0999')))
  assert.equal(await groups.count(),1); await visible(row(page,'示例清单 0763'))
  await field(page,'筛选优先级').selectOption('low'); await hidden(row(page,'示例清单 0763'))
  await button(page,'清除筛选').click()
  const msSwitch=await time(()=>button(page,'已完成').click(),()=>visible(row(page,'示例清单 0000')))
  assert.equal(await groups.count(),20)
  assert.equal(await page.evaluate(()=>window.taskReads),0)
  t.diagnostic('1000 行，端到端交互（含 Playwright 等待）：备注搜索 '+msSearch+' ms；切至已完成 '+msSwitch+' ms。')
})

test('独立数据边界：任务变更不触碰 Library 字节；V1/V2 备份还原不包含或覆盖 Tasks',async t=>{
  const {page} = await profile(t)
  const original = await page.evaluate(async () => {
    await backupQA.service.importFile(new File(['纯合成内容'],'离线示例.txt',{type:'text/plain'}))
    return backupQA.rawRecords()
  })
  await nav(page,/Tasks/); await add(page,'不得进入资料库备份的虚构任务')
  const work=await stores(page)
  await enterLibrary(page)
  assert.deepEqual(await page.evaluate(()=>backupQA.rawRecords()),original)
  const wires=await page.evaluate(async()=>{
    const {service:s,encodeBackup,writeStreamBackup}=backupQA
    const chunks=[]
    await writeStreamBackup(await s.streamingBackupSnapshot(),new WritableStream({write:c=>chunks.push(c)}))
    const arr=async blob=>[...new Uint8Array(await blob.arrayBuffer())]
    return [await arr(await encodeBackup(await s.backupSnapshot())),await arr(new Blob(chunks))]
  })
  // Restore in separate fresh profiles with existing, independent Task rows.
  for (const [idx,wire] of wires.entries()) {
    const reader = new ZipReader(new Uint8ArrayReader(Uint8Array.from(wire)), {useWebWorkers:false})
    try {
      const members = await reader.getEntries()
      assert.deepEqual(members.map(m=>m.filename).sort(),['files/'+original.entries[0].id,'manifest.json'])
      for (const member of members) {
        const contents=new TextDecoder().decode(await member.getData(new Uint8ArrayWriter()))
        for (const token of [work.rows[0].id,work.rows[0].title]) assert.ok(!contents.includes(token))
      }
    } finally { await reader.close() }
    const {page:dst}=await profile(t,1280,false)
    await enterTasks(dst); await add(dst,'目标环境虚构任务')
    const dstWork=await stores(dst)
    await enterLibrary(dst)
    const restored=await dst.evaluate(async ([idx,wire])=>{
      const q=backupQA,s=q.service,blob=new Blob([Uint8Array.from(wire)])
      if (!idx) await s.restoreBackup(await q.decodeBackup(blob))
      else {
        const stage=await s.beginStagedRestore()
        try {const result=await q.readStreamBackup(blob,file=>stage.add(file)); await stage.commit(result)}
        finally{await stage.dispose()}
      }
      const snapshot=await q.rawRecords()
      return {ids:snapshot.entries.map(e=>e.id),bytes:await (await s.readOriginal(snapshot.entries[0])).text()}
    },[idx,wire])
    assert.deepEqual(restored,{ids:[original.entries[0].id],bytes:'纯合成内容'})
    assert.deepEqual(await stores(dst),dstWork); assert.deepEqual(await stores(page),work)
  }
})

test('真实界面取证：分组清单、深色侧栏、窄屏编辑、回收站；长标题与备注不挤出视口',async t=>{
  const {page}=await profile(t,1440,false)
  await page.setViewportSize({width:1440,height:950})
  await page.emulateMedia({colorScheme:'light',reducedMotion:'reduce'})
  await page.clock.setFixedTime(await page.evaluate(() => new Date(2028,4,10,9,0).valueOf()))
  await enterTasks(page)
  const title='完成机械制图作业'
  const notes='核对投影视图与尺寸标注。\n提交前检查图纸比例，并附上一段设计说明。'
  await seedAndReopen(page,[
    {title:'核对实验报告附图',dueDate:'2028-05-09',dueTime:'18:00'},
    {title,dueDate:'2028-05-10',dueTime:'16:00',priority:'high',notes},
    {title:'检查比赛报名表',dueDate:'2028-05-10'},
    {title:'整理课堂演示资料',dueDate:'2028-05-11',dueTime:'14:00'},
    {title:'准备小组讨论提纲',dueDate:'2028-05-15'},
    {title:'阅读参考资料',priority:'low'},
    {title:'归档已完成的课程练习',completedAt:1_840_000_100_000},
    {title:'清理过期的练习草稿',deletedAt:1_840_000_200_000},
  ])
  await visible(row(page,title))
  const noOverflow=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await noOverflow(); await screenshot(page,'01-light-list')
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'})
  await row(page,title).click(); await visible(field(page,'任务标题'))
  assert.equal(await field(page,'备注').inputValue(),notes)
  await noOverflow(); await screenshot(page,'02-dark-details')
  await page.setViewportSize({width:390,height:844})
  await page.emulateMedia({colorScheme:'light',reducedMotion:'reduce'})
  await visible(page.locator('dialog.task-detail:modal'))
  await field(page,'备注').fill(notes+'\n保留一份修订版。')
  await noOverflow(); await screenshot(page,'03-narrow-edit')
  await page.setViewportSize({width:320,height:690})
  const longTitle='长'.repeat(200),longNote='注'.repeat(5000)
  await field(page,'任务标题').fill(longTitle); await field(page,'备注').fill(longNote); await noOverflow()
  await button(page,'保存').click(); await visible(row(page,longTitle)); await noOverflow()
  const longTask=(await stores(page)).rows.find(r=>r.title===longTitle)
  assert.equal(longTask.notes,longNote)
  await page.setViewportSize({width:1280,height:800})
  await button(page,'回收站').click()
  await visible(button(page,'恢复：清理过期的练习草稿'))
  await screenshot(page,'04-trash')
})

test('并发事务：同 revision 两页竞写只成功一次；过期 undo/purge 和已删除 id 均不能再写',async t=>{
  const {page,tab}=await profile(t,1280,false)
  await enterTasks(page); await add(page,'虚构并发样本')
  const other=await tab({enterApp:false}); await enterTasks(other)
  // Import only the production service into a test-only in-memory bundle (never in dist).
  const output=await build({configFile:false,logLevel:'error',build:{
    write:false,lib:{entry:resolve('src/tasks/taskService.ts'),name:'taskQA',formats:['iife']},
  }})
  const content=(Array.isArray(output)?output[0]:output).output.find(chunk=>chunk.type==='chunk').code
  await Promise.all([page,other].map(p=>p.addScriptTag({content})))
  const base=(await stores(page)).rows[0]
  const write=(p,notes)=>p.evaluate(async([base,notes])=>{
    try {return {ok:true,row:await taskQA.taskService.update(base.id,base.revision,{...base,notes})}}
    catch(e){return {ok:false,conflict:taskQA.isTaskConflict(e)}}
  },[base,notes])
  const results=await Promise.all([write(page,'版本甲'),write(other,'版本乙')])
  const winner=results.find(r=>r.ok)
  assert.equal(results.filter(r=>r.ok).length,1)
  assert.ok(results.find(r=>!r.ok).conflict); assert.equal(winner.row.revision,base.revision+1)
  assert.deepEqual((await stores(page)).rows,[winner.row])
  const trace=await page.evaluate(async current=>{
    const s=taskQA.taskService, id=current.id, rejects=[]
    const done=await s.setCompleted(id,current.revision,true)
    const kept=await s.setCompleted(id,done.revision,true)
    const edited=await s.update(id,kept.revision,{...kept,title:'另一页更新的标题'})
    for(const stale of [()=>s.setCompleted(id,done.revision,false), ()=>s.moveToTrash(id,done.revision)]){
      try{await stale(); rejects.push(false)}catch(e){rejects.push(taskQA.isTaskConflict(e))}
    }
    const trash=await s.moveToTrash(id,edited.revision)
    const restored=await s.restore(id,trash.revision)
    const trashAgain=await s.moveToTrash(id,restored.revision)
    try{await s.purge(id,trash.revision);rejects.push(false)}catch(e){rejects.push(taskQA.isTaskConflict(e))}
    await s.purge(id,trashAgain.revision)
    try{await s.update(id,edited.revision,edited);rejects.push(false)}catch(e){rejects.push(taskQA.isTaskConflict(e))}
    return {noopRevision:[done.revision,kept.revision],rejects,completionPreserved:done.completedAt===restored.completedAt}
  },winner.row)
  assert.deepEqual(trace.noopRevision,[base.revision+2,base.revision+2])
  assert.deepEqual(trace.rejects,[true,true,true,true])
  assert.ok(trace.completionPreserved); assert.deepEqual((await stores(page)).rows,[])
})

test('快速添加的校验、同名 id、筛选隐藏反馈及分组折叠',async t=>{
  const {page}=await profile(t,1280,false)
  await enterTasks(page)
  for (const invalid of ['   ','题'.repeat(201)]) {
    await quick(page).fill(invalid); await quick(page).press('Enter')
    await visible(page.getByRole('alert')); assert.equal(await quick(page).inputValue(),invalid)
    assert.deepEqual((await stores(page)).rows,[])
  }
  await add(page,'同名演示任务')
  await quick(page).fill('同名演示任务'); await quick(page).press('Enter')
  await visible(row(page,'同名演示任务').nth(1))
  const twins=(await stores(page)).rows; assert.notEqual(twins[0].id,twins[1].id)
  const fold=page.locator('[data-group=undated] h3 button')
  assert.ok((await fold.textContent()).includes('2'))
  await fold.click(); assert.equal(await row(page,'同名演示任务').count(),0)
  await fold.click(); assert.equal(await row(page,'同名演示任务').count(),2)
  await field(page,'筛选优先级').selectOption('high')
  await quick(page).fill('筛选外新任务'); await quick(page).press('Enter')
  const notice=page.getByRole('status').filter({hasText:'无日期'})
  await visible(notice); assert.equal(await row(page,'筛选外新任务').count(),0)
  await button(notice,'查看').click(); assert.equal(await field(page,'任务标题').inputValue(),'筛选外新任务')
  assert.equal((await stores(page)).rows.find(r=>r.title==='筛选外新任务').dueDate,null)
})

test('较新的工作区必须原样保留：旧页面不显示空库、不创建任务、不降级',async t=>{
  const {page}=await profile(t,1280,false)
  await page.goto(origin)
  await page.evaluate(async()=>{
    const open=indexedDB.open('orbit.workspace',20)
    open.onupgradeneeded=()=>{
      open.result.createObjectStore('tasks',{keyPath:'id'}).put({id:'future-fixture',futureValue:'版本专用字段'})
      open.result.createObjectStore('future-store',{keyPath:'id'}).put({id:'sentinel'})
    }
    const db=await new Promise((res,rej)=>{open.onsuccess=()=>res(open.result);open.onerror=()=>rej(open.error)})
    db.close()
  })
  await enterTasks(page)
  await visible(page.getByRole('alert').filter({hasText:/版本/}))
  assert.ok(await button(page,'添加').isDisabled())
  await button(page,'重新读取').click()
  await visible(page.getByRole('alert').filter({hasText:/版本/}))
  assert.deepEqual(await stores(page),{names:['future-store','tasks'],rows:[{id:'future-fixture',futureValue:'版本专用字段'}]})
  assert.equal(await page.evaluate(async()=>(await indexedDB.databases()).find(x=>x.name==='orbit.workspace').version),20)
})
