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

test('V2 五站跨目录建夹与移动，精确撤销、无关收藏及 Blob 未动，三态多标签按差量恢复',async t=>{
  const p=await(await profile(t))()
  const ret=await p.evaluate(async()=>{
    const r=window.bookmarksTest,link=x=>({id:x.id,revision:x.revision}), blob=new Blob(['cover'],{type:'image/png'})
    const folders=await Promise.all(['课程','工程','设计'].map(name=>r.saveFolder({name,parentId:null})))
    const sites=[]
    for(let i=0;i<8;i++)sites.push(await r.saveBookmark({url:'example.test/'+i,title:'合成'+i,
      folderId:folders[i%4]?.id??null,tags:i%2?['设计','保留']:['编程','保留'],cover:blob}))
    const opened=[],original=IDBDatabase.prototype.transaction
    IDBDatabase.prototype.transaction=function(...args){opened.push(Array.from(args[0]));return original.apply(this,args)}
    const before=await r.readSnapshot(),chosen=[sites[0],sites[2],sites[3],sites[5],sites[7]].map(link)
    const move=await r.applyBulk(chosen,{kind:'move-new',parentId:null,name:'学习网站'})
    const middle=await r.readSnapshot()
    const back=await r.undoBulk(move.undo),after=await r.readSnapshot(),track=s=>s.bookmarks.map(x=>[x.id,x.folderId,x.tagIds,x.coverId])
    const newChosen=after.bookmarks.filter(b=>chosen.some(s=>s.id===b.id)).map(link)
    const tags=await r.applyBulk(newChosen,{kind:'tag-edit',add:['学习','设计'],remove:['编程']})
    const tagged=await r.readSnapshot(),repeat=await r.applyBulk(tags.items,{kind:'tag-add',tags:['学习','设计']})
    await r.undoBulk(tags.undo);const final=await r.readSnapshot()
    IDBDatabase.prototype.transaction=original
    return {move:move.changed,only:middle.bookmarks.filter(x=>x.folderId===move.createdFolder.id).map(x=>x.id).sort(),
      ids:chosen.map(x=>x.id).sort(),back,same:JSON.stringify(track(before))===JSON.stringify(track(after)),
      unselectedUnchanged:before.bookmarks.filter(x=>!chosen.some(c=>c.id===x.id)).every(x=>middle.bookmarks.find(y=>y.id===x.id).revision===x.revision),
      tags:tags.changed,none:repeat.changed,noops:repeat.unchanged,generation:tagged.generation===final.generation-1,
      final:JSON.stringify(track(final))===JSON.stringify(track(before)),images:opened.some(t=>t.includes('imageBlobs'))}
  })
  assert.deepEqual(ret,{move:5,only:ret.ids,ids:ret.ids,back:{changed:5,removedFolder:true},same:true,unselectedUnchanged:true,
    tags:5,none:0,noops:5,generation:true,final:true,images:false})
  await p.reload();await p.addScriptTag({content:code});assert.equal((await op(p,'readSnapshot')).folders.length,3)
})

