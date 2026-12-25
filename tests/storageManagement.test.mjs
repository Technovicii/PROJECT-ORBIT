import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { profile, enter } from './browserProfile.mjs'

const btn = (scope, name) => scope.getByRole('button', { name, exact: true })
const state = p => p.evaluate(() => backupQA.rawRecords())
const put = (p, name, content) => p.evaluate(([n, s]) =>
  backupQA.service.importFileResult(new File([s], n, {type:'text/plain'})), [name, content])
const soft = (p, e) => p.evaluate(id => backupQA.service.moveToTrash(id), e.id)
const restore = (p, tokens) => p.evaluate(ts => backupQA.service.restoreFromTrash(ts), tokens)
const purge = (p, tokens, scope='selected') => p.evaluate(([ts, scope]) => backupQA.service.purgeTrash(ts,scope), [tokens,scope])
const list = p => p.getByRole('list', {name:'已保存文件'})
const logical = ({id,name,displayName,type,size,sectionId,tags,importedAt}) => ({id,name,displayName,type,size,sectionId,tags,importedAt})
const synthetic = (name, data) => ({name,mimeType:'text/plain',buffer:Buffer.from(data)})
async function upload(page, files) {
  await page.getByLabel('选择文件',{exact:true}).setInputFiles(files)
  await page.getByRole('button',{name:/确认导入/}).click()
}
// Optional: capture exactly the final tested UI, not a mockup. No private fixtures/IDs.
async function shot(page, name) {
  const dir=process.env.ORBIT_STORAGE_SCREENSHOTS
  if (dir) {
    await mkdir(dir, {recursive:true}); await page.evaluate(() => document.fonts.ready)
    await page.screenshot({path:join(dir, name+'.png'),animations:'disabled'})
    if (['01-storage','02-duplicates','03-trash','04-confirm'].includes(name)) {
      await page.screenshot({path:join(dir, name+'.jpg'),quality:80,animations:'disabled'})
    }
  }
}
test('跨标签页相同内容只提交一次；同名不同内容正常；回收站匹配不静默恢复，损坏不误报', async t => {
  const {page,tab} = await profile(t), other=await tab()
  const content='并发学院测试样本。'.repeat(520)
  const a=await Promise.all([put(page,'校内文件.txt',content),put(other,'改名.txt',content)])
  assert.deepEqual(a.map(r=>r.kind).sort(), ['added','existing'])
  assert.equal(a[0].entry.id,a[1].entry.id)
  const e=a[0].entry, extra=await put(page,e.name,'其他内容')
  assert.equal(extra.kind,'added'); assert.notEqual(e.id,extra.entry.id)
  const live=await state(page)
  assert.equal(live.entries.length,2);assert.equal(live.originals.length,2)
  const token=await soft(other,e)
  const hit=await put(page,'备份名字.txt',content)
  assert.equal(hit.kind,'trashed');assert.equal(hit.entry.id,e.id)
  assert.equal((await state(page)).entries.find(x=>x.id===e.id).deletedAt,token.deletedAt)
  await restore(page,[token])
  await page.evaluate(async id=>{
    const r=await backupQA.row('originals',id)
    await backupQA.mutateStore('originals','put',{...r,data:new Blob([new Uint8Array(r.data.size)])})
  },e.id)
  const bad=await state(page)
  await assert.rejects(put(other,'完好副本.txt',content))
  assert.deepEqual(await state(page),bad)
})
test('回收站令牌、集合及事务：另一页恢复/重新删除、清空前新增、第二个删除失败均不误删', async t => {
  const {page,tab}=await profile(t), other=await tab()
  const a=(await put(page,'活动证明.txt','A')).entry,b=(await put(page,'竞赛记录.txt','B')).entry
  const ta=await soft(page,a),tb=await soft(page,b)
  await restore(other,[ta]);const newer=await soft(other,a)
  assert.notDeepEqual(newer,ta)
  const keep=await state(page)
  await assert.rejects(purge(page,[ta,tb]));assert.deepEqual(await state(page),keep)
  const c=(await put(other,'学校通知.txt','C')).entry,tc=await soft(other,c)
  const all=await state(page)
  await assert.rejects(purge(page,[newer,tb],'all'));assert.deepEqual(await state(page),all)
  const result=await page.evaluate(async ts=>{
    // Abort a real IDB write request during the second half of an otherwise valid atomic purge.
    const proto=IDBObjectStore.prototype, prev=proto.delete;let fired=false,refused=false
    proto.delete=function(...a){if(this.name==='originals'){fired=true;this.transaction.abort()}
      return prev.apply(this,a)}
    try {await backupQA.service.purgeTrash(ts,'selected')} catch {refused=true} finally {proto.delete=prev}
    return {fired,refused}
  },[newer,tb])
  assert.deepEqual(result,{fired:true,refused:true});assert.deepEqual(await state(page),all)
  assert.equal(await purge(page,[newer,tb,tc],'all'),3)
  assert.deepEqual(await state(page),{sections:[],entries:[],originals:[]})
})
test('软删除冻结详情；批量恢复保持原件身份和分类标签，原分类消失回未分类', async t=>{
  const {page}=await profile(t),a=(await put(page,'样本A.txt','第一份原件')).entry,b=(await put(page,'样本B.txt','第二份原件')).entry
  const sec=await page.evaluate(()=>backupQA.service.createSection('模拟归档'))
  await page.evaluate(async ([a,b,s])=>{
    await backupQA.service.updateMetadata(a.id,{displayName:'已重命名',tags:['证书'],sectionId:s.id})
    await backupQA.service.updateMetadata(b.id,{displayName:'公开说明',tags:['课程'],sectionId:'transcripts'})
  },[a,b,sec])
  const before=await state(page),ta=await soft(page,a),tb=await soft(page,b)
  await assert.rejects(page.evaluate(id=>backupQA.service.updateMetadata(id,{displayName:'过期',tags:[],sectionId:null}),a.id))
  await page.evaluate(id=>backupQA.mutateStore('sections','delete',id),sec.id)
  await enter(page)
  const out=await restore(page,[ta,tb]);assert.deepEqual([out.restored,out.unclassified],[2,1])
  const after=await state(page)
  assert.deepEqual(after.originals,before.originals)
  assert.deepEqual(after.entries.map(logical),before.entries.map(e=>logical(e.id===a.id?{...e,sectionId:null}:e)))
  await assert.rejects(restore(page,[ta]))
})
test('V1/V2 只备份在库项；只含回收站时拒绝恢复；历史重复按原身份分别恢复；校验覆盖垃圾记录的原件配对', async t=>{
  const {page}=await profile(t)
  await put(page,'学校通知.txt','同一份原件')
  const archive=await page.evaluate(async ()=>{
    const q=backupQA, s=q.service, [e]=(await q.rawRecords()).entries
    const r=await q.row('originals',e.id), other='a'.repeat(32)
    await q.mutateStore('entries','add',{...e,id:other,displayName:'历史异名',tags:['已有标签']})
    await q.mutateStore('originals','add',{...r,id:other})
    const gone=await s.importFile(new File(['exclude'],'取消归档.txt',{type:'text/plain'}))
    await s.moveToTrash(gone.id)
    const a=await q.encodeBackup(await s.backupSnapshot()), chunks=[]
    await q.writeStreamBackup(await s.streamingBackupSnapshot(),new WritableStream({write(chunk){chunks.push(chunk)}}))
    const bytes=async b=>[...new Uint8Array(await b.arrayBuffer())]
    return {expected:[e.id,other].sort(), excluded:gone.id, v1:await bytes(a), v2:await bytes(new Blob(chunks))}
  })
  for(const version of [1,2]){
    const {page:dst}=await profile(t)
    const observed=await dst.evaluate(async ([version,wire])=>{
      const q=backupQA, s=q.service, blob=new Blob([Uint8Array.from(wire)])
      if(version===1)await s.restoreBackup(await q.decodeBackup(blob))
      else{const stage=await s.beginStagedRestore();try{
        const info=await q.readStreamBackup(blob,f=>stage.add(f));await stage.commit(info)
      }finally{await stage.dispose()}}
      const db=await q.rawRecords()
      return {ids:db.entries.map(e=>e.id).sort(),texts:await Promise.all(db.entries.map(async e=>(await s.readOriginal(e)).text())),
        names:db.entries.map(e=>e.displayName).sort(),n:db.originals.length}
    },[version,archive['v'+version]])
    assert.deepEqual(observed,{ids:archive.expected,texts:['同一份原件','同一份原件'],names:['学校通知.txt','历史异名'].sort(),n:2})
  }
  for(const id of archive.expected)await soft(page,{id})
  assert.deepEqual(await page.evaluate(async ()=>{
    const s=backupQA.service;return [(await s.backupSnapshot()).files.length,(await s.streamingBackupSnapshot()).files.length]
  }),[0,0])
  await assert.rejects(page.evaluate(wire=>backupQA.decodeBackup(new Blob([Uint8Array.from(wire)])).then(s=>backupQA.service.restoreBackup(s)),archive.v1))
  await assert.rejects(page.evaluate(()=>backupQA.service.beginStagedRestore()))
  await page.evaluate(async id=>{
    const r=await backupQA.row('originals',id)
    await backupQA.mutateStore('originals','delete',id)
    await backupQA.mutateStore('originals','add',{...r,id:'e'.repeat(32)})
  },archive.excluded)
  for(const method of ['backupSnapshot','streamingBackupSnapshot'])await assert.rejects(page.evaluate(m=>backupQA.service[m](),method))
})
test('实际工作台：按名称检索→预览，另一页软删除关闭过期预览；全库概览不读原件；重复、回收站与安全确认', async t=>{
  const {page,tab}=await profile(t,1280), other=await tab()
  // Purely synthetic local materials. Built-in sample assets are never somebody's academic record.
  const {samples}=await import('./samples.mjs')
  const text='网络课程：文件分类与检索示例。\n'.repeat(6000)
  const files=[synthetic('课程笔记.txt',text),synthetic('社团活动说明.txt','活动证明：此为演示用虚构资料。'),
    synthetic('学业记录示例.txt','成绩单：虚构样本，不包含身份或个人信息。'),
    {name:'校内政策示例.pdf',mimeType:'application/pdf',buffer:samples[0][1]},
    {name:'奖项示意图.png',mimeType:'image/png',buffer:samples[1][1]}]
  const start=performance.now()
  await upload(page,files)
  await page.getByText('已保存 5 份资料',{exact:true}).waitFor()
  t.diagnostic('real UI import: '+files.length+' files / '+files.reduce((n,f)=>n+f.buffer.length,0)+' bytes: '+Math.round(performance.now()-start)+' ms')
  await page.evaluate(async ()=>{
    const {entries}=await backupQA.rawRecords()
    for(const [name,section] of [['课程笔记.txt','learning'],['社团活动说明.txt','activities'],['学业记录示例.txt','transcripts'],['奖项示意图.png','awards']]){
      const e=entries.find(x=>x.name===name)
      await backupQA.service.updateMetadata(e.id,{displayName:e.name,sectionId:section,tags:['示例']})
    }
  })
  const search=page.getByRole('searchbox',{name:'搜索资料'})
  await search.fill('课程笔记')
  const record=(await state(page)).entries.find(x=>x.name==='社团活动说明.txt')
  await page.evaluate(()=>{
    window.originalLoads=0
    for(const key of ['get','getAll','openCursor']){
      const f=IDBObjectStore.prototype[key];IDBObjectStore.prototype[key]=function(...args){
        if(this.name==='originals')window.originalLoads++
        return f.apply(this,args)
      }
    }
  })
  const manager=btn(page,'存储管理'), time=performance.now()
  await manager.focus();await page.keyboard.press('Enter')
  await page.getByRole('heading',{name:'存储管理',exact:true}).waitFor()
  await page.getByText('5 份在库文件').waitFor()
  await page.getByRole('list',{name:'大文件列表'}).waitFor()
  t.diagnostic('management after search through visible metadata: '+Math.round(performance.now()-time)+' ms')
  assert.equal(await page.evaluate(()=>originalLoads),0)
  await page.emulateMedia({colorScheme:'light',reducedMotion:'reduce'})
  await page.getByRole('heading',{name:'存储管理',exact:true}).scrollIntoViewIfNeeded()
  await shot(page,'01-storage')
  if(process.env.ORBIT_STORAGE_SCREENSHOTS){
    await page.getByRole('heading',{name:'大文件',exact:true}).evaluate(el=>el.scrollIntoView({block:'start'}))
    await shot(page,'06-large-files')
  }
  await btn(page,'返回资料列表').click()
  assert.equal(await search.inputValue(),'课程笔记');await search.fill('')
  await btn(page,'预览：社团活动说明.txt').click()
  const preview=page.getByRole('dialog',{name:'文件预览'})
  await preview.waitFor()
  await soft(other,record);await preview.waitFor({state:'detached'})
  const more=[synthetic('课程笔记-副本.txt',text),synthetic('活动二次导入.txt','活动证明：此为演示用虚构资料。')]
  await upload(page,more)
  await page.getByText(/已存在\s*1/).first().waitFor()
  const action=btn(page,'查看已有文件')
  if(!await action.isVisible())await page.getByText(/逐项结果/).first().click()
  await action.waitFor();await btn(page,'恢复并查看').waitFor()
  await shot(page,'02-duplicates')
  await action.click()
  const dialog=page.getByRole('dialog',{name:'文件详情'});await dialog.waitFor()
  assert.match(await dialog.innerText(),/课程笔记/);await page.keyboard.press('Escape')
  await btn(page,'恢复并查看').click();await dialog.waitFor()
  assert.match(await dialog.innerText(),/社团活动说明/)
  await btn(dialog,'移入回收站').click();await btn(page,'撤销').waitFor()
  const second=(await state(page)).entries.find(x=>x.name==='学业记录示例.txt')
  await soft(other,second)
  await page.evaluate(()=>{window.showSaveFilePicker=undefined})
  await btn(page,'备份与恢复').click()
  const backup=page.getByRole('dialog',{name:'备份与恢复'})
  await backup.getByText(/本次备份包含 3 份资料，不含回收站 2 份/).waitFor()
  const downloaded=page.waitForEvent('download')
  await btn(backup,'导出备份').click()
  const copy=await downloaded; assert.match(copy.suggestedFilename(),/\.zip$/iu)
  const scope=await backup.locator('dt').filter({hasText:'未纳入的回收站资料'}).evaluate(el=>el.nextElementSibling.textContent)
  assert.match(scope,/^2 份/)
  await btn(backup,'查看回收站').click()
  const trash=page.getByRole('list',{name:'回收站资料'})
  await trash.getByText(second.displayName).waitFor()
  await page.getByRole('heading',{name:'回收站',exact:true}).scrollIntoViewIfNeeded()
  await shot(page,'03-trash')
  const trashSearch=page.getByRole('searchbox',{name:'搜索回收站'})
  await trashSearch.fill('学业记录');assert.equal(await trash.getByRole('listitem').count(),1)
  await page.getByRole('checkbox',{name:'选择当前结果'}).check()
  await btn(page,'删除所选').click()
  const conf=page.getByRole('dialog',{name:'确认永久删除'})
  await conf.waitFor()
  assert.equal(await btn(conf,'取消').evaluate(x=>x===document.activeElement),true)
  assert.match(await conf.innerText(),/永久删除 1 份.*学业记录示例/s)
  await shot(page,'04-confirm')
  const before=await state(page)
  await page.keyboard.press('Escape')
  assert.deepEqual(await state(page),before)
  await btn(page,'删除所选').click()
  const current=before.entries.find(x=>x.id===second.id)
  await restore(other,[current])
  await btn(conf,'永久删除 1 份').click()
  await page.getByRole('alert').filter({hasText:/变化|更改|刷新|恢复|改变|匹配/}).first().waitFor()
  assert.equal((await state(page)).entries.find(x=>x.id===second.id).deletedAt,undefined)
  await trashSearch.fill('');await page.setViewportSize({width:320,height:700})
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'})
  await trash.waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true)
  await page.getByRole('heading',{name:'回收站',exact:true}).scrollIntoViewIfNeeded();await shot(page,'05-narrow')
  if(process.env.ORBIT_STORAGE_SCREENSHOTS){
    await trash.getByRole('listitem').first().evaluate(el=>el.scrollIntoView({block:'center'}))
    await shot(page,'07-narrow-actions')
  }
  await btn(page,'清空回收站').click()
  await conf.waitFor();await btn(conf,'永久删除 1 份').click()
  await page.getByText(/回收站为空/).waitFor()
  assert.equal((await state(page)).entries.some(x=>x.id===record.id),false)
})
test('配额异步采样：缺失重试、超阈值和过期应答；文件统计独立',async t=>{
  const {page}=await profile(t)
  await put(page,'aaa.txt','估算示例')
  await page.evaluate(()=>{navigator.storage.estimate=async()=>({usage:12,quota:0})})
  await btn(page,'存储管理').click()
  await page.getByText(/站点配额暂不可用/).waitFor()
  await page.getByText('1 份在库文件').waitFor()
  await page.evaluate(()=>{
    let calls=0
    navigator.storage.estimate=()=>++calls===1?new Promise(resolve=>{window.releaseEstimate=()=>resolve({usage:20*2**20,quota:100*2**20})})
      :Promise.resolve({usage:95*2**20,quota:100*2**20})
  })
  await btn(page,'刷新估算').click();await page.waitForFunction(()=>!!window.releaseEstimate)
  await btn(page,'刷新估算').click()
  await page.getByText(/配额严重紧张/).waitFor()
  await page.evaluate(async()=>{releaseEstimate();await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))})
  assert.equal(await page.getByRole('progressbar',{name:'站点配额占用'}).getAttribute('value'),'95')
  await page.getByText('5.0 MiB',{exact:true}).waitFor()
})
test('真实 native v20 混合历史库升 v30：旧 raw、现代 raw/gzip、合法同内容双记录、空板块与可取消指纹扫描', async t=>{
  const {page}=await profile(t,1100,false), url='http://127.0.0.1:43217/seed-v20-management'
  await page.route(url,r=>r.fulfill({contentType:'text/html',body:'<!doctype html><title>Synthetic legacy library</title>'}))
  await page.goto(url)
  const expected=await page.evaluate(async ()=>{
    const members=[], rows=[], out=[]
    for(let i=0;i<9;i++){
      const id=(i+1).toString(16).padStart(32,'0'), name='旧版示例'+i+'.txt'
      const text=i<2?'同一个原件':i===2?'可压缩笔记。'.repeat(1000):('旧档案'+i+' ').repeat(1000)
      const data=new Blob([text],{type:'text/plain'}), sectionId=i<3?'a'.repeat(32):null
      const entry={id,name,displayName:name,type:data.type,size:data.size,sectionId,importedAt:1670000000000+i,tags:['旧档案']}
      let original={id,format:'raw-v1',data}
      if(i===2||i===3){
        const codec=i===2?'gzip':'raw', sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await data.arrayBuffer())),x=>x.toString(16).padStart(2,'0')).join('')
        const packed=i===2?await new Response(data.stream().pipeThrough(new CompressionStream('gzip'))).blob():data
        entry.storage={codec,storedSize:packed.size,sha256}
        original={id,format:'payload-v2',logicalSize:data.size,storedSize:packed.size,codec,sha256,data:packed}
      }
      members.push(entry);rows.push(original);out.push([id,text])
    }
    const request=indexedDB.open('orbit.library',20)
    request.onupgradeneeded=()=>{
      const db=request.result
      db.createObjectStore('entries',{keyPath:'id'}).createIndex('importedAt','importedAt')
      db.createObjectStore('originals',{keyPath:'id'})
      db.createObjectStore('sections',{keyPath:'id'}).createIndex('nameKey','nameKey',{unique:true})
    }
    const db=await new Promise((y,n)=>{request.onsuccess=()=>y(request.result);request.onerror=()=>n(request.error)})
    const tx=db.transaction(['entries','originals','sections'],'readwrite')
    const finished=new Promise((y,n)=>{tx.oncomplete=y;tx.onabort=()=>n(tx.error)})
    for(const e of members)tx.objectStore('entries').add(e)
    for(const r of rows)tx.objectStore('originals').add(r)
    for(const [id,name] of [['a'.repeat(32),'旧板块'],['b'.repeat(32),'历史空板块']])tx.objectStore('sections').add({id,name,nameKey:name})
    await finished;db.close();return out
  })
  await page.addInitScript(()=>{
    window.payloadCalls=0
    for(const key of ['get','getAll','openCursor','put','add','delete']){
      const native=IDBObjectStore.prototype[key]
      IDBObjectStore.prototype[key]=function(...a){if(this.name==='originals')window.payloadCalls++;return native.apply(this,a)}
    }
  })
  await enter(page)
  await btn(page,'存储管理').click()
  await page.getByText('9 份在库文件').waitFor()
  assert.equal(await page.evaluate(()=>payloadCalls),0,'upgrade + management may not read payloads')
  const before=await state(page)
  const elapsed=await page.evaluate(async ()=>{
    const q=backupQA,s=q.service,beg=performance.now(),cc=new AbortController()
    let stopped=false
    try {
      await s.scanLegacy({signal:cc.signal,onProgress:(phase,n)=>{
        if(phase.includes('补全') && n===2)cc.abort()
      }})
    }catch(e){stopped=e.name==='AbortError'}
    const now=await q.rawRecords(), marked=now.entries.filter(e=>e.fingerprint).length
    const resumed=await s.scanLegacy()
    return {stopped,marked,...resumed,ms:performance.now()-beg}
  })
  assert.deepEqual([elapsed.stopped,elapsed.marked,elapsed.scanned,elapsed.remaining],[true,2,5,0])
  t.diagnostic('7 legacy fingerprints, cancel at 2 + resume: '+Math.round(elapsed.ms)+' ms including an independent fixture read')
  const after=await state(page)
  assert.deepEqual(before.originals,after.originals)
  assert.deepEqual(before.sections,after.sections)
  assert.deepEqual(after.entries.map(logical),before.entries.map(logical))
  assert.equal(after.entries.filter(e=>!e.storage && e.fingerprint).length,7)
  const content=await page.evaluate(async ()=>{
    const q=backupQA, {entries}=await q.rawRecords()
    const result=[];for(const e of entries)result.push([e.id,await (await q.service.readOriginal(e)).text()])
    return result
  })
  assert.deepEqual(content,expected)
  await page.getByRole('button',{name:/查看重复项/}).click()
  await page.getByText(/第 1 组.*2 份/).waitFor()
})
test('异常删除时间不致页面崩溃、全量清空被禁用，仍可安全恢复健康行',async t=>{
  const {page}=await profile(t)
  const a=(await put(page,'待核查记录.txt','A')).entry,b=(await put(page,'可还原记录.txt','B')).entry
  await soft(page,a);await soft(page,b)
  await page.evaluate(async id=>{
    const row=await backupQA.row('entries',id)
    await backupQA.mutateStore('entries','put',{...row,deletedAt:Number.MAX_SAFE_INTEGER})
  },a.id)
  await enter(page);await btn(page,'回收站').click()
  const list=page.getByRole('list',{name:'回收站资料'}),bad=list.getByRole('listitem').filter({hasText:a.name}),good=list.getByRole('listitem').filter({hasText:b.name})
  await bad.getByText(/日期待核实/).waitFor()
  assert.equal(await btn(bad,'恢复').isDisabled(),true)
  assert.equal(await btn(page,'清空回收站').isDisabled(),true)
  await btn(good,'恢复').click();await good.waitFor({state:'detached'})
  assert.equal((await state(page)).entries.find(e=>e.id===b.id).deletedAt,undefined)
})
