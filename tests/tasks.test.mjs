// Issues #21/#23: exercise production UI through both Dashboard and navigation, offline.
// Only fresh disposable browser contexts and deliberately fictional task/file text.
import assert from 'node:assert/strict'
import { fixturePage } from './reminderFixture.mjs'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { build } from 'vite'
import { ZipReader, Uint8ArrayReader, Uint8ArrayWriter } from '@zip.js/zip.js'
import test from 'node:test'
import { profile, enter as enterLibrary, origin } from './browserProfile.mjs'

const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const field = (scope, name) => scope.getByLabel(name, {exact:true})
const trigger = p => button(p.locator('.task-heading'), '添加任务')
const creator = p => p.getByRole('dialog', {name:'添加任务', exact:true})
const titleInput = p => field(creator(p), '新任务标题')
const createNotes = p => field(creator(p), '新任务备注')
const dateField = p => field(creator(p), '新任务截止日期')
const timeField = p => field(creator(p), '新任务截止时间')
const priorityRadio = (p,name) => creator(p).getByRole('radio', {name:name + '优先级',exact:true})
async function openCreate(page, opener = trigger(page)) {
  await opener.click()
  await visible(creator(page))
  return titleInput(page)
}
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
  await visible(trigger(page))
  // Do not touch native IndexedDB until Dexie initialized the profile or reported a read error.
  await page.waitForFunction(() =>
    document.querySelector('.task-heading button:not(:disabled)') || document.querySelector('.task-scroll [role=alert]'))
}
async function add(page, name) {
  const q = await openCreate(page)
  await q.fill(name)
  await q.press('Enter')
  await hidden(creator(page))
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
async function screenshot(page, name, createDialog = false) {
  const dir = createDialog ? process.env.ORBIT_TASK_CREATE_SCREENSHOTS : process.env.ORBIT_TASK_SCREENSHOTS
  if (!dir) return
  await mkdir(dir, {recursive:true})
  await page.evaluate(() => document.fonts.ready)
  for (const ext of ['png', 'jpg']) await page.screenshot({
    path:join(dir, (createDialog ? 'issue23-' : 'issue21-') + name + '.' + ext),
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
  assert.equal(await field(page,'快速添加任务').count(),0)
  assert.equal(await page.locator('dialog:modal').count(),0)
  const fromEmpty=button(page,'去添加任务')
  await fromEmpty.press('Enter')
  const q=titleInput(page)
  await visible(q); assert.ok(await focused(q))
  await q.fill('  模拟图纸校对  ')
  await q.dispatchEvent('compositionstart')
  await q.dispatchEvent('keydown', {key:'Enter', code:'Enter', isComposing:true, keyCode:229})
  await q.dispatchEvent('compositionend')
  await q.dispatchEvent('keydown', {key:'Enter', code:'Enter', repeat:true})
  assert.equal((await stores(page)).rows.length, 0)
  assert.equal(await q.inputValue(), '  模拟图纸校对  ')
  await q.focus(); await page.keyboard.down('Enter')
  try {
    await visible(row(page,'模拟图纸校对')); await hidden(creator(page))
    await visible(trigger(page).and(page.locator(':focus'))) // Empty state disappeared.
    await page.keyboard.down('Enter') // Real repeat now targets the returned-to button.
    assert.equal(await page.locator('dialog:modal').count(),0); assert.equal((await stores(page)).rows.length,1)
  } finally { await page.keyboard.up('Enter') }
  await openCreate(page)
  await q.fill('虚构实验进度')
  await button(creator(page),'创建任务').evaluate(b => { b.click(); b.click() })
  await visible(row(page,'虚构实验进度'))
  await add(page,'整理示例笔记')
  await enterTasks(page)
  for (const name of ['模拟图纸校对','虚构实验进度','整理示例笔记']) await visible(row(page,name))
  const {rows, names} = await stores(page)
  assert.deepEqual(names, ['recurringSeries','reminderEvents','tasks'])
  assert.equal(rows.length,3)
  assert.equal(new Set(rows.map(r=>r.id)).size,3)
  for (const r of rows) assert.deepEqual(
    [r.priority,r.dueDate,r.dueTime,r.projectId,r.completedAt,r.deletedAt,r.revision],
    ['medium',null,null,null,null,null,1])
  await nav(page,/Settings/); await hidden(q)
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
  await openCreate(page)
  await button(creator(page),'明天').click()
  const dueDate=await dateField(page).inputValue()
  assert.ok(dueDate)
  await timeField(page).fill('00:00')
  await priorityRadio(page,'高').check()
  await createNotes(page).fill('保留备注\n第二行')
  await titleInput(page).fill('保留输入')
  await titleInput(page).press('Enter')
  await visible(page.getByRole('alert').filter({hasText:/空间|配额|写入|失败/}).first())
  assert.equal(await titleInput(page).inputValue(),'保留输入')
  assert.equal(await dateField(page).inputValue(),dueDate)
  assert.equal(await timeField(page).inputValue(),'00:00')
  assert.equal(await createNotes(page).inputValue(),'保留备注\n第二行')
  assert.ok(await priorityRadio(page,'高').isChecked())
  assert.equal((await stores(page)).rows.length,1)
  await page.evaluate(() => { window.orbitFault = '' })
  await titleInput(page).press('Enter')
  await visible(row(page,'保留输入'))
  const {rows} = await stores(page), saved = rows.find(r=>r.title==='保留输入')
  assert.equal(rows.length,2)
  assert.deepEqual([saved.priority,saved.dueDate,saved.dueTime,saved.notes],['high',dueDate,'00:00','保留备注\n第二行'])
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
  await nav(page,/Settings/)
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
  // the other tab. Focus can return to the replacement or to the primary add button.
  const focus = page.locator(':focus')
  await visible(row(page,'虚构协调会').or(trigger(page)).and(focus))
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
  assert.equal(await creator(page).count(),0)
  await button(other,'已完成').click(); await visible(row(other,name))
  await button(page,'撤销').click()
  await hidden(row(other,name))
  await visible(row(page,name))
  await row(page,name).click(); await button(page,'移入回收站').click()
  await button(page,'回收站').click(); await visible(button(page,'恢复：'+name))
  await button(page,'恢复：'+name).click(); await button(page,'待办').click()
  await visible(row(page,name)); await check(page,name).click()
  await button(page,'已完成').click(); await visible(row(page,name))
  const {id,completedAt}=(await stores(page)).rows[0]
  assert.ok(completedAt)
  await visible(row(other,name))
  await row(page,name).click(); await button(page,'移入回收站').click()
  // enterTasks() performs an actual document navigation, not just a view switch.
  // Clicking the button starts a transaction; only this notice acknowledges commit.
  await visible(page.locator('.task-notice').filter({hasText:'已移入回收站。'}))
  await hidden(row(other,name))
  const trashRows=(await stores(other)).rows
  assert.equal(trashRows.length,1); assert.equal(trashRows[0].id,id); assert.ok(trashRows[0].deletedAt)
  assert.equal(trashRows[0].completedAt,completedAt)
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
  assert.equal(restored.id,id)
  assert.equal(restored.deletedAt,null); assert.equal(restored.completedAt,completedAt)
  await check(other,name,true).click()
  await button(other,'待办').click(); await visible(row(other,name))
  await row(other,name).click(); await button(other,'移入回收站').click()
  await button(other,'回收站').click(); await button(other,'永久删除：'+name).click()
  await button(other.getByRole('dialog',{name:'永久删除任务'}),'确认永久删除').click()
  await hidden(button(other,'恢复：'+name)); assert.deepEqual((await stores(other)).rows,[])
  assert.equal(await creator(other).count(),0)
})

test('回收站写入尚未提交时，真实刷新可取消；回执后重开仅见同一任务',async t=>{
  const {page,tab}=await profile(t,1280,false), name='合成的待确认写入'
  await enterTasks(page); await add(page,name)
  const original=(await stores(page)).rows[0]
  const other=await tab({enterApp:false}); await enterTasks(other)
  await row(page,name).click()
  // The second tab holds a real read transaction on the same store. Writes
  // queue behind it. No application callback, promise or record is replaced.
  await other.evaluate(async()=>{
    const req=indexedDB.open('orbit.workspace')
    const db=await new Promise((ok,fail)=>{req.onsuccess=()=>ok(req.result);req.onerror=()=>fail(req.error)})
    const tx=db.transaction('tasks','readonly'), store=tx.objectStore('tasks')
    let hold=true; window.releaseTrashRead=()=>{hold=false}
    tx.oncomplete=tx.onabort=()=>db.close()
    await new Promise((ready,fail)=>{
      const read=()=>{const q=store.count();q.onsuccess=()=>{ready();if(hold)read()};q.onerror=()=>fail(q.error)}
      read()
    })
  })
  const receipt=page.locator('.task-notice').filter({hasText:'已移入回收站。'})
  try {
    const trash=button(page,'移入回收站')
    await trash.click(); assert.ok(await trash.isDisabled())
    assert.equal(await receipt.isVisible(),false)
    const prompt=page.waitForEvent('dialog').then(async d=>{const type=d.type();await d.dismiss();return type})
    const [type]=await Promise.all([prompt,page.evaluate(()=>location.reload())])
    assert.equal(type,'beforeunload'); assert.ok(await trash.isVisible())
  } finally { await other.evaluate(()=>window.releaseTrashRead()) }
  await visible(receipt); await hidden(row(other,name))
  // No listener after commit: fail explicitly instead of auto-dismissing an
  // unexpected leftover native prompt and silently losing navigation.
  const prompts=[]
  page.on('dialog',async d=>{prompts.push(d.type());await d.accept()})
  await enterTasks(page); await button(page,'回收站').click()
  assert.equal(await row(page,name).getAttribute('data-task-id'),original.id)
  for(const p of [page,other]){
    const {rows}=await stores(p)
    assert.equal(rows.length,1); assert.equal(rows[0].id,original.id)
    assert.ok(rows[0].deletedAt); assert.equal(rows[0].revision,original.revision+1)
  }
  assert.deepEqual(prompts,[])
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
  await openCreate(page)
  for (const invalid of ['   ','题'.repeat(201)]) {
    await titleInput(page).fill(invalid); await titleInput(page).press('Enter')
    await visible(page.getByRole('alert')); assert.equal(await titleInput(page).inputValue(),invalid)
    assert.deepEqual((await stores(page)).rows,[]); assert.ok(await focused(titleInput(page)))
  }
  await titleInput(page).fill('同名演示任务'); await createNotes(page).fill('注'.repeat(5001))
  await button(creator(page),'创建任务').click()
  await visible(creator(page).getByRole('alert'))
  assert.equal(await createNotes(page).getAttribute('aria-invalid'),'true')
  assert.ok(await focused(createNotes(page)))
  assert.ok(await createNotes(page).evaluate(el=>document.getElementById(el.getAttribute('aria-describedby'))?.textContent.includes('5000')))
  assert.equal((await stores(page)).rows.length,0)
  await createNotes(page).fill(''); await titleInput(page).press('Enter')
  await visible(row(page,'同名演示任务'))
  await openCreate(page)
  await titleInput(page).fill('同名演示任务'); await titleInput(page).press('Enter')
  await visible(row(page,'同名演示任务').nth(1))
  const twins=(await stores(page)).rows; assert.notEqual(twins[0].id,twins[1].id)
  const fold=page.locator('[data-group=undated] h3 button')
  assert.ok((await fold.textContent()).includes('2'))
  await fold.click(); assert.equal(await row(page,'同名演示任务').count(),0)
  await fold.click(); assert.equal(await row(page,'同名演示任务').count(),2)
  await field(page,'筛选优先级').selectOption('high')
  await openCreate(page)
  await titleInput(page).fill('筛选外新任务'); await titleInput(page).press('Enter')
  const notice=page.getByRole('status').filter({hasText:'无日期'})
  await visible(notice); assert.equal(await row(page,'筛选外新任务').count(),0)
  await button(notice,'查看').click(); assert.equal(await field(page,'任务标题').inputValue(),'筛选外新任务')
  assert.equal((await stores(page)).rows.find(r=>r.title==='筛选外新任务').dueDate,null)
})

test('较新的工作区必须原样保留：旧页面不显示空库、不创建任务、不降级',async t=>{
  const {page}=await profile(t,1280,false)
  await fixturePage(page)
  await page.evaluate(async()=>{
    const open=indexedDB.open('orbit.workspace',50)
    open.onupgradeneeded=()=>{
      open.result.createObjectStore('tasks',{keyPath:'id'}).put({id:'future-fixture',futureValue:'版本专用字段'})
      open.result.createObjectStore('future-store',{keyPath:'id'}).put({id:'sentinel'})
    }
    const db=await new Promise((res,rej)=>{open.onsuccess=()=>res(open.result);open.onerror=()=>rej(open.error)})
    db.close()
  })
  await enterTasks(page)
  await visible(page.getByRole('alert').filter({hasText:/版本/}))
  assert.ok(await trigger(page).isDisabled())
  await button(page,'重新读取').click()
  await visible(page.getByRole('alert').filter({hasText:/版本/}))
  assert.deepEqual(await stores(page),{names:['future-store','tasks'],rows:[{id:'future-fixture',futureValue:'版本专用字段'}]})
  assert.equal(await page.evaluate(async()=>(await indexedDB.databases()).find(x=>x.name==='orbit.workspace').version),50)
})

test('新建与连续添加：字段默认值、日期快捷键、全天、午夜、备注换行及详情一致',async t=>{
  const {page}=await profile(t,1440,false)
  await page.clock.setFixedTime(await page.evaluate(()=>new Date(2028,4,10,9).valueOf()))
  await enterTasks(page)
  const q=await openCreate(page), d=creator(page), notes=createNotes(page)
  async function defaults() {
    assert.equal(await q.inputValue(),''); assert.equal(await notes.inputValue(),'')
    assert.equal(await dateField(page).inputValue(),''); assert.equal(await timeField(page).inputValue(),'')
    assert.ok(await timeField(page).isDisabled()); assert.ok(await priorityRadio(page,'中').isChecked())
    assert.ok(await focused(q))
  }
  await defaults()
  await q.fill('示例全天任务'); await button(d,'今天').click()
  assert.equal(await dateField(page).inputValue(),'2028-05-10')
  await timeField(page).fill('00:00')
  await button(d,'清除日期').click()
  assert.equal(await dateField(page).inputValue(),''); assert.ok(await timeField(page).isDisabled())
  assert.equal(await timeField(page).inputValue(),'')
  await button(d,'明天').click()
  await button(d,'创建并继续').dblclick()
  await page.waitForFunction(()=>document.querySelector('dialog:modal input[name=title]')?.value==='')
  await defaults()
  await q.fill('示例午夜提交')
  await notes.fill('合成文本'); await notes.press('End'); await notes.press('Enter'); await notes.press('Z')
  assert.equal(await notes.inputValue(),'合成文本\nZ')
  await dateField(page).fill('2028-05-12'); await timeField(page).fill('00:00')
  await priorityRadio(page,'高').check()
  await priorityRadio(page,'高').press('Enter')
  assert.equal((await stores(page)).rows.length,1) // Enter outside title/submit may not save the form.
  await visible(q); await button(d,'创建任务').click(); await hidden(d)
  const due=row(page.locator('[data-group=tomorrow]'),'示例全天任务')
  await visible(due)
  await visible(row(page.locator('[data-group=next7]'),'示例午夜提交'))
  await row(page,'示例午夜提交').click()
  assert.deepEqual(await Promise.all(['任务标题','备注','截止日期','截止时间','任务优先级'].map(n=>field(page,n).inputValue())),
    ['示例午夜提交','合成文本\nZ','2028-05-12','00:00','high'])
  const all=(await stores(page)).rows
  assert.equal(all.length,2); assert.equal(all.find(x=>x.title==='示例全天任务').dueTime,null)
})

async function clickTaskBackdrop(page,dialog){
  const point=await dialog.evaluate(el=>{
    const r=el.getBoundingClientRect()
    // A side point halfway into the real backdrop stays inside the viewport.
    const x=Math.floor(r.left/2),y=Math.floor(r.top+r.height/2)
    document.addEventListener('click',e=>{window.taskBackdropTarget=e.target===el},{once:true,capture:true})
    window.taskBackdropTarget=null
    return {x,y,left:r.left,top:r.top,right:r.right,bottom:r.bottom,
      vw:innerWidth,vh:innerHeight,hit:document.elementFromPoint(x,y)===el}
  })
  assert.ok(point.left>2 && point.top>2 && point.right<=point.vw && point.bottom<=point.vh,
    '桌面模态四边均应可见：'+JSON.stringify(point))
  assert.ok(point.hit && point.x>=0 && point.x<point.left && point.y<point.vh,'点击的应为原生遮罩')
  await page.mouse.click(point.x,point.y)
  assert.equal(await page.evaluate(()=>window.taskBackdropTarget),true,'背景不能收到该次点击')
}

test('#77 新建任务从首帧至可交互状态均在视口内；桌面遮罩与窄屏全屏分开验收',{timeout:45_000},async t=>{
  const {page}=await profile(t,1440,false)
  await enterTasks(page)
  const cdp=await page.context().newCDPSession(page)
  try {
    // The two fractional scales simulate a 1440×800 display using its logical
    // viewport and backing-pixel ratio, not physical Windows DPI or native zoom.
    for(const [width,height,scale] of [[1440,800,1],[1280,720,1],[1152,640,1.25],[960,533,1.5],[320,460,1]]) {
      await cdp.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:scale,mobile:false})
      await page.emulateMedia({colorScheme:width===320?'dark':'light',reducedMotion:'no-preference'})
      assert.deepEqual(await page.evaluate(()=>[innerWidth,innerHeight,devicePixelRatio]),[width,height,scale])
      const d=creator(page)
      for(let cycle=0;cycle<2;cycle++){
        // Observe the opening mutation itself, before Playwright's visibility
        // checks can miss an off-screen opening frame on slower runners.
        await page.evaluate(()=>{
          window.observeTaskOpening=new Promise(resolve=>{
            const observer=new MutationObserver(()=>{
              const el=document.querySelector('dialog.task-create:modal'); if(!el)return
              observer.disconnect()
              const sample=()=>{
                const r=el.getBoundingClientRect(),body=el.querySelector('.task-create-body')
                const visibleButton=sel=>{
                  const btn=el.querySelector(sel), b=btn.getBoundingClientRect(), x=b.x+b.width/2, y=b.y+b.height/2
                  return b.width>0 && b.height>0 && b.left>=0 && b.right<=innerWidth+1 &&
                    b.top>=0 && b.bottom<=innerHeight+1 && btn.contains(document.elementFromPoint(x,y))
                }
                return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,
                  documentWidth:document.documentElement.scrollWidth,bodyWidth:body.clientWidth,
                  bodyScrollWidth:body.scrollWidth,canScroll:body.scrollHeight>body.clientHeight,
                  close:visibleButton('.task-create-header button'),submit:visibleButton('.task-primary')}
              }
              const first=sample()
              Promise.allSettled(el.getAnimations().map(a=>a.finished)).then(()=>
                requestAnimationFrame(()=>resolve([first,sample()])))
            })
            observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['open']})
          })
        })
        await openCreate(page)
        const [opening,settled]=await page.evaluate(()=>window.observeTaskOpening)
        for(const [name,b] of [['opening',opening],['settled',settled]]){
          assert.ok(b.left>=-1&&b.top>=-1&&b.right<=width+1&&b.bottom<=height+1, JSON.stringify({width,height,cycle,name,b}))
          assert.ok(b.documentWidth<=width+1 && b.bodyScrollWidth<=b.bodyWidth+1)
          assert.ok(b.close && b.submit, '关键按钮实际可见、可命中：'+name)
        }
        if(width===320){
          assert.equal(settled.left,0);assert.equal(settled.top,0)
          assert.equal(settled.right,width);assert.equal(settled.bottom,height)
          assert.ok(settled.canScroll,'全屏短窗口应只让正文滚动')
          const body=d.locator('.task-create-body')
          await body.hover();await page.mouse.wheel(0,420)
          await page.waitForFunction(()=>document.querySelector('.task-create-body').scrollTop>0)
          await creator(page).getByRole('button',{name:'取消',exact:true}).click()
        }else{
          assert.ok(settled.left>2 && settled.top>2)
          await clickTaskBackdrop(page,d)
        }
        await hidden(d);await visible(trigger(page).and(page.locator(':focus')))
      }
    }
  } finally { await cdp.detach() }
})

