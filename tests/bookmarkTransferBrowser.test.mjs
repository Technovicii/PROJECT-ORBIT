import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'vite'
import {chromium} from 'playwright-core'
import {resolve,join} from 'node:path'
import {mkdir,readdir} from 'node:fs/promises'
const origin='https://orbit-migration.test',dist=process.env.ORBIT_TRANSFER_DIST??'dist',assets=new Map()
let browser,js
before(async()=>{
  const result=await build({configFile:false,logLevel:'error',build:{write:false,lib:{entry:resolve('tests/bookmarkTransferHarness.mjs'),name:'transferTests',formats:['iife']}}})
  js=(Array.isArray(result)?result[0]:result).output.find(o=>o.type==='chunk').code
  for(const f of await readdir(join(dist,'assets')))assets.set('/assets/'+f,join(dist,'assets',f))
  assets.set('/',join(dist,'index.html'));assets.set('/orbit.svg',join(dist,'orbit.svg'))
  browser=await chromium.launch(process.env.ORBIT_TEST_BROWSER_PATH?{executablePath:process.env.ORBIT_TEST_BROWSER_PATH}:{channel:'msedge'})
})
after(async()=>{await browser?.close()})
async function setup(t,app=false){
  const c=await browser.newContext({offline:true,serviceWorkers:'block',viewport:{width:1440,height:900}}),external=[]
  t.after(async()=>{await c.close();assert.deepEqual(external,[],'Default list, parser, images and import must issue no external requests')})
  await c.route('**/*',r=>{
    const u=new URL(r.request().url())
    if(u.origin===origin){
      if(!app&&u.pathname==='/')return r.fulfill({contentType:'text/html',body:'<!doctype html><main>离线测试</main>'})
      const path=assets.get(u.pathname);if(path)return r.fulfill({path})
    }
    external.push(r.request().method()+' '+u.origin);return r.abort()
  })
  const p=await c.newPage();p.setDefaultTimeout(25000);await p.goto(origin)
  await p.addScriptTag({content:js});return {p,c}
}
const fixture='<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p><DT><H3>学业</H3><DL><p><DT><H3>机械课程</H3><DL><p><DT><A HREF="https://books.example.com/handbook" ICON="https://private.example.com/never">机械设计手册</A><DT><A HREF="HTTPS://BOOKS.EXAMPLE.COM:443/handbook">文件内重复</A><DT><A HREF="javascript:alert(1)">应拒绝的非网页协议</A><IMG SRC="https://private.example.com/image"><script>window.bad=true</script></DL></DL><DT><H3>空目录</H3><DL></DL></DL>'
test('真实入口：离线 Worker 安全解析 Netscape 文件、目录预览、原子写入和重复导入。截图使用合成书签',async t=>{
  const {p}=await setup(t,true)
  await p.locator('.module-card[data-module="bookmarks"]').click()
  await p.getByRole('button',{name:'导入浏览器书签',exact:true}).click()
  const choose=()=>p.getByLabel('选择书签文件').setInputFiles({name:'合成课程书签.html',mimeType:'text/html',buffer:Buffer.from(fixture)})
  await choose();await p.getByRole('button',{name:'确认导入并跳过重复项'}).waitFor()
  assert.match(await p.locator('.bm-transfer-summary').innerText(),/可新增\s*1.*文件内重复 1.*无效 1/s)
  await p.getByText(/目录结构（3）/).click();await p.getByText('学业 / 机械课程',{exact:true}).waitFor()
  const box=await p.locator('dialog[open]').boundingBox()
  assert.ok(box&&Math.abs((box.x+box.width/2)-720)<6)
  if(process.env.ORBIT_BOOKMARK_SCREENSHOTS){await mkdir(process.env.ORBIT_BOOKMARK_SCREENSHOTS,{recursive:true});await p.screenshot({path:join(process.env.ORBIT_BOOKMARK_SCREENSHOTS,'54-bookmarks-import-preview.jpg'),type:'jpeg',quality:85})}
  await p.getByRole('button',{name:'确认导入并跳过重复项'}).click();await p.getByText(/已新增 1 条收藏、3 个文件夹/).waitFor()
  await choose();await p.getByRole('button',{name:'确认导入并跳过重复项'}).waitFor()
  assert.match(await p.locator('.bm-transfer-summary').innerText(),/可新增\s*0.*库内重复 1/s)
  await p.getByRole('button',{name:'确认导入并跳过重复项'}).click();await p.getByText(/已新增 0 条收藏、0 个文件夹/).waitFor()
  assert.equal(await p.evaluate(()=>window.bad),undefined)
  await p.getByRole('button',{name:'关闭面板'}).click()
  await p.getByRole('link',{name:/机械设计手册/}).waitFor()
})
test('JSON/HTML 新环境回读：重建 ID、层级、置顶、标签及裁切图片；默认排除元数据和回收站',async t=>{
  const {p}=await setup(t)
  const exportData=await p.evaluate(async html=>{
    const {repo,transfer,format,pinFixture,insert}=window.bookmarkTransferQA,signal=new AbortController().signal
    await insert(format.htmlSource(html));await pinFixture()
    const trash=await repo.saveBookmark({url:'https://trash.example.com',title:'在回收站'});await repo.applyBulk([{id:trash.id,revision:trash.revision}],{kind:'trash'})
    const withImages=await transfer.makeExport('json',true,signal),noImages=await transfer.makeExport('json',false,signal),browser=await transfer.makeExport('html',false,signal)
    const a=await withImages.blob.text(),b=await noImages.blob.text(),c=await browser.blob.text()
    const ids=(await repo.readSnapshot()).bookmarks.map(x=>x.id)
    return {a,b,c,ids}
  },fixture)
  assert.doesNotMatch(exportData.a,/在回收站|visitedAt|checkedAt|preferences|deletedAt/)
  assert.match(exportData.a,/"icon":\{/);assert.doesNotMatch(exportData.b,/"icon":/);assert.match(exportData.c,/样例 &lt;A&gt; &amp; B/)
  const {p:fresh}=await setup(t)
  const imported=await fresh.evaluate(async ({a,c})=>{
    const {repo,format,insert,rawCounts}=window.bookmarkTransferQA
    const result=await insert(format.jsonSource(a)),s=await repo.readSnapshot(),b=s.bookmarks.find(b=>b.note)
    const img=await repo.readImage(b.iconId)
    const shape=await createImageBitmap(img);const pixels=[shape.width,shape.height];shape.close()
    const repeated=await insert(format.htmlSource(c))
    return {result,repeated,counts:await rawCounts(),ids:s.bookmarks.map(b=>b.id),tags:s.tags.map(t=>t.name).sort(),pinned:b.pinnedOrder,visited:b.visitedAt,check:b.check??null,pixels}
  },exportData)
  assert.equal(imported.result.inserted,2);assert.equal(imported.repeated.inserted,0);assert.equal(imported.repeated.folders,0)
  assert.deepEqual(imported.counts,[2,3,2,1]);assert.ok(imported.ids.every(id=>!exportData.ids.includes(id)));assert.deepEqual(imported.tags,['机械','课程设计']);assert.deepEqual(imported.pixels,[80,80]);assert.equal(imported.pinned,0);assert.equal(imported.visited,null);assert.equal(imported.check,null)
})
test('导入事务：配额中断/主动取消/预览后并发变化不产生半成品，预览区分回收站重复',async t=>{
  const {p}=await setup(t)
  const result=await p.evaluate(async()=>{
    const {repo,format,transfer,quotaCommit,cancelMidCommit,rawCounts}=window.bookmarkTransferQA
    const old=await repo.saveBookmark({url:'https://existing.example.com',title:'旧资料'}),trash=await repo.saveBookmark({url:'https://trash.example.com'})
    await repo.applyBulk([{id:trash.id,revision:trash.revision}],{kind:'trash'})
    const source=format.jsonSource(JSON.stringify({format:'orbit.bookmarks',version:1,folders:[{key:'a',parent:null,name:'未提交目录'}],bookmarks:['new1','new2','existing','trash'].map(x=>({folder:'a',url:'https://'+x+'.example.com',tags:['新标签']}))}))
    const before=await rawCounts(),s=await repo.readSnapshot(),plan=transfer.previewImport(source,s,null)
    const quota=await quotaCommit(source),afterQuota=await rawCounts(),midCancelled=await cancelMidCommit(source),afterMid=await rawCounts()
    const stopped=new AbortController();stopped.abort()
    let cancel='',conflict='';try{await transfer.commitImport(plan,s,stopped.signal)}catch(e){cancel=e.name}
    await repo.saveBookmark({url:old.url,title:'保留用户的改动'},old.id,old.revision)
    try{await transfer.commitImport(plan,s,new AbortController().signal)}catch(e){conflict=e.message}
    return {before,afterQuota,midCancelled,afterMid,after:await rawCounts(),quota,cancel,conflict,counts:plan.counts,title:(await repo.readSnapshot()).bookmarks.find(x=>x.id===old.id).title}
  })
  assert.match(result.quota,/空间不足|quota/i);assert.equal(result.cancel,'AbortError');assert.match(result.conflict,/变化/);assert.equal(result.midCancelled,true);assert.deepEqual(result.afterMid,result.before);assert.deepEqual(result.before,result.afterQuota);assert.deepEqual(result.after,result.before);assert.equal(result.title,'保留用户的改动');assert.deepEqual(result.counts,{new:2,duplicateFile:0,duplicateLibrary:1,trash:1,invalid:0})
})
test('5000 条离线迁移：确认前无写入、提交和重复预览计数正确；无图、无外部请求',async t=>{
  const {p}=await setup(t)
  const r=await p.evaluate(async()=>{
    const {repo,format,transfer,rawCounts}=window.bookmarkTransferQA
    const text=JSON.stringify({format:'orbit.bookmarks',version:1,folders:[{key:'a',name:'合成导航',parent:null}],bookmarks:Array.from({length:5000},(_,i)=>({folder:'a',title:'合成资源 '+i,url:'https://test.example.com/'+i,tags:['合成']}))})
    const start=performance.now(),source=format.jsonSource(text),snap=await repo.readSnapshot(),plan=transfer.previewImport(source,snap,null),previewMs=performance.now()-start
    const before=await rawCounts(),time=performance.now(),done=await transfer.commitImport(plan,snap,new AbortController().signal),commitMs=performance.now()-time
    const duplicate=transfer.previewImport(source,await repo.readSnapshot(),null).counts.duplicateLibrary
    return {previewMs:Math.round(previewMs),commitMs:Math.round(commitMs),before,done,duplicate,after:await rawCounts()}
  })
  assert.equal(r.done.inserted,5000);assert.equal(r.duplicate,5000);assert.deepEqual(r.before,[0,0,0,0]);assert.deepEqual(r.after,[5000,1,1,0])
  t.diagnostic('合成5000条：解析＋打开数据库＋预览 '+r.previewMs+' ms；原子提交 '+r.commitMs+' ms；图片 Blob 0。')
})
test('站点图标只在授权后为保存项排队：同源复用、跨域限制回退、私有参数不请求、关闭中止；无真实网络',async t=>{
  const {p}=await setup(t)
  const r=await p.evaluate(async()=>{
    const {repo,iconQueue}=window.bookmarkTransferQA,cv=document.createElement('canvas');cv.width=96;cv.height=96
    const ctx=cv.getContext('2d');ctx.fillStyle='#4477aa';ctx.fillRect(0,0,96,96)
    const png=await new Promise(res=>cv.toBlob(res)),calls=[],real=globalThis.fetch
    const urls=['https://books.example.com/one','https://books.example.com/two','https://skip.example.com/q?session=example','https://no-read.example.com/','https://slow.example.com/']
    const saved=[];for(const url of urls)saved.push(await repo.saveBookmark({url}))
    const states=[]
    for(const b of saved)states.push(!!b.iconId)
    await repo.setPreferences({autoIcons:true})
    const q=iconQueue();let aborted=false,timer
    globalThis.fetch=async(u,opts)=>{
      const url=String(u);calls.push({url,credentials:opts.credentials,mode:opts.mode,redirect:opts.redirect,referrerPolicy:opts.referrerPolicy})
      if(url.includes('slow.'))return new Promise((_,no)=>opts.signal.addEventListener('abort',()=>{aborted=true;no(new DOMException('取消','AbortError'))},{once:true}))
      if(url.includes('no-read.'))throw Error('CORS synthetic')
      return new Response(png,{headers:{'Content-Type':'image/png'}})
    }
    let result
    try{
      for(const b of saved)q.enqueue(b.id,b.canonicalUrl,b.revision)
      for(let i=0;i<200;i++){const s=await repo.readSnapshot();if(s.bookmarks.filter(x=>x.iconId).length===2&&calls.some(c=>c.url.includes('slow.')))break;await new Promise(r=>{timer=setTimeout(r,15)})}
      q.stop();await new Promise(r=>setTimeout(r,0))
      const s=await repo.readSnapshot();result=saved.map(b=>s.bookmarks.find(x=>x.id===b.id)?.iconSource??null)
    }finally{q.stop();clearTimeout(timer);globalThis.fetch=real}
    return {states,calls,result,aborted}
  })
  assert.ok(r.states.every(x=>!x));assert.deepEqual(r.result,['auto','auto',null,null,null]);assert.equal(r.aborted,true)
  assert.equal(r.calls.filter(x=>x.url==='https://books.example.com/favicon.ico').length,1)
  const exportInfo=await p.evaluate(async()=>{const {repo,transfer}=window.bookmarkTransferQA;const {images}=await repo.readExportSnapshot(true);const result=await transfer.makeExport('json',true,new AbortController().signal);return {images:images.length,containsAutoIcon:JSON.parse(await result.blob.text()).bookmarks.some(b=>b.icon)}})
  assert.deepEqual(exportInfo,{images:0,containsAutoIcon:false})
  assert.ok(r.calls.every(x=>x.mode==='cors'&&x.credentials==='omit'&&x.redirect==='manual'&&x.referrerPolicy==='no-referrer'))
  assert.ok(!r.calls.some(x=>x.url.includes('skip.')))
})
test('生产 UI：默认不取图；明确同意站点取图后仅新保存触发，卡片显示本地缓存，检查前确认、404 不误删',async t=>{
  const {p}=await setup(t,true)
  await p.locator('.module-card[data-module="bookmarks"]').click()
  await p.getByRole('button',{name:'收藏中心更多'}).waitFor()
  await p.evaluate(async()=>{
    const c=document.createElement('canvas');c.width=48;c.height=48;const ctx=c.getContext('2d');ctx.fillStyle='#18985b';ctx.fillRect(0,0,48,48)
    const img=await new Promise(r=>c.toBlob(r)),fetchLocal=window.fetch.bind(window);window.mockBookmarkRequests=[]
    Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>true})
    window.fetch=async(input,options)=>{
      const url=new URL(typeof input==='string'?input:input instanceof Request?input.url:input.href,location.href)
      if(url.origin===location.origin)return fetchLocal(input,options)
      window.mockBookmarkRequests.push({url:url.href,method:options.method})
      if(url.pathname==='/favicon.ico')return new Response(img,{status:200})
      return new Response(null,{status:404})
    }
  })
  const add=async(path,title)=>{
    await p.getByRole('button',{name:'添加收藏',exact:true}).click()
    const d=p.getByRole('dialog',{name:'添加收藏',exact:true})
    await d.getByLabel('网址',{exact:true}).fill('https://fixture.example.com/'+path)
    await d.getByLabel('标题',{exact:true}).fill(title)
    await d.getByRole('button',{name:'保存收藏'}).click()
    await d.waitFor({state:'hidden'})
  }
  await add('first','默认不联网')
  assert.deepEqual(await p.evaluate(()=>window.mockBookmarkRequests),[])
  await p.getByRole('button',{name:'收藏中心更多'}).click();await p.getByRole('button',{name:'收藏偏好',exact:true}).click()
  const consent=new Promise((yes,no)=>p.once('dialog',async d=>{try{assert.match(d.message(),/联系目标站点/);await d.accept();yes()}catch(e){no(e)}}))
  // The controlled checkbox reflects the committed IndexedDB preference via liveQuery.
  // Verify both the stored and rendered state, rather than check()'s immediate assertion.
  const prefBox=p.getByLabel('自动获取站点图标')
  assert.equal(await prefBox.isChecked(),false)
  await prefBox.click();await consent
  await p.waitForFunction(async()=>(await window.bookmarkTransferQA.repo.readSnapshot()).preferences.autoIcons)
  await p.waitForFunction(()=>[...document.querySelectorAll('dialog[open] label')].some(label=>label.textContent.includes('自动获取站点图标')&&label.querySelector('input[type=checkbox]')?.checked===true))
  assert.equal(await prefBox.isChecked(),true)
  await p.getByRole('button',{name:'关闭收藏偏好'}).click();assert.deepEqual(await p.evaluate(()=>window.mockBookmarkRequests),[])
  await add('second','明确获取图标')
  const card=p.locator('[data-bookmark-id]').filter({has:p.getByRole('link',{name:/明确获取图标/})})
  const image=card.locator('img');await image.waitFor()
  assert.match(await image.getAttribute('src'),/^blob:/)
  assert.deepEqual(await p.evaluate(()=>window.mockBookmarkRequests),[{url:'https://fixture.example.com/favicon.ico',method:'GET'}])
  await card.getByRole('button',{name:/更多操作/}).click();await p.getByRole('button',{name:'检查链接',exact:true}).click()
  assert.equal((await p.evaluate(()=>window.mockBookmarkRequests)).length,1)
  await p.getByRole('button',{name:'开始检查 1 项'}).click();await p.getByText(/检查完成，没有自动删除/).waitFor()
  assert.match(await p.getByRole('dialog').innerText(),/可能失效.*HEAD HTTP 404/s)
  assert.deepEqual(await p.evaluate(async()=>{const s=await window.bookmarkTransferQA.repo.readSnapshot(),b=s.bookmarks.find(b=>b.title==='明确获取图标');return [s.bookmarks.length,b.deletedAt,b.check.status]}),[2,null,'missing'])
})
test('导出防线：已损坏的本地书签不能写成浏览器可执行链接',async t=>{
  const {p}=await setup(t)
  const r=await p.evaluate(async()=>{
    const {repo,transfer}=window.bookmarkTransferQA,b=await repo.saveBookmark({url:'https://safe.example.com/',title:'合成数据'})
    const snap=await repo.readSnapshot()
    await repo.runImport(snap.generation,async db=>{await db.bookmarks.update(b.id,{canonicalUrl:'javascript:void(0)'})})
    const errors=[]
    for(const type of ['html','json'])try{await transfer.makeExport(type,false,new AbortController().signal);errors.push('unexpected success')}catch(e){errors.push(e.message)}
    return errors
  })
  assert.ok(r.every(x=>x!=='unexpected success'&&/网址|HTTP/.test(x)))
})
test('用户可保存的 Unicode 码点边界在官方 JSON/HTML 回读一致：长 emoji 标题、目录、标签及备注',async t=>{
  const {p}=await setup(t)
  const packets=await p.evaluate(async()=>{
    const {repo,transfer}=window.bookmarkTransferQA
    const f=await repo.saveFolder({name:'📁'.repeat(80),parentId:null})
    await repo.saveBookmark({url:'https://emoji.example.com/',title:'🧭'.repeat(300),folderId:f.id,tags:['🚀'.repeat(80)],note:'🧩'.repeat(6000)})
    const result={};for(const kind of ['html','json'])result[kind]=await (await transfer.makeExport(kind,false,new AbortController().signal)).blob.text()
    return result
  })
  for(const kind of ['html','json']){
    const {p:fresh}=await setup(t)
    const report=await fresh.evaluate(async ({kind,packet})=>{
      const {format,insert,repo}=window.bookmarkTransferQA
      const plan=kind==='html'?format.htmlSource(packet):format.jsonSource(packet)
      const r=await insert(plan),s=await repo.readSnapshot(),b=s.bookmarks[0]
      return {count:r.inserted,skipped:r.skipped,title:b?.title,folder:s.folders.find(f=>f.id===b.folderId)?.name,note:b?.note,tags:s.tags.map(t=>t.name)}
    },{kind,packet:packets[kind]})
    assert.equal(report.count,1);assert.equal(report.skipped,0);assert.equal(report.title,'🧭'.repeat(300));assert.equal(report.folder,'📁'.repeat(80));assert.equal(report.note,kind==='json'?'🧩'.repeat(6000):'');assert.deepEqual(report.tags,kind==='json'?['🚀'.repeat(80)]:[])
  }
})
