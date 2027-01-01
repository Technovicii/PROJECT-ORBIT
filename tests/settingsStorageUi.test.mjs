// Production Web UI, offline: only the native Tauri transport and clipboard are simulated.
// All names, paths, times and drive capacities below are synthetic, not Windows acceptance.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { origin, profile } from './browserProfile.mjs'

const GiB = 1024 ** 3
const defaultPath = 'C:\\合成默认位置\\ORBIT Data'
const savedPath = 'D:\\合成资料 空间\\ORBIT Data'
const longPath = 'D:\\合成资料 空间\\' + ('很长的样本文件夹\\').repeat(16) + 'ORBIT Data'
const anotherPath = 'E:\\合成旧位置\\ORBIT Data'
const stamp = Date.UTC(2026, 11, 30, 12, 15, 30)
const volume = { mountPoint: 'D:\\', totalBytes: 400 * GiB, availableBytes: 100 * GiB }
const initial = { state: 'unset', mode: null, path: null, defaultPath, volume: null,
  errorCode: null, canRestorePrevious: false, checkedAt: stamp, writeVerified: false }
const ready = { ...initial, state: 'ready', mode: 'custom', path: savedPath, volume }
const preview = { token: 'a'.repeat(32), mode: 'custom', path: savedPath, currentPath: null, volume, reusable: false }
const sys = { appVersion: '0.0.3', runtime: 'desktop-release', osVersion: 'NT (测试)', cpuArch: 'x86_64',
  cpuArchKind: 'device', totalMemoryBytes: 16 * GiB, appDataDir: 'C:\\合成默认位置',
  volume: { mountPoint: 'C:\\', totalBytes: 120 * GiB, availableBytes: 60 * GiB }, fieldErrors: {} }
const panel = p => p.locator('main [data-module="settings"]')
const tab = (p, name) => panel(p).getByRole('tab', { name, exact: true })
const action = (p, name) => p.getByRole('button', { name, exact: true })
const dialog = p => p.locator('dialog[data-storage-dialog][open]')
const cmdCount = (p, name) => p.evaluate(name => window.orbitStorageQA.calls.filter(c => c.name === name).length, name)
const pending = (p, name) => p.waitForFunction(name => window.orbitStorageQA.pending.some(c => c.name === name && !c.done), name)
async function settle(p, name, value, { reject = false, newest = false } = {}) {
  await pending(p, name)
  await p.evaluate(({name, value, reject, newest}) => {
    const q = window.orbitStorageQA, entries = q.pending.filter(c => c.name === name && !c.done)
    const cmd = newest ? entries.at(-1) : entries[0]
    cmd.done = true
    if (!reject && value?.state && ['apply_storage_location','verify_storage_location'].includes(name)) q.snapshot = value
    if (reject) cmd.reject(value); else cmd.resolve(value)
  }, { name, value, reject, newest })
}
async function status(p, state) { await panel(p).locator('[data-storage-state="'+state+'"]').waitFor() }
async function navigate(p, name) {
  const drawer = p.getByRole('button', { name: '打开导航' })
  const mobile = await drawer.isVisible()
  if (mobile) await drawer.click()
  const nav = mobile ? p.getByRole('dialog', { name: '移动导航' }) : p.locator('#desktop-sidebar')
  await nav.getByRole('button', { name }).click()
}
async function enterStorage(p) {
  await navigate(p, /^Settings/)
  await tab(p, '系统信息').waitFor()
  assert.equal(await tab(p, '系统信息').getAttribute('aria-selected'), 'true')
  await tab(p, '存储与数据').click()
}
async function setup(t, { desktop = true, snapshot = initial, width = 1280, theme = 'light' } = {}) {
  const { page: p } = await profile(t, width, false)
  const errors = [], logs = []
  p.on('pageerror', e => errors.push(e.message))
  p.on('console', m => logs.push(m.text()))
  await p.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
  await p.addInitScript(({desktop, snapshot, sys}) => {
    const q = window.orbitStorageQA = { snapshot, calls: [], pending: [], copies: [], denyCopy: false, holdStatus: false }
    if (desktop) window.isTauri = true
    Object.defineProperty(window, '__TAURI_INTERNALS__', {value: {invoke: (name, args) => {
      q.calls.push({name, args})
      if (name === 'get_system_info') return Promise.resolve(sys)
      // Revoking a single memory-only preview ticket is not a write to disk/config.
      if (name === 'cancel_storage_preview') return Promise.resolve(null)
      if (name === 'get_storage_status' && !q.holdStatus) return Promise.resolve(q.snapshot)
      return new Promise((resolve, reject) => q.pending.push({name, resolve, reject, done:false}))
    }}})
    Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {writeText: async s => {
      if (q.denyCopy) throw new DOMException('fixture denied', 'NotAllowedError')
      q.copies.push(s)
    }}})
  }, { desktop, snapshot, sys })
  await p.goto(origin)
  await p.locator('.module-card[data-module=knowledge]').waitFor({ timeout: 45000 })
  assert.deepEqual(await p.evaluate(() => window.orbitStorageQA.calls), [])
  t.after(() => {
    assert.deepEqual(errors, [])
    assert.ok(logs.every(s => !s.includes('合成资料 空间') && !s.includes('SYNTHETIC_PRIVATE_ERROR')))
  })
  return p
}
async function fits(p) {
  assert.ok(await p.evaluate(() => [document.documentElement,document.querySelector('main')].every(
    el => el.scrollWidth <= el.clientWidth + 1)), 'no horizontal overflow')
}
async function shot(p, name) {
  const dir = process.env.ORBIT_STORAGE_SCREENSHOTS
  if (!dir) return
  await mkdir(dir, {recursive: true})
  await p.evaluate(() => document.fonts.ready)
  await p.screenshot({path: join(dir, name + '.png'), animations: 'disabled', fullPage: true})
}
async function focused(p, locator) {
  await p.waitForFunction(el => el === document.activeElement, await locator.elementHandle())
}
async function more(p) {
  const summary = panel(p).locator('summary').filter({hasText:'更多操作'})
  if (!(await summary.evaluate(el => el.parentElement.open))) await summary.click()
}
async function probeCalls(p) {
  return p.evaluate(() => window.orbitStorageQA.calls.map(c=>c.name).filter(n=>
    !['get_storage_status','get_system_info','pick_storage_parent','preview_default_storage','preview_previous_storage','cancel_storage_preview'].includes(n)))
}