test('关闭草稿：取消、关闭、Esc、遮罩和原生 cancel 均默认保留；未修改直接关闭',async t=>{
  const {page}=await profile(t,1440,false); await enterTasks(page)
  const d=creator(page), keep=button(page,'继续编辑'), drop=button(page,'放弃草稿')
  const outside=()=>clickTaskBackdrop(page,d)
  const closeRoutes=[
    ['取消', ()=>button(d,'取消').click()],['关闭',()=>button(d,'关闭添加任务').click()],
    ['Esc',()=>page.keyboard.press('Escape')],['遮罩',outside],
    ['原生 cancel',()=>d.dispatchEvent('cancel',{cancelable:true})],
  ]
  for(const [name,close] of closeRoutes){
    await openCreate(page); await close()
    await hidden(d); await visible(trigger(page).and(page.locator(':focus')))
    await openCreate(page); await createNotes(page).fill('未保存：'+name)
    await close(); await visible(keep)
    assert.equal(await page.locator('dialog:modal').count(),1)
    assert.ok(await focused(keep),name+': 非破坏性选择应默认获得焦点')
    await keep.press('Enter')
    assert.equal(await createNotes(page).inputValue(),'未保存：'+name)
    await close(); await drop.click(); await hidden(keep); await hidden(d)
    await visible(trigger(page).and(page.locator(':focus')))
  }
  assert.deepEqual((await stores(page)).rows,[])
})

