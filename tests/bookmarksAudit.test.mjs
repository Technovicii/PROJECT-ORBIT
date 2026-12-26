// Independent black-box checks of the two external boundaries: tab launch and existing Canvas files.
// Only the single, explicitly activated synthetic URL may be intercepted; no Internet access.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {ZipReader,Uint8ArrayReader,Uint8ArrayWriter} from '@zip.js/zip.js'
import {origin,profile} from './browserProfile.mjs'
import {button,start,surface,nav} from './canvasBrowserHelpers.mjs'
import {downloadFallback,downloaded,popup} from './canvasExportQaHelpers.mjs'

const dialog=(p,name)=>p.getByRole('dialog',{name,exact:true})
const result=p=>p.getByRole('list',{name:'收藏结果',exact:true})
async function add(p,title,url) {
  await button(p,'添加收藏').click()
  const d=dialog(p,'添加收藏')
  await d.getByLabel('网址',{exact:true}).fill(url)
  await d.getByLabel('标题',{exact:true}).fill(title)
  await button(d,'保存收藏').click();await d.waitFor({state:'hidden'})
}
async function prefs(p) {
  await button(p,'收藏中心更多').click(); await button(dialog(p,'收藏中心更多'),'收藏偏好').click()
  return dialog(p,'收藏偏好')
}
async function confirmImport(p,data,name) {
  await button(p,'导入').click()
  const d=dialog(p,'导入画布')
  await d.locator('input[type=file]').setInputFiles({name,mimeType:'application/zip',buffer:data})
  await d.getByText(/校验通过/).waitFor();await button(d,'确认导入').click()
  await button(d,'打开新画布').click();await surface(p).waitFor()
  if(await button(p,'关闭操作提示').isVisible())await button(p,'关闭操作提示').click()
  await p.waitForFunction(()=>[...document.querySelectorAll('.canvas-world img')].some(i=>i.complete&&i.naturalWidth>0))
}
async function picture(bytes) {
  const r=new ZipReader(new Uint8ArrayReader(bytes),{useWebWorkers:false})
  try {const e=(await r.getEntries()).filter(x=>x.filename.startsWith('assets/'));assert.equal(e.length,1)
    return Buffer.from(await e[0].getData(new Uint8ArrayWriter(),{checkSignature:true}))
  } finally {await r.close()}
}

test('#54 独审：键盘与中键打开真实新标签，不携带来源/父页；最近访问开关不阻断打开',async t=>{
  const {page:p,context}=await profile(t,1440,false),url='https://bookmarks-audit.invalid/guide?section=2',title='课程导航（合成）'
  // On a cold shared runner, initial module/IDB mount can exceed the routine 12s action timeout.
  p.setDefaultTimeout(45000)
  let permitted=false,visits=0
  await context.route(url,async r=>{
    assert.equal(permitted,true,'only the explicit pointer/keyboard activation may open this page');permitted=false;visits++
    assert.equal(r.request().resourceType(),'document');assert.equal(r.request().isNavigationRequest(),true)
    assert.ok(!(await r.request().allHeaders()).referer)
    return r.fulfill({contentType:'text/html;charset=utf-8',body:'<!doctype html><title>合成测试页</title><main>仅测试路由，无网络</main>'})
  })
  await p.goto(origin);await p.locator('.module-card[data-module=bookmarks]').click();await add(p,title,url)
  const l=result(p).getByRole('link',{name:title,exact:true})
  await l.waitFor();await result(p).getByText('bookmarks-audit.invalid',{exact:true}).waitFor()
  assert.equal(visits,0);assert.equal(context.pages().length,1)
  async function activate(via) {
    permitted=true
    const [newPage]=await Promise.all([context.waitForEvent('page'),via()])
    await newPage.getByText('仅测试路由，无网络').waitFor()
    assert.equal(newPage.url(),url);assert.deepEqual(await newPage.evaluate(()=>[opener===null,document.referrer]),[true,''])
    await newPage.close()
  }
  await l.focus();await activate(()=>p.keyboard.press('Enter'))
  await button(p,'最近访问').click();await l.waitFor()
  const pref=await prefs(p),toggle=pref.getByLabel('记录从 ORBIT 打开的网站')
  assert.equal(await toggle.isChecked(),true);await toggle.click()
  // This is a transactional preference. Wait for Dexie liveQuery to publish the saved value.
  await p.waitForFunction(()=>[...document.querySelectorAll('dialog[open] label')].some(l=>l.textContent.includes('记录从 ORBIT 打开的网站')&&l.querySelector('input')?.checked===false))
  p.once('dialog',d=>d.accept());await button(pref,'清除访问记录').click();await p.keyboard.press('Escape')
  await l.waitFor({state:'hidden'});await button(p,'全部收藏').click();await l.waitFor()
  await activate(()=>l.click({button:'middle'}));await button(p,'最近访问').click()
  await p.getByText('这里还没有收藏',{exact:true}).waitFor()
  assert.equal(visits,2)
})

test('#54 独审：收藏回收和永久删除不触碰画布图片；实际另存、空环境重导后显示原图',async t=>{
  const legacy=await readFile('docs/samples/46-synthetic-board.orbitcanvas'),expected=await picture(legacy)
  const {page:p}=await profile(t,1440,false);await start(p);await confirmImport(p,legacy,'历史样本.orbitcanvas')
  await nav(p,'Bookmarks').click();await add(p,'可回收的合成书签','https://bookmarks-audit.invalid/purge')
  await button(p,'更多操作：可回收的合成书签').click();await button(dialog(p,'收藏操作'),'移入回收站').click()
  await button(p,'回收站').click();await button(p,'更多操作：可回收的合成书签').click()
  await button(dialog(p,'收藏操作'),'永久删除').click();await button(dialog(p,'永久删除收藏'),'确认永久删除').click()
  await p.getByText('回收站中没有匹配的收藏',{exact:true}).waitFor()
  await nav(p,'Canvas').click();await surface(p).waitFor()
  await downloadFallback(p);const d=await popup(p,'保存可编辑副本')
  const out=await downloaded(p,()=>button(d,'保存可编辑副本').click())
  assert.deepEqual(await picture(out.bytes),expected)
  const {page:q}=await profile(t,1440,false);await start(q)
  await confirmImport(q,out.bytes,out.filename)
  const stored=await q.evaluate(async()=>{
    const read=r=>new Promise((yes,no)=>{r.onsuccess=()=>yes(r.result);r.onerror=()=>no(r.error)})
    const db=await read(indexedDB.open('orbit.canvas'))
    try{const rows=await read(db.transaction('assets').objectStore('assets').getAll())
      return await Promise.all(rows.map(async a=>[...new Uint8Array(await a.blob.arrayBuffer())]))}finally{db.close()}
  })
  assert.equal(stored.length,1);assert.deepEqual(Buffer.from(stored[0]),expected)
  t.diagnostic('旧样本、实际另存工程及新环境原始图像逐字节一致：'+expected.byteLength+' B')
})