test('V2 跨页稳定 ID 快照、删除目标、旧编辑、标签越限、建夹写入失败均全批回滚',async t=>{
  const tab=await profile(t),p=await tab(),q=await tab()
  const drafts=Array.from({length:86},(_,i)=>({url:'list.test/'+i,title:'第'+i+'站',tags:i===85?Array.from({length:50},(_,j)=>'t'+j):[]}))
  const all=await op(p,'insertConfirmedBookmarks',drafts,0),chosen=all.filter((_,i)=>i!==30)
  await op(q,'saveBookmark',{url:'list.test/new'})
  await assert.rejects(()=>op(p,'applyBulk',chosen,{kind:'tag-add',tags:['越限时回滚']}),/第85站/)
  assert.equal((await op(p,'readSnapshot')).tags.length,50)
  const folder=await op(q,'saveFolder',{name:'目标',parentId:null})
  await op(q,'deleteFolder',folder.id,folder.revision)
  await assert.rejects(()=>op(p,'applyBulk',chosen,{kind:'move',folderId:folder.id,folderRevision:folder.revision}),/目标文件夹/)
  const before=await op(p,'readSnapshot')
  const failure=await p.evaluate(async selection=>{
    const method=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=function(...args){
      if(this.name==='bookmarks')throw new DOMException('fixture','QuotaExceededError')
      return method.apply(this,args)
    }
    try{await window.bookmarksTest.applyBulk(selection,{kind:'move-new',name:'不能留下空文件夹',parentId:null});return false}
    catch(e){return e.message}finally{IDBObjectStore.prototype.put=method}
  },chosen)
  assert.match(failure,/空间不足/);assert.deepEqual(await op(p,'readSnapshot'),before)
  const moved=await op(p,'applyBulk',chosen,{kind:'move-new',name:'收藏夹',parentId:null})
  let snap=await op(q,'readSnapshot');assert.equal(snap.bookmarks.filter(x=>x.folderId===moved.createdFolder.id).length,85)
  const changed=snap.bookmarks.find(b=>b.id===chosen[45].id)
  await op(q,'saveBookmark',{url:changed.url,note:'另一页面更新'},changed.id,changed.revision)
  await assert.rejects(()=>op(p,'undoBulk',moved.undo),/第/)
  snap=await op(q,'readSnapshot');assert.equal(snap.bookmarks.filter(b=>b.folderId===moved.createdFolder.id).length,85)
  assert.equal(snap.bookmarks.find(b=>b.id===all[30].id).folderId,null)
})
test('V2 撤销保留已被使用或改名的新目录，跳过目标内站点、保护目标版本',async t=>{
  const p=await(await profile(t))(),a=await op(p,'saveBookmark',{url:'a.test'})
  const move=await op(p,'applyBulk',[pick(a)],{kind:'move-new',name:'学习',parentId:null}),f=move.createdFolder
  const other=await op(p,'saveBookmark',{url:'b.test',folderId:f.id})
  await op(p,'saveFolder',{name:'重命名',parentId:null},f.id,f.revision)
  await assert.rejects(()=>op(p,'applyBulk',move.items,{kind:'move',folderId:f.id,folderRevision:f.revision}),/目标文件夹已变化/)
  const no=await op(p,'applyBulk',move.items,{kind:'move',folderId:f.id});assert.equal(no.changed,0);assert.deepEqual(no.items,move.items)
  assert.equal((await op(p,'undoBulk',move.undo)).removedFolder,false)
  const s=await op(p,'readSnapshot');assert.equal(s.folders[0].name,'重命名');assert.equal(s.bookmarks.find(x=>x.id===other.id).folderId,f.id)
})
test('V2 粘贴：输入重复/回收站/预览过期不写入；手动排序刷新保留且不改置顶',async t=>{
  const p=await(await profile(t))()
  await assert.rejects(()=>op(p,'insertConfirmedBookmarks',[{url:'a.test'},{url:'HTTPS://A.TEST/'}],0),/重复/)
  const all=await op(p,'insertConfirmedBookmarks',['a','b','c'].map(x=>({url:x+'.test',tags:['学习']})),0)
  const trashed=await op(p,'applyBulk',[all[2]],{kind:'trash'})
  let s=await op(p,'readSnapshot')
  await assert.rejects(()=>op(p,'insertConfirmedBookmarks',[{url:'d.test'},{url:'c.test'}],s.generation),/回收站/)
  await assert.rejects(()=>op(p,'insertConfirmedBookmarks',[{url:'d.test'}],0),/刷新预览/)
  await op(p,'applyBulk',trashed.items,{kind:'restore'})
  await op(p,'togglePin',all[0].id,all[0].revision);s=await op(p,'readSnapshot')
  const ordered=s.bookmarks.sort((a,b)=>b.createdAt-a.createdAt||a.id.localeCompare(b.id)),last=ordered.at(-1)
  await op(p,'moveBookmarkBefore',pick(last),pick(ordered[0]),null,s.generation)
  await p.reload();await p.addScriptTag({content:code});const final=await op(p,'readSnapshot')
  assert.equal(final.bookmarks.sort((a,b)=>a.manualOrder-b.manualOrder)[0].id,last.id)
  assert.equal(final.bookmarks.find(x=>x.id===all[0].id).pinnedOrder,0);assert.equal(final.bookmarks.length,3)
})
test('V2 人工相似合并与撤销：覆盖字段显式选择，复用封面不读取 Blob；次项原样恢复，原拥有者永久删除后仍可用',async t=>{
  const p=await(await profile(t))()
  const result=await p.evaluate(async()=>{
    const r=window.bookmarksTest,pick=x=>({id:x.id,revision:x.revision})
    const folder=await r.saveFolder({name:'课程',parentId:null})
    const one=await r.saveBookmark({url:'https://a.test/Path?utm_source=left#H',title:'主标题',note:'主备注',tags:['原','共有'],cover:new Blob(['A'],{type:'image/png'})})
    const two=await r.saveBookmark({url:'https://a.test/Path?utm_source=right#H',title:'次标题',folderId:folder.id,note:'次备注',tags:['共有','学习'],cover:new Blob(['B'],{type:'image/png'})})
    const opts={title:true,note:true,tags:'secondary',folder:true,cover:true}
    const transactions=[],orig=IDBDatabase.prototype.transaction
    IDBDatabase.prototype.transaction=function(...args){transactions.push(Array.from(args[0]));return orig.apply(this,args)}
    const undo=await r.mergeDuplicate(pick(one),pick(two),opts)
    IDBDatabase.prototype.transaction=orig
    const merged=await r.readExportSnapshot(true),primary=merged.snapshot.bookmarks[0]
    if(primary.url!==one.url||primary.title!==two.title||primary.folderId!==folder.id||primary.note!==two.note||primary.coverId!==two.coverId||merged.images[0].id!==two.coverId)throw Error('字段选择未生效')
    await r.undoBulk(undo);let s=await r.readSnapshot(),a=s.bookmarks.find(x=>x.id===one.id),b=s.bookmarks.find(x=>x.id===two.id)
    for(const [now,before] of [[a,one],[b,two]])for(const key of ['title','url','folderId','note','tagIds','deletedAt','coverId','selectedCover']){
      if(JSON.stringify(now[key])!==JSON.stringify(before[key]))throw Error('撤销丢失原字段 '+key)
    }
    const again=await r.mergeDuplicate(pick(a),pick(b),opts)
    await r.applyBulk([again.entries[1]],{kind:'restore'})
    s=await r.readSnapshot();b=s.bookmarks.find(x=>x.id===two.id)
    if(b.coverId!==two.coverId||b.url!==two.url||b.deletedAt!==null)throw Error('普通恢复丢失原次项')
    const trash=await r.applyBulk([pick(b)],{kind:'trash'});await r.applyBulk(trash.items,{kind:'purge'})
    const after=await r.readExportSnapshot(true)
    const bytes=await after.images[0].blob.text()
    a=(await r.readSnapshot()).bookmarks[0];await r.saveBookmark({url:a.url,cover:null},a.id,a.revision)
    return [transactions.some(t=>t.includes('imageBlobs')),bytes,!!await r.readImage(two.coverId),!!await r.readImage(one.coverId)]
  })
  assert.deepEqual(result,[false,'B',false,false])
})

test('V2 导出按显示次数计算共享封面预算，避免只计一份导致导出超限或无法迁回',async t=>{
  const p=await(await profile(t))(),r=await p.evaluate(async()=>{
    const r=window.bookmarksTest
    const original=await r.saveBookmark({url:'example.test/0',cover:new Blob([new Uint8Array(512*1024)],{type:'image/png'})})
    const s=await r.readSnapshot()
    await r.runImport(s.generation,db=>db.bookmarks.bulkAdd(Array.from({length:49},(_,i)=>({
      ...original,id:'alias-'+i,url:'https://example.test/s'+i,canonicalUrl:'https://example.test/s'+i,
      coverId:undefined,selectedCover:{id:original.coverId,owner:original.id}
    }))))
    try{await r.readExportSnapshot(true);return false}catch(e){return e.message}
  });assert.match(r,/超过 24 MiB/)
})