test('弹窗只在列表之上：筛选、折叠及原滚动保留；Tab 正反向不进入背景',async t=>{
  const {page}=await profile(t,1440,false); await enterTasks(page)
  await seedAndReopen(page,Array.from({length:72},(_,i)=>({
    title:'合成任务 '+i,priority:'high',dueDate:i<2 ? null : '2030-01-12',
  })))
  await visible(row(page,'合成任务 71')); await field(page,'搜索任务').fill('合成任务')
  await field(page,'筛选优先级').selectOption('high')
  const section=page.locator('[data-group=undated] h3 button')
  await section.click()
  const scroll=page.locator('.task-scroll')
  const original=await scroll.evaluate(el=>{el.scrollTop=225;return el.scrollTop})
  assert.ok(original>0)
  await openCreate(page)
  await page.keyboard.press('Shift+Tab')
  for(let i=0;i<22;i++){
    assert.ok(await page.evaluate(()=>document.querySelector('dialog:modal')?.contains(document.activeElement)))
    await page.keyboard.press('Tab')
  }
  await titleInput(page).fill('不会匹配筛选')
  const bounds=await creator(page).boundingBox()
  await page.mouse.move(bounds.x-8,bounds.y+20); await page.mouse.wheel(0,480)
  await titleInput(page).press('Enter'); await hidden(creator(page))
  await visible(trigger(page).and(page.locator(':focus')))
  assert.equal(await scroll.evaluate(el=>el.scrollTop),original)
  assert.equal(await section.getAttribute('aria-expanded'),'false')
  assert.equal(await field(page,'搜索任务').inputValue(),'合成任务')
  assert.equal(await field(page,'筛选优先级').inputValue(),'high')
  assert.equal(await row(page,'不会匹配筛选').count(),0)
  const feedback=page.getByRole('status').filter({hasText:'已添加到无日期'})
  await visible(feedback); await button(feedback,'查看').click()
  assert.equal(await field(page,'任务标题').inputValue(),'不会匹配筛选')
})