test('#82 真实网页：键盘切换标签、零 IPC；无伪造路径及桌面操作，五个模块可进入', async t => {
  const p = await setup(t, { desktop: false })
  await navigate(p, /^Settings/)
  await tab(p, '系统信息').focus(); await p.keyboard.press('ArrowRight')
  await tab(p, '存储与数据').filter({visible: true}).waitFor()
  await panel(p).getByText(/请在桌面版管理本地数据目录/).waitFor()
  await focused(p, tab(p,'存储与数据'))
  assert.equal(await tab(p,'存储与数据').getAttribute('aria-selected'), 'true')
  assert.equal(await panel(p).getByRole('progressbar').count(),0)
  for (const name of ['打开文件夹','确认并创建','选择文件夹','使用默认位置','复制路径']) assert.equal(await action(panel(p),name).count(),0)
  await fits(p); await shot(p,'P4.2-Web')
  await p.keyboard.press('Home')
  await focused(p, tab(p,'系统信息'))
  await panel(p).getByText(/磁盘容量和应用目录仅在桌面版可用/).waitFor()
  for (const [name,selector] of [
    [/^Library/,'main section.library'], [/^Tasks/,'main .task-heading'],
    [/^Canvas/,'main #canvas-catalog-title'], [/^Bookmarks/,'main section.bm-page'],
    [/^Laboratory/,'main #lab-heading'],
  ]) {
    await navigate(p, name)
    await p.locator(selector).waitFor()
  }
  assert.deepEqual(await p.evaluate(() => window.orbitStorageQA.calls), [])
})

