import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {before,after,test} from 'node:test'
import {build} from 'vite'
import {chromium} from 'playwright-core'

// Fixed, externally written v1 DEFLATE fixture (Python zipfile). This test
// must continue to pass when a later writer/DB version is introduced.
let browser,source,fixture
const origin='https://orbit-archive-fixture.test'
before(async()=>{
  const [out,data]=await Promise.all([
    build({configFile:false,logLevel:'error',build:{write:false,lib:{entry:resolve('src/canvas/editableArchive.ts'),name:'archive',formats:['iife']}}}),
    readFile(new URL('./fixtures/editable-v1-deflate.base64',import.meta.url),'utf8')])
  source=(Array.isArray(out)?out[0]:out).output.find(c=>c.type==='chunk').code
  fixture=data.trim()
  browser=await chromium.launch(process.env.ORBIT_TEST_BROWSER_PATH?{executablePath:process.env.ORBIT_TEST_BROWSER_PATH}:{channel:'msedge'})
})
after(async()=>{await browser?.close()})
test('静态 v1 DEFLATE 文件 → 全新浏览器数据库 → 原子开板 → 当前 STORE 工程可重读',async t=>{
  const c=await browser.newContext({offline:true,serviceWorkers:'block'})
  t.after(()=>c.close())
  const p=await c.newPage(),external=[]
  await p.route('**/*',r=>{if(r.request().url()===origin+'/')return r.fulfill({contentType:'text/html',body:'<!doctype html><title>工程协议兼容</title>'});external.push(r.request().url());return r.abort()})
  await p.goto(origin);await p.addScriptTag({content:source})
  const value=await p.evaluate(async b64=>{
    const original=new Blob([Uint8Array.from(atob(b64),v=>v.charCodeAt(0))]),preview=await archive.inspectEditableArchive(original)
    const before=await indexedDB.databases(),board=await archive.importEditableArchive(preview)
    const result=await archive.saveEditableArchive(board),second=await archive.inspectEditableArchive(result)
    const idb=await new Promise((ok,no)=>{const q=indexedDB.open('orbit.canvas');q.onsuccess=()=>ok(q.result);q.onerror=()=>no(q.error)})
    const tx=idb.transaction(['nodes','views','boards'])
    const read=key=>new Promise((ok,no)=>{const q=tx.objectStore(key).getAll();q.onsuccess=()=>ok(q.result);q.onerror=()=>no(q.error)})
    const [nodes,views,boards]=await Promise.all(['nodes','views','boards'].map(read));idb.close()
    return {before:before.length,info:preview.info,resultInfo:second.info,nodes,views,boards}
  },fixture)
  assert.equal(value.before,0,'review does not create or upgrade storage')
  assert.equal(value.info.title,'合成 v1 文档');assert.equal(value.info.nodes,1);assert.equal(value.info.assets,0)
  assert.deepEqual(value.resultInfo,value.info)
  assert.equal(value.nodes[0].text,'合成兼容样例');assert.notEqual(value.nodes[0].id,'n000001')
  assert.equal(value.nodes[0].boardId,value.boards[0].id);assert.equal(value.views[0].cx,-12)
  assert.deepEqual(external,[])
})