test('新建草稿与旧详情隔离：宽屏取消/保存、缩窄重排和已有窄屏详情离开保护',async t=>{
  const {page}=await profile(t,1440,false); await enterTasks(page)
  await add(page,'旧任务样本'); await row(page,'旧任务样本').click()
  const detail=page.getByRole('dialog',{name:'任务详情',exact:true})
  await field(detail,'备注').fill('详情里的未保存修改')
  await openCreate(page); await button(creator(page),'取消').click()
  assert.equal(await field(detail,'备注').inputValue(),'详情里的未保存修改')
  await add(page,'不同的新任务')
  assert.equal(await field(detail,'备注').inputValue(),'详情里的未保存修改')
  assert.equal((await stores(page)).rows.find(x=>x.title==='旧任务样本').notes,'')
  await openCreate(page); await titleInput(page).fill('新建中的文本')
  await page.setViewportSize({width:390,height:700})
  await visible(titleInput(page)); assert.equal(await page.locator('dialog:modal').count(),1)
  await page.keyboard.press('Escape'); await button(page,'放弃草稿').click()
  await visible(page.locator('dialog.task-detail:modal'))
  assert.equal(await field(detail,'备注').inputValue(),'详情里的未保存修改')
  assert.equal(await page.locator('dialog:modal').count(),1)
  // Modal detail makes the real background inert. Exercise the same opener's guard
  // programmatically as a future shortcut/action can do without pointer access.
  const background=page.locator('.task-heading button')
  let declined=false
  page.once('dialog',async native=>{declined=true;await native.dismiss()})
  await background.evaluate(el=>el.click())
  assert.ok(declined); await visible(detail); assert.equal(await page.locator('dialog:modal').count(),1)
  assert.equal(await field(detail,'备注').inputValue(),'详情里的未保存修改')
  page.once('dialog',native=>native.accept())
  await background.evaluate(el=>el.click()); await visible(creator(page))
  assert.equal(await page.locator('dialog:modal').count(),1)
  await button(creator(page),'取消').click(); await hidden(creator(page))
  assert.equal((await stores(page)).rows.length,2)
})