test('#82 首次设置：原生选择取消、默认预览及 Esc 取消不写入，返回正确焦点', async t => {
  const p = await setup(t)
  await enterStorage(p); await status(p,'unset')
  assert.equal(await cmdCount(p,'get_storage_status'),1)
  assert.deepEqual(await probeCalls(p),[])
  const pick = action(panel(p),'选择文件夹'), useDefault = action(panel(p),'使用默认位置')
  await pick.click(); await settle(p,'pick_storage_parent',null)
  await status(p,'unset'); assert.equal(await dialog(p).count(),0)
  assert.equal(await panel(p).getByRole('alert').filter({visible:true}).count(),0)
  await useDefault.click()
  await settle(p,'preview_default_storage',{...preview,path:defaultPath,mode:'default',volume:sys.volume})
  await dialog(p).waitFor()
  assert.equal(await dialog(p).locator('[data-storage-target]').inputValue(),defaultPath)
  assert.equal(await cmdCount(p,'apply_storage_location'),0)
  await p.keyboard.press('Escape'); await dialog(p).waitFor({state:'hidden'}); await focused(p,useDefault)
  await status(p,'unset')
  await p.waitForFunction(()=>window.orbitStorageQA.calls.some(c=>c.name==='cancel_storage_preview'))
  assert.deepEqual(await p.evaluate(()=>window.orbitStorageQA.calls.filter(c=>c.name==='cancel_storage_preview').map(c=>c.args)),[{token:preview.token}])
  assert.deepEqual(await probeCalls(p),[])
})

test('#82 创建：预检只读、七个目录、连续确认只提交一次凭据，成功后才允许打开，标签间隔离卷', async t => {
  const p = await setup(t)
  await enterStorage(p); await status(p,'unset')
  await action(panel(p),'选择文件夹').click(); await settle(p,'pick_storage_parent',preview)
  const d = dialog(p); await d.waitFor()
  assert.equal(await d.locator('[data-storage-target]').inputValue(), savedPath)
  assert.match(await d.innerText(), /现有资料仍保存在原位置/)
  assert.match(await d.innerText(), /新增资料暂时也不会写入这里/)
  assert.match(await d.innerText(), /100(?:\.0)?\s*GiB/)
  // The seven names may be displayed inside a collapsed structure disclosure.
  for (const name of ['database','library','canvas','backups','cache','logs','temp']) assert.ok((await d.textContent()).includes(name),name)
  await fits(p); await shot(p,'P4.2-Desktop-Preview-Mock')
  await action(d,'确认并创建').evaluate(b => { b.click(); b.click(); b.click() })
  await pending(p,'apply_storage_location')
  assert.equal(await cmdCount(p,'apply_storage_location'),1)
  assert.equal(await action(panel(p),'打开文件夹').filter({visible:true}).count(),0)
  assert.deepEqual(await p.evaluate(() => window.orbitStorageQA.calls.find(c=>c.name==='apply_storage_location').args), {token:preview.token})
  await settle(p,'apply_storage_location',{...ready,writeVerified:true})
  await status(p,'ready'); await dialog(p).waitFor({state:'hidden'})
  assert.equal(await panel(p).locator('[data-storage-path]').inputValue(), savedPath)
  assert.match(await panel(p).locator('[data-storage-capacity=available]').innerText(), /100(?:\.0)?\s*GiB/)
  assert.equal(await panel(p).getByRole('progressbar').evaluate(el=>el.value),75)
  await shot(p,'P4.2-Desktop-Ready-Mock')
  await action(panel(p),'打开文件夹').click(); await settle(p,'open_storage_location',null)
  assert.deepEqual(await probeCalls(p),['apply_storage_location','open_storage_location'])
  await tab(p,'系统信息').click()
  await panel(p).locator('[data-system-field=availableBytes]').filter({hasText:/60(?:\.0)?\s*GiB/}).waitFor()
  const ops=await p.evaluate(() => window.orbitStorageQA.calls)
  for (const c of ops.filter(c=>c.name!=='apply_storage_location')) assert.deepEqual(c.args??{}, {},c.name)
})

