import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {test,before,after} from 'node:test'
import {build} from 'vite'
import {chromium} from 'playwright-core'

let code,browser
before(async()=>{
  const result=await build({configFile:false,logLevel:'error',build:{write:false,
    lib:{entry:resolve('src/bookmarks/repository.ts'),formats:['iife'],name:'bookmarksTest'}}})
  code=(Array.isArray(result)?result[0]:result).output.find(x=>x.type==='chunk').code
  browser=await chromium.launch(process.env.ORBIT_TEST_BROWSER_PATH?{executablePath:process.env.ORBIT_TEST_BROWSER_PATH}:{channel:'msedge'})
})
after(async()=>await browser?.close())
async function profile(t){
  const ctx=await browser.newContext({offline:true,serviceWorkers:'block'});t.after(()=>ctx.close())
  const events=[];await ctx.route('**/*',r=>{
    if(r.request().url()==='http://127.0.0.1:43217/')return r.fulfill({contentType:'text/html',body:'<title>ORBIT 合成收藏验收</title>'})
    events.push(r.request().resourceType());return r.abort()
  });t.after(()=>assert.deepEqual(events,[]))
  return async()=>{const p=await ctx.newPage();await p.goto('http://127.0.0.1:43217/');await p.addScriptTag({content:code});return p}
}
const op=(p,n,...args)=>p.evaluate(([n,a])=>window.bookmarksTest[n](...a),[n,args])
const pick=b=>({id:b.id,revision:b.revision})
test('跨页唯一网址、陈旧草稿、实时快照；回收站冲突和撤销绑定版本，资料库/画布库不被创建',async t=>{
  const tab=await profile(t),p=await tab(),q=await tab()
  await q.evaluate(()=>{window.updates=[];window.unsub=window.bookmarksTest.subscribeSnapshot(s=>updates.push(s.generation),e=>{throw e})})
  const d={url:'example.test',title:'同名',note:'不能覆盖',tags:['机械','课程设计','机械']}
  const both=await Promise.allSettled([op(p,'saveBookmark',d),op(q,'saveBookmark',{...d,url:'HTTPS://EXAMPLE.TEST:443/'})])
  assert.equal(both.filter(r=>r.status==='fulfilled').length,1)
  assert.match(both.find(r=>r.status==='rejected').reason.message,/已经收藏/)
  const b=both.find(r=>r.status==='fulfilled').value
  assert.equal(b.tagIds.length,2)
  const other=await op(p,'saveBookmark',{url:'example.test/#second',title:'同名'})
  await q.waitForFunction(()=>updates.at(-1)===2);await q.evaluate(()=>unsub())
  const edited=await op(q,'saveBookmark',{...d,title:'名称2'},b.id,b.revision)
  await assert.rejects(()=>op(p,'saveBookmark',{...d,title:'过期'},b.id,b.revision),/其他页面/)
  const [del]= (await op(p,'applyBulk',[pick(edited)],{kind:'trash'})).items
  await assert.rejects(()=>op(p,'saveBookmark',d),/回收站/)
  const restored=(await op(q,'applyBulk',[del],{kind:'restore'})).items
  const del2=(await op(q,'applyBulk',restored,{kind:'trash'})).items
  await assert.rejects(()=>op(p,'applyBulk',[del],{kind:'restore'}),/其他页面/)
  await assert.rejects(()=>op(p,'applyBulk',[del2[0],pick(other)],{kind:'purge'}),/其他页面/)
  assert.equal((await op(q,'readSnapshot')).bookmarks.length,2)
  await op(q,'applyBulk',del2,{kind:'purge'})
  const s=await op(q,'readSnapshot');assert.deepEqual(s.bookmarks.map(x=>x.id),[other.id])
  assert.deepEqual(await q.evaluate(async()=>(await indexedDB.databases()).map(x=>[x.name,x.version])),[['orbit.bookmarks',10]])
})
test('文件夹树：禁止环与同级重名，上移不级联，失效目录恢复转未分类并提示；标签合并不丢收藏',async t=>{
  const p=await(await profile(t))(),fold=(name,parentId=null,id,r)=>op(p,'saveFolder',{name,parentId},id,r)
  const a=await fold('机械'),b=await fold('手册',a.id),c=await fold('嵌套',b.id),other=await fold('嵌套',a.id)
  await assert.rejects(()=>fold('机械',c.id,a.id,a.revision),/自身或子目录/)
  await assert.rejects(()=>fold('手册',a.id),/同名/)
  await assert.rejects(()=>op(p,'deleteFolder',b.id,b.revision),/上移后/)
  await fold('另一目录',a.id,other.id,other.revision)
  const x=await op(p,'saveBookmark',{url:'example.test/x',folderId:b.id,tags:['A','B']})
  const y=await op(p,'saveBookmark',{url:'example.test/y',folderId:b.id,tags:['A']})
  const snapshot=await op(p,'readSnapshot'),tagA=snapshot.tags.find(t=>t.name==='A'),tagB=snapshot.tags.find(t=>t.name==='B')
  const del=(await op(p,'applyBulk',[pick(y)],{kind:'trash'})).items
  await assert.rejects(()=>op(p,'deleteFolder',b.id,b.revision,snapshot.generation),/其他页面/)
  assert.deepEqual(await op(p,'deleteFolder',b.id,b.revision),{bookmarks:1,folders:1})
  const s=await op(p,'readSnapshot');assert.equal(s.bookmarks.find(v=>v.id===x.id).folderId,a.id)
  assert.equal(s.folders.find(v=>v.id===c.id).parentId,a.id)
  assert.equal((await op(p,'applyBulk',del,{kind:'restore'})).unfiled,1)
  assert.equal(await op(p,'mergeTags',tagA.id,tagB.id),2)
  const merged=await op(p,'readSnapshot')
  assert.ok(merged.bookmarks.every(v=>v.tagIds.length===1&&v.tagIds[0]===tagB.id))
  await op(p,'mergeTags',tagB.id,null);assert.ok((await op(p,'readSnapshot')).bookmarks.every(v=>!v.tagIds.length))
})
test('排序/偏好/访问/检测：偏好、访问与检测不改内容时间；旧网址回调丢弃；双页批量原子失败',async t=>{
  const tab=await profile(t),p=await tab(),q=await tab()
  const a=await op(p,'saveBookmark',{url:'https://example.test/a'}),b=await op(q,'saveBookmark',{url:'https://example.test/b'})
  const pa=await op(p,'togglePin',a.id,a.revision),pb=await op(q,'togglePin',b.id,b.revision)
  await op(p,'movePin',b.id,a.id);let snapshot=await op(q,'readSnapshot')
  assert.deepEqual(snapshot.bookmarks.sort((a,b)=>a.pinnedOrder-b.pinnedOrder).map(x=>x.id),[b.id,a.id])
  const prior=snapshot.bookmarks.find(x=>x.id===a.id)
  assert.equal(await op(q,'recordVisit',a.id),true)
  await op(p,'setPreferences',{recordVisits:false,view:'list'})
  const check={status:'unknown',checkedAt:1,reason:'无法确认'}
  assert.equal(await op(q,'saveCheck',a.id,a.canonicalUrl,check),true)
  assert.equal(await op(q,'recordVisit',b.id),false)
  const current=(await op(p,'readSnapshot')).bookmarks.find(x=>x.id===a.id)
  assert.equal(current.updatedAt,prior.updatedAt);assert.equal(current.revision,prior.revision);assert.ok(current.visitedAt)
  await op(p,'clearVisits');const edit=await op(p,'saveBookmark',{url:'https://example.test/new'},a.id,current.revision)
  assert.equal(edit.check,undefined);assert.equal(await op(q,'saveCheck',a.id,a.canonicalUrl,check),false)
  await assert.rejects(()=>op(q,'applyBulk',[pick(pb),pick(pa)],{kind:'tag-add',tags:['未写入']}))
  snapshot=await op(q,'readSnapshot');assert.equal(snapshot.tags.length,0);assert.equal(snapshot.preferences.view,'list')
  assert.ok(snapshot.bookmarks.every(b=>b.visitedAt===null))
})
test('导入写入原子代次/配额回滚，图片隔离、元数据快照不读图、按需同事务导出',async t=>{
  const p=await(await profile(t))()
  const res=await p.evaluate(async()=>{
    const r=window.bookmarksTest, blob=new Blob([new Uint8Array([1,2,3])],{type:'image/png'})
    const a=await r.saveBookmark({url:'example.test/a',icon:blob,cover:blob}), b=await r.saveBookmark({url:'example.test/b',icon:blob})
    const norm=await r.readSnapshot(); if(norm.bookmarks.some(x=>'blob' in x))throw Error('元数据读图')
    let rollback=false, stale=false
    try{await r.runImport(norm.generation,async db=>{await db.folders.add({id:'not-kept',name:'原子测试',parentId:null,revision:'r',order:0});throw new DOMException('simulated','QuotaExceededError')})}
    catch(e){rollback=e.message.includes('空间不足')}
    try{await r.runImport(norm.generation-1,async()=>{})}catch(e){stale=e.message.includes('刷新导入预览')}
    const del=await r.applyBulk([{id:a.id,revision:a.revision}],{kind:'trash'})
    const out=await r.readExportSnapshot(true),plain=await r.readExportSnapshot(false)
    await r.applyBulk(del.items,{kind:'purge'})
    return {rollback,stale,folders:(await r.readSnapshot()).folders.length,images:out.images.map(i=>i.id),
      expected:b.iconId,without:plain.images.length,missing:!(await r.readImage(a.coverId)),bytes:[...new Uint8Array(await(await r.readImage(b.iconId)).arrayBuffer())]}
  })
  assert.deepEqual(res,{rollback:true,stale:true,folders:0,images:[res.expected],expected:res.expected,without:0,missing:true,bytes:[1,2,3]})
})
test('更高原生版本禁止旧客户端写入，不创建空表或回退数据库',async t=>{
  const p=await(await profile(t))()
  await p.evaluate(()=>new Promise((resolve,reject)=>{const r=indexedDB.open('orbit.bookmarks',20);r.onupgradeneeded=()=>{r.result.createObjectStore('future')};r.onsuccess=()=>{r.result.close();resolve()};r.onerror=()=>reject(r.error)}))
  await assert.rejects(()=>op(p,'saveBookmark',{url:'example.test'}))
  const tables=await p.evaluate(()=>new Promise(resolve=>{const r=indexedDB.open('orbit.bookmarks',20);r.onsuccess=()=>{const names=[...r.result.objectStoreNames];r.result.close();resolve(names)}}))
  assert.deepEqual(tables,['future'])
})