test('阻塞真实 IndexedDB 写事务时，重复激活和关闭不会提前清空、关闭或创建第二条',async t=>{
  const {page}=await profile(t,1440,false); await enterTasks(page)
  await openCreate(page); const d=creator(page), q=titleInput(page)
  await q.fill('受阻写入样本'); await createNotes(page).fill('提交中不能丢')
  // Hold a legitimate same-store read/write transaction open until released.
  // No throw/mocking of create(): success must come from actual IndexedDB commit.
  await page.evaluate(async()=>{
    const db=await new Promise((resolve,reject)=>{
      const req=indexedDB.open('orbit.workspace');req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)
    })
    const tx=db.transaction('tasks','readwrite'), store=tx.objectStore('tasks')
    let keep=true
    window.releaseTestWrite=()=>{keep=false}
    tx.oncomplete=()=>db.close()
    await new Promise(resolve=>{
      function next(){const req=store.get('qa-nonexistent');req.onsuccess=()=>{resolve();if(keep)next()}}
      next()
    })
  })
  const submit=button(d,'创建并继续')
  try {
    await submit.evaluate(el=>{el.click();el.click()})
    await page.waitForFunction(()=>document.querySelector('dialog:modal input[name=title]')?.matches(':disabled'))
    await page.keyboard.press('Escape')
    await d.dispatchEvent('cancel',{cancelable:true})
    assert.equal(await q.inputValue(),'受阻写入样本'); assert.equal(await createNotes(page).inputValue(),'提交中不能丢')
    assert.equal(await page.locator('dialog:modal').count(),1)
  } finally {await page.evaluate(()=>window.releaseTestWrite())}
  await page.waitForFunction(()=>document.querySelector('dialog:modal input[name=title]')?.value==='')
  assert.ok(await focused(q)); assert.equal((await stores(page)).rows.length,1)
  assert.equal((await stores(page)).rows[0].notes,'提交中不能丢')
  await button(d,'取消').click(); await visible(row(page,'受阻写入样本'))
})