test('#82 检测与恢复：磁盘不可用保留路径，不自动探测写入，不用默认卷冒充；更改/恢复需再次预览', async t => {
  const p = await setup(t, {snapshot:{...ready,state:'unavailable',volume:null,errorCode:'VOLUME_UNAVAILABLE'}})
  await enterStorage(p); await status(p,'unavailable')
  assert.equal(await panel(p).locator('[data-storage-path]').inputValue(),savedPath)
  assert.equal(await panel(p).getByRole('progressbar').count(),0)
  assert.deepEqual(await probeCalls(p),[])
  await p.evaluate(s => {window.orbitStorageQA.snapshot=s}, ready)
  await action(panel(p),'重试').click(); await status(p,'ready')
  assert.deepEqual(await probeCalls(p),[])
  await action(panel(p),'重新检测').click()
  await settle(p,'verify_storage_location',{...ready,volume:{...volume,availableBytes:0},writeVerified:true})
  await panel(p).locator('[data-storage-capacity=available]').filter({hasText:/^0\s*GiB$/}).waitFor()
  assert.equal(await panel(p).getByRole('progressbar').evaluate(el=>el.value),100)
  await more(p); const restore=action(panel(p),'恢复默认位置')
  await restore.click(); await settle(p,'preview_default_storage',{...preview,path:defaultPath,currentPath:savedPath,mode:'default',volume:sys.volume})
  const d=dialog(p); await d.waitFor()
  assert.equal(await d.locator('[data-storage-target]').inputValue(),defaultPath)
  assert.match(await d.innerText(), /旧目录.*保留/)
  await action(d,'取消').click(); await d.waitFor({state:'hidden'})
  assert.equal(await panel(p).locator('[data-storage-path]').inputValue(),savedPath)
  assert.equal(await cmdCount(p,'apply_storage_location'),0)
  await action(panel(p),'更改位置').click(); await settle(p,'pick_storage_parent',{...preview,path:anotherPath,currentPath:savedPath,reusable:true})
  await action(dialog(p),'使用已有目录').click()
  await settle(p,'apply_storage_location','SYNTHETIC_PRIVATE_ERROR',{reject:true})
  await panel(p).getByRole('alert').filter({visible:true}).first().waitFor()
  assert.ok(!(await panel(p).innerText()).includes('SYNTHETIC_PRIVATE_ERROR'))
  assert.equal(await panel(p).locator('[data-storage-path]').inputValue(),savedPath)
  assert.equal(await cmdCount(p,'apply_storage_location'),1)
})

test('#82 损坏配置：恢复上次有效配置先预览，取消不写；再次显式确认后恢复', async t => {
  const p = await setup(t,{snapshot:{...initial,state:'unverified',errorCode:'CONFIG_CORRUPT',canRestorePrevious:true}})
  await enterStorage(p); await status(p,'unverified')
  const restore = action(panel(p),'恢复上次有效配置')
  if (!(await restore.isVisible())) await more(p)
  const prior={...preview,path:anotherPath,currentPath:null,reusable:true}
  await restore.click(); await settle(p,'preview_previous_storage',prior)
  await dialog(p).waitFor(); await p.keyboard.press('Escape'); await dialog(p).waitFor({state:'hidden'})
  assert.deepEqual(await probeCalls(p),[])
  if (!(await restore.isVisible())) await more(p)
  await restore.click(); await settle(p,'preview_previous_storage',prior)
  await action(dialog(p),'确认恢复配置').click()
  await settle(p,'apply_storage_location',{...ready,path:anotherPath,writeVerified:true})
  await status(p,'ready'); assert.equal(await panel(p).locator('[data-storage-path]').inputValue(),anotherPath)
})