test('原生日期选择和应用离开保护优先于关闭或提交；二者不丢草稿',async t=>{
  const {page}=await profile(t,1440,false); await enterTasks(page)
  await openCreate(page); await titleInput(page).fill('条目中的草稿')
  const date=dateField(page)
  // Click Chromium's actual calendar indicator. Its popup can suspend document
  // animation frames, so observe :open directly rather than polling in an rAF.
  const r=await date.boundingBox()
  await date.click({position:{x:r.width-15,y:r.height/2}})
  assert.ok(await date.evaluate(el=>el.matches(':open')),'原生日期选择器应确实打开')
  await page.keyboard.press('Escape')
  assert.equal(await date.evaluate(el=>el.matches(':open')),false)
  assert.equal(await titleInput(page).inputValue(),'条目中的草稿'); assert.equal((await stores(page)).rows.length,0)
  // An incomplete native field has value=='' but badInput==true, unlike an intentional all-day choice.
  await date.fill('2030-03-04')
  const time=timeField(page)
  await time.focus(); await time.press('1')
  assert.ok(await time.evaluate(el=>el.validity.badInput))
  await button(creator(page),'创建任务').click()
  await visible(creator(page).getByRole('alert'))
  assert.equal(await time.getAttribute('aria-invalid'),'true'); assert.ok(await focused(time))
  assert.equal((await stores(page)).rows.length,0)
  await button(creator(page),'清除日期').click()
  assert.equal(await date.inputValue(),''); assert.equal(await time.inputValue(),''); assert.ok(await time.isDisabled())
  assert.equal(await time.evaluate(el=>el.validity.badInput),false)
  await date.focus(); await date.press('Home'); await date.press('0'); await date.press('3')
  assert.ok(await date.evaluate(el=>el.validity.badInput))
  await button(creator(page),'清除日期').click()
  assert.equal(await date.evaluate(el=>el.validity.badInput),false)
  // Physical clicks outside are inert; invoke the real navigation control's handler
  // programmatically to exercise the application's registered module-leave guard.
  const settings=page.locator('nav[aria-label="主导航"] button.nav-link').filter({hasText:/Settings/}).first()
  await settings.evaluate(el=>el.click()); await visible(button(page,'继续编辑'))
  await button(page,'继续编辑').click()
  assert.equal(await titleInput(page).inputValue(),'条目中的草稿')
  await settings.evaluate(el=>el.click()); await button(page,'放弃草稿').click()
  await hidden(creator(page))
  await nav(page,/Settings/); await hidden(trigger(page))
  await nav(page,/Tasks/); await openCreate(page)
  assert.equal(await titleInput(page).inputValue(),''); assert.deepEqual((await stores(page)).rows,[])
})