test('#82 离开后忽略旧回包，不持久化桌面路径或凭据，取消/延迟期间不阻塞全站导航', async t => {
  const p = await setup(t)
  await p.evaluate(() => {window.orbitStorageQA.holdStatus=true})
  await enterStorage(p); await pending(p,'get_storage_status')
  await navigate(p,'Dashboard'); await p.locator('.module-card[data-module=knowledge]').waitFor()
  await enterStorage(p)
  await p.waitForFunction(()=>window.orbitStorageQA.pending.filter(x=>x.name==='get_storage_status'&&!x.done).length===2)
  await settle(p,'get_storage_status',ready,{newest:true}); await status(p,'ready')
  await settle(p,'get_storage_status',{...ready,path:anotherPath})
  await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  assert.equal(await panel(p).locator('[data-storage-path]').inputValue(),savedPath)
  await action(panel(p),'更改位置').click(); await pending(p,'pick_storage_parent')
  await navigate(p,'Dashboard'); await p.locator('.module-card[data-module=knowledge]').waitFor()
  await p.evaluate(s=>{window.orbitStorageQA.holdStatus=false;window.orbitStorageQA.snapshot=s},ready)
  await enterStorage(p); await status(p,'ready')
  const older = {...preview,token:'b'.repeat(32)}, newer={...preview,token:'c'.repeat(32),path:anotherPath}
  // New native preview returns before an old response is delivered to the unmounted view.
  await action(panel(p),'更改位置').click()
  await p.waitForFunction(()=>window.orbitStorageQA.pending.filter(x=>x.name==='pick_storage_parent'&&!x.done).length===2)
  await settle(p,'pick_storage_parent',newer,{newest:true}); await dialog(p).waitFor()
  await settle(p,'pick_storage_parent',older)
  await p.waitForFunction(t=>window.orbitStorageQA.calls.some(c=>c.name==='cancel_storage_preview'&&c.args?.token===t),older.token)
  assert.equal(await dialog(p).locator('[data-storage-target]').inputValue(),newer.path)
  assert.deepEqual(await p.evaluate(()=>window.orbitStorageQA.calls.filter(c=>c.name==='cancel_storage_preview').map(c=>c.args)),[{token:older.token}])
  await p.keyboard.press('Escape'); await dialog(p).waitFor({state:'hidden'})
  await p.waitForFunction(t=>window.orbitStorageQA.calls.some(c=>c.name==='cancel_storage_preview'&&c.args?.token===t),newer.token)
  assert.deepEqual(await probeCalls(p),[])
  const writes=await p.evaluate(()=>[...Object.values(localStorage),...Object.values(sessionStorage)].join('\n'))
  assert.ok(!writes.includes(savedPath)&&!writes.includes(preview.token))
})

test('#82 窄屏深色：未知容量不画比例、长路径完整复制、失败后可手选；缩放后按钮不遮挡', async t => {
  const p = await setup(t,{width:320,theme:'dark',snapshot:{...ready,path:longPath,volume:{...volume,totalBytes:null,availableBytes:null}}})
  await enterStorage(p); await status(p,'ready')
  assert.equal(await panel(p).getByRole('progressbar').count(),0)
  const field=panel(p).locator('[data-storage-path]'), copy=action(panel(p),'复制路径')
  assert.equal(await field.inputValue(),longPath)
  await copy.focus(); await p.keyboard.press('Enter')
  await p.waitForFunction(()=>window.orbitStorageQA.copies.length===1)
  assert.deepEqual(await p.evaluate(()=>window.orbitStorageQA.copies),[longPath])
  await p.evaluate(()=>{window.orbitStorageQA.denyCopy=true}); await copy.click()
  await panel(p).getByText(/手动选取|手动选择|手动复制/).first().waitFor()
  await field.focus(); await p.keyboard.press('ControlOrMeta+a')
  assert.equal(await field.evaluate(el=>el.value.slice(el.selectionStart,el.selectionEnd)), longPath)
  await fits(p); await shot(p,'P4.2-Desktop-Narrow-Dark-Mock')
  for (const zoom of [1.25,1.5]) {
    await p.setViewportSize({width:960,height:720})
    // Simulate the layout pressure of high zoom; this is not OS display scaling.
    await p.evaluate(z=>{document.documentElement.style.zoom=String(z)},zoom)
    await fits(p)
    const button=action(panel(p),'更改位置')
    await button.scrollIntoViewIfNeeded()
    await button.click({trial:true})
  }
})

test('#82 保存未返回时模拟路由重入：读取新的原生状态，不使用旧操作的成功提示', async t => {
  const p = await setup(t)
  await enterStorage(p); await status(p,'unset')
  await action(panel(p),'使用默认位置').click()
  await settle(p,'preview_default_storage',{...preview,mode:'default',path:defaultPath,volume:sys.volume})
  await action(dialog(p),'确认并创建').click()
  await pending(p,'apply_storage_location')
  // Native-modal submission intentionally keeps the rest of the document inert;
  // simulate an external in-app route change while the operation is pending.
  const nav=p.locator('#desktop-sidebar').getByRole('button',{name:'Dashboard'})
  await nav.evaluate(b=>b.click())
  await p.locator('.module-card[data-module=knowledge]').waitFor()
  await enterStorage(p)
  await settle(p,'apply_storage_location',{...ready,path:defaultPath,mode:'default',volume:sys.volume,writeVerified:true})
  await status(p,'ready')
  assert.equal(await cmdCount(p,'apply_storage_location'),1)
  assert.equal(await panel(p).locator('[data-storage-path]').inputValue(),defaultPath)
  assert.equal(await panel(p).getByText('已保存数据目录。',{exact:true}).count(),0)
  await panel(p).getByText(/未验证当前可写性/).waitFor()
})

// Same UI confirmation, different native boundary: a rejected publish keeps the old
// pointer; a read-back failure may already have published the new pointer. In neither
// case may the UI claim success or retry the mutation by reusing its one-shot ticket.
for (const [code, alert, afterRead] of [
  ['CONFIG_SAVE_FAILED', /未能保存新配置/, savedPath],
  ['CONFIG_READBACK_FAILED', /读回确认未完成/, anotherPath],
]) test('#84 '+code+'：不宣告成功，重试只读取原生当前状态', async t => {
  const p = await setup(t, {snapshot: ready})
  await enterStorage(p); await status(p,'ready')
  await action(panel(p),'更改位置').click()
  await settle(p,'pick_storage_parent',{...preview,currentPath:savedPath,path:anotherPath})
  await action(dialog(p),'确认并创建').click()
  await settle(p,'apply_storage_location',code,{reject:true})
  await status(p,'unverified')
  const error = panel(p).getByRole('alert').filter({hasText:alert})
  await error.waitFor()
  assert.ok(!(await error.innerText()).includes(code))
  assert.match(await error.innerText(),/上次结果，当前状态尚未确认/)
  assert.equal(await dialog(p).count(),0)
  assert.equal(await panel(p).locator('[data-storage-path]').inputValue(),savedPath)
  assert.equal(await action(panel(p),'打开文件夹').count(),0)
  assert.equal(await panel(p).getByText('已保存数据目录。',{exact:true}).count(),0)
  assert.equal(await cmdCount(p,'get_storage_status'),1)
  await p.evaluate(snapshot=>{ window.orbitStorageQA.snapshot=snapshot },{...ready,path:afterRead})
  await action(panel(p),'重试').click()
  await status(p,'ready')
  assert.equal(await cmdCount(p,'get_storage_status'),2)
  assert.deepEqual(await probeCalls(p),['apply_storage_location'])
  assert.equal(await panel(p).locator('[data-storage-path]').inputValue(),afterRead)
  assert.equal(await panel(p).getByText('已保存数据目录。',{exact:true}).count(),0)
  await panel(p).getByText(/未验证当前可写性/).waitFor()
})

test('#84 首次发布失败：保持未配置、丢弃旧票据；重新选择后显式确认才再提交', async t => {
  const p = await setup(t)
  await enterStorage(p); await status(p,'unset')
  await action(panel(p),'选择文件夹').click(); await settle(p,'pick_storage_parent',preview)
  await action(dialog(p),'确认并创建').click()
  await settle(p,'apply_storage_location','CONFIG_SAVE_FAILED',{reject:true})
  await status(p,'unverified')
  const error = panel(p).getByRole('alert').filter({hasText:/未能保存新配置/})
  await error.waitFor()
  assert.ok(!(await error.innerText()).includes('CONFIG_SAVE_FAILED'))
  assert.equal(await panel(p).locator('[data-storage-path]').count(),0)
  assert.equal(await action(panel(p),'打开文件夹').count(),0)
  assert.equal(await panel(p).getByText('已保存数据目录。',{exact:true}).count(),0)
  await action(panel(p),'重试').click(); await status(p,'unset')
  const second = {...preview,token:'d'.repeat(32),path:anotherPath}
  await action(panel(p),'选择文件夹').click(); await settle(p,'pick_storage_parent',second)
  assert.equal(await dialog(p).locator('[data-storage-target]').inputValue(),anotherPath)
  assert.deepEqual(await probeCalls(p),['apply_storage_location'])
  await action(dialog(p),'确认并创建').click()
  await settle(p,'apply_storage_location',{...ready,path:anotherPath,writeVerified:true})
  await status(p,'ready'); await panel(p).getByText('已保存数据目录。',{exact:true}).waitFor()
  const args=await p.evaluate(()=>window.orbitStorageQA.calls.filter(c=>c.name==='apply_storage_location').map(c=>c.args))
  assert.deepEqual(args,[{token:preview.token},{token:second.token}])
})