test('实际生产界面：浅色入口、完整窗口、深色与窄短屏；标题、操作区与长文字可用',async t=>{
  const {page}=await profile(t,1440,false)
  await page.setViewportSize({width:1440,height:900})
  await page.emulateMedia({colorScheme:'light',reducedMotion:'reduce'})
  await page.clock.setFixedTime(await page.evaluate(()=>new Date(2028,4,10,9).valueOf()))
  await enterTasks(page)
  await seedAndReopen(page,[
    {title:'核对工程图中的尺寸',dueDate:'2028-05-10',dueTime:'16:00',priority:'high',notes:'对照合成样例逐项检查。'},
    {title:'整理课堂演示资料',dueDate:'2028-05-11'}, {title:'准备小组讨论提纲',dueDate:'2028-05-15'},
    {title:'阅读课程参考资料',priority:'low'},{title:'检查实验报告附图',dueDate:'2028-05-09'},
  ])
  await visible(row(page,'核对工程图中的尺寸'))
  await screenshot(page,'01-light-list',true)
  await openCreate(page); const d=creator(page)
  await titleInput(page).fill('提交机械设计报告')
  await createNotes(page).fill('附上工程图和计算说明。\n提交前核对尺寸、比例和标题栏。')
  await dateField(page).fill('2028-05-12'); await timeField(page).fill('14:30')
  await priorityRadio(page,'高').check()
  await titleInput(page).focus()
  const inViewport=async(el)=>{
    const b=await el.boundingBox(), vp=page.viewportSize()
    assert.ok(b && b.x>=-1 && b.y>=-1 && b.x+b.width<=vp.width+1 && b.y+b.height<=vp.height+1)
  }
  const fits=async()=>{
    const bounds=await d.evaluate(el=>({
      width:el.clientWidth,scrollWidth:el.scrollWidth,
      pageWidth:document.documentElement.scrollWidth,viewport:innerWidth,
    }))
    assert.ok(bounds.width>=bounds.scrollWidth-1 && bounds.pageWidth<=bounds.viewport+1)
    await inViewport(d); await inViewport(button(d,'关闭添加任务')); await inViewport(button(d,'创建任务'))
  }
  const checkContrast=async()=>{
    await page.waitForFunction(()=>document.documentElement.dataset.theme===(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'))
    // Resolve modern CSS color()/light-dark()/color-mix() through this browser's
    // sRGB canvas, using opaque rendered foreground and background colors.
    const ratios=await d.evaluate(dialog=>{
      const ctx=document.createElement('canvas').getContext('2d',{willReadFrequently:true})
      const lum=color=>{
        ctx.fillStyle=color;ctx.fillRect(0,0,1,1)
        const [r,g,b]=[...ctx.getImageData(0,0,1,1).data].map(c=>c/255)
          .map(c=>c<=0.04045 ? c/12.92 : ((c+0.055)/1.055)**2.4)
        return r*0.2126+g*0.7152+b*0.0722
      }
      return ['input[name=title]','button.task-primary'].map(selector=>{
        const s=getComputedStyle(dialog.querySelector(selector)), a=lum(s.color),b=lum(s.backgroundColor)
        return (Math.max(a,b)+0.05)/(Math.min(a,b)+0.05)
      })
    })
    assert.ok(ratios.every(r=>r>=4.5),'标题/主操作文字对比度 '+ratios.join(', '))
  }
  await fits(); await checkContrast(); await screenshot(page,'02-light-dialog',true)
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'})
  await fits(); await checkContrast(); await screenshot(page,'03-dark-dialog',true)
  await page.setViewportSize({width:390,height:740})
  await fits(); await screenshot(page,'04-mobile-dark',true)
  await page.emulateMedia({colorScheme:'light',reducedMotion:'reduce'})
  await page.setViewportSize({width:320,height:460})
  const longNotes=Array.from({length:12},(_,i)=>'合成段落 '+(i+1)+'：'+'说明'.repeat(110)).join('\n')
  await titleInput(page).fill('长'.repeat(200))
  await createNotes(page).scrollIntoViewIfNeeded(); await inViewport(createNotes(page))
  await createNotes(page).fill(longNotes,{timeout:30_000})
  await priorityRadio(page,'低').scrollIntoViewIfNeeded()
  await fits(); await inViewport(priorityRadio(page,'低'))
  await screenshot(page,'05-short-light',true)
  await button(d,'创建任务').click(); await hidden(d)
  await visible(row(page,'长'.repeat(200)))
  assert.equal((await stores(page)).rows.find(r=>r.title==='长'.repeat(200)).notes,longNotes)
})
