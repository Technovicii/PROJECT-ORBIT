import assert from 'node:assert/strict'
import {test} from 'node:test'
import {readFile} from 'node:fs/promises'
import {ZipReader,Uint8ArrayReader,Uint8ArrayWriter} from '@zip.js/zip.js'
import {zipFixture} from './previewFixtures.mjs'
import {profile} from './browserProfile.mjs'
import {attachService,dbSnapshot,belongs} from './canvasBoardManagementHelpers.mjs'
import {board,openBoard,popup,downloaded,downloadFallback,outputFile} from './canvasExportQaHelpers.mjs'
import {back,button,card,surface,start,open,shot,pose} from './canvasBrowserHelpers.mjs'
import {inkTool,hideSettings,draw,touchSession} from './canvasInkUiHelpers.mjs'
import {mindMenu} from './canvasGraphHelpers.mjs'
import {untilRows} from './canvasV4UiHelpers.mjs'
import {point,dragScreen,quotaFault,clickWorld} from './canvasElementHelpers.mjs'

const pickerLabel='选择 ORBIT 可编辑画布文件'
async function readZip(bytes){
  const r=new ZipReader(new Uint8ArrayReader(bytes),{useWebWorkers:false}),out=[]
  try{for(const e of await r.getEntries())out.push([e.filename,Buffer.from(await e.getData(new Uint8ArrayWriter(),{checkSignature:true}))])}
  finally{await r.close()}return out
}
function canonical(s){
  // Derive correspondence from fixture roles (all z values and edge labels unique),
  // not archive-local or runtime IDs. Unmapped or dangling relationships fail equality.
  const table=Object.fromEntries(['boards','nodes','edges','groups','assets'].flatMap(k=>s[k].map(n=>[n.id,
    k==='boards'?'board':k==='nodes'?'node:'+n.z:k==='edges'?'edge:'+n.label:k==='groups'?'group:'+n.name:'unique fixture image'])))
  const fields=(_k,v)=>typeof v==='string'&&Object.hasOwn(table,v)?table[v]:v
  const strip=(o,keys)=>Object.fromEntries(Object.entries(o).filter(([k])=>!keys.includes(k)))
  const clean=(rows,exclude)=>rows.map(row=>JSON.parse(JSON.stringify(strip(row,exclude),fields))).sort((a,b)=>JSON.stringify(a.id).localeCompare(JSON.stringify(b.id)))
  return {nodes:clean(s.nodes,['revision']),edges:clean(s.edges,['revision']),groups:clean(s.groups,['revision']),title:s.boards[0].title,
    view:strip(s.views[0],['boardId','writer','updatedAt']),assets:s.assets.map(a=>({w:a.width,h:a.height,mime:a.mime,data:a.blob.bytes}))}
}
async function openImport(p,buffer,name='研究图版.cvs',mimeType='application/octet-stream'){
  await button(p,'导入').click()
  const d=p.getByRole('dialog',{name:'导入画布',exact:true})
  const input=d.getByLabel(pickerLabel)
  assert.deepEqual((await input.getAttribute('accept')).split(',').map(s=>s.trim()).sort(),['.cvs','.orbitcanvas'])
  await input.setInputFiles({name,mimeType,buffer});return d
}
test('生产导出：10% 与 400% 输出逐字节相同、选中默认、框选可取消/调整、PDF 分页、陈旧预览重试', {timeout:180000},async t=>{
  const {ids,page:p}=await board(t,1440,false);await downloadFallback(p)
  const seedZoom=scale=>p.evaluate(async({id,scale})=>{
    const {board}=await ops.loadBoard(id);await ops.persistView(id,{cx:0,cy:0,scale},ops.interactionNow(),board.lifecycle)
  },{id:ids.board,scale})
  await seedZoom(.1);await openBoard(p,ids.board)
  const png=async()=>{const d=await popup(p);await d.getByLabel('文件格式').selectOption('png')
    const result=await downloaded(p,()=>button(d,'导出作品').click());await d.getByText(/已生成下载/).waitFor()
    await button(d,'关闭').click();return result}
  assert.equal((await pose(p)).scale,.1);const a=await png();await back(p);await attachService(p);await seedZoom(4)
  await open(p,ids.board);assert.equal((await pose(p)).scale,4);const b=await png()
  assert.match(a.filename,/\.png$/);assert.deepEqual(a.bytes,b.bytes);await outputFile('46-board-output.png',a.bytes)
  await button(p,'恢复 100% 缩放').click();await button(p,'回到原点').click()
  await clickWorld(p,-210,-10);let d=await popup(p);assert.equal(await d.getByLabel('导出范围').inputValue(),'selection')
  await d.getByLabel('导出范围').selectOption('whole');await d.getByAltText('当前范围的作品预览').waitFor()
  await shot(p,'46-01-desktop-export')
  await d.getByLabel('导出范围').selectOption('region');await p.getByRole('dialog',{name:'框选导出区域'}).waitFor()
  await p.keyboard.press('Escape');assert.equal(await d.getByLabel('导出范围').inputValue(),'whole')
  await d.getByLabel('导出范围').selectOption('region')
  await dragScreen(p,await point(p,-246,-157),await point(p,-88,85));await shot(p,'46-02-crop')
  await p.keyboard.press('Enter');await d.getByAltText('当前范围的作品预览').waitFor();assert.equal(await d.getByLabel('导出范围').inputValue(),'region')
  const preview=await d.getByAltText('当前范围的作品预览').evaluate(async i=>[...new Uint8Array(await (await fetch(i.src)).arrayBuffer())])
  const crop=await downloaded(p,()=>button(d,'导出作品').click());assert.deepEqual(crop.bytes,Buffer.from(preview),'1× region preview equals the actual PNG');await outputFile('46-crop-output.png',crop.bytes)
  await d.getByLabel('导出范围').selectOption('whole');await d.getByLabel('文件格式').selectOption('pdf')
  await d.getByLabel('分页方式',{exact:true}).selectOption('tile');await d.getByLabel('平铺比例',{exact:true}).selectOption('3')
  await d.locator('[data-pdf-page="2"]').waitFor();await d.locator('[data-pdf-page="2"]').scrollIntoViewIfNeeded()
  await shot(p,'46-03-pdf-pages')
  // Another writer commits after preview. This stale snapshot must never be offered as current.
  await attachService(p)
  await p.evaluate(async ids=>{const s=await ops.loadScene(ids.board),n=s.nodes.find(n=>n.id===ids.text)
    await ops.commitScene(s.board.id,s.board.revision,{changes:[{before:n,after:{...n,text:'更新后的中文标题'}}]})},ids)
  await d.getByRole('alert').filter({hasText:'画布内容已变化'}).waitFor()
  assert.equal(await button(d,'导出作品').isEnabled(),false)
  await button(d,'刷新预览').click();await d.locator('[data-pdf-page=\"1\"] img').waitFor()
  await button(d,'关闭').click();assert.equal((await pose(p)).scale,1)
})

test('历史富工程 .orbitcanvas → 管理页 .cvs 实际下载 → 空浏览器独立导入、配额/取消回滚、同名副本和再编辑', {timeout:180000},async t=>{
  const {page:p}=await profile(t,1440,false);await start(p);await downloadFallback(p)
  // A checked-in, originally exported V1 file, not one built with the current writer.
  const legacy=await readFile(new URL('../docs/samples/46-synthetic-board.orbitcanvas',import.meta.url))
  const prev=await openImport(p,legacy,'46-synthetic-board.orbitcanvas','application/octet-stream')
  await prev.getByText(/校验通过 · 格式版本 1/).waitFor();await button(prev,'确认导入').click()
  await button(prev,'打开新画布').waitFor();await button(prev,'关闭').click()
  const initial=await dbSnapshot(p);assert.equal(initial.boards.length,1)
  const original=initial.boards[0],source=belongs(initial,original.id)
  await button(card(p,original.id),'更多操作').click()
  await p.getByRole('menuitem',{name:'保存可编辑副本',exact:true}).click()
  const exportD=p.getByRole('dialog',{name:'保存可编辑副本',exact:true})
  await exportD.getByLabel('文件名',{exact:true}).fill('风帆设计.v2.CVS.OrbitCanvas.cVs')
  await exportD.getByText('风帆设计.v2.cvs',{exact:true}).waitFor();await shot(p,'51-04-manager-save')
  const out=await downloaded(p,()=>button(exportD,'保存可编辑副本').click())
  assert.equal(out.filename,'风帆设计.v2.cvs');await outputFile('51-synthetic-board.cvs',out.bytes)
  const entries=await readZip(out.bytes),manifest=JSON.parse(entries.find(([k])=>k==='manifest.json')[1])
  assert.equal(manifest.format,'PROJECT-ORBIT/CANVAS');assert.equal(manifest.formatVersion,1)
  assert.equal(manifest.title,original.title,'save-as must not rename the board')
  assert.deepEqual(manifest.counts,{nodes:8,edges:2,groups:1,assets:1})
  assert.deepEqual(entries.map(x=>x[0]).sort(),['assets/a000001','manifest.json','scene.json'])
  assert.deepEqual(entries.find(([s])=>s.startsWith('assets/'))[1],Buffer.from(source.assets[0].blob.bytes),'the exact oriented original, once')
  const {page:q}=await profile(t,320,false);await q.setViewportSize({width:320,height:720})
  await q.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'});await start(q)
  let d=await openImport(q,out.bytes,out.filename);await d.getByText(/校验通过/).waitFor()
  assert.equal((await dbSnapshot(q)).boards.length,0);await shot(q,'46-04-import-confirm-320')
  await q.keyboard.press('Escape');assert.equal((await dbSnapshot(q)).boards.length,0)
  d=await openImport(q,out.bytes,out.filename);await d.getByText(/校验通过/).waitFor()
  await quotaFault(q,'nodes',true);await button(d,'确认导入').click();await d.getByRole('alert').waitFor()
  const empty=await dbSnapshot(q);assert.ok(Object.values(empty).every(v=>v.length===0),'no table may partially publish')
  await shot(q,'46-05-import-error-320')
  await quotaFault(q,'nodes',false);await button(d,'确认导入').click();await button(d,'打开新画布').waitFor();await button(d,'关闭').click()
  d=await openImport(q,out.bytes,out.filename);await d.getByText(/校验通过/).waitFor();await button(d,'确认导入').click()
  await button(d,'打开新画布').click();await surface(q).waitFor()
  const dest=await dbSnapshot(q),[first,second]=dest.boards.map(b=>belongs(dest,b.id))
  for(const copy of [first,second]){
    assert.deepEqual(canonical(copy),canonical(source))
    for(const k of ['boards','nodes','edges','groups','assets'])assert.ok(copy[k].every(n=>!source[k].some(x=>n.id===x.id)))
  }
  for(const k of ['boards','nodes','edges','groups','assets'])assert.ok(first[k].every(n=>!second[k].some(x=>n.id===x.id)))
  // Delete the original document in its own profile after download. A later
  // persistent update proves imported rows and their links remain live.
  await attachService(p);await p.evaluate(async id=>{const b=(await ops.loadBoard(id)).board,t=await ops.trashBoard(id,b.revision);await ops.purgeBoard(t.id,t.revision)},original.id)
  assert.equal((await dbSnapshot(p)).boards.length,0)
  await attachService(q);const firstId=first.boards[0].id
  await q.evaluate(async id=>{
    const s=await ops.loadScene(id),root=s.nodes.find(n=>n.kind==='mind'&&!n.parentId),ink=s.nodes.find(n=>n.kind==='stroke')
    const text=s.nodes.find(n=>n.kind==='text'),img=s.nodes.find(n=>n.kind==='image'&&n.groupId),e=s.edges.find(e=>e.label==='方案标注')
    const ungroup=n=>{const x={...n};delete x.groupId;return x}
    await ops.commitScene(id,s.board.revision,{changes:[{before:root,after:{...root,collapsed:false}},
      {before:text,after:{...ungroup(text),text:'独立修改'}},{before:img,after:ungroup(img)},
      {before:ink,after:{...ink,paths:[[ink.paths[0][0]],[ink.paths[0].at(-1)]]}}],
      groupChanges:[{before:s.groups[0],after:null}],edgeChanges:[{before:e,after:{...e,to:{kind:'point',x:240,y:40}}}]})
  },firstId)
  const after=await dbSnapshot(q)
  assert.deepEqual(canonical(belongs(after,second.boards[0].id)),canonical(second))
  const changed=belongs(after,firstId);assert.equal(changed.groups.length,0)
  assert.equal(changed.nodes.find(n=>n.kind==='stroke').paths.length,2);assert.ok(changed.nodes.some(n=>n.text==='独立修改'))
  assert.ok(changed.edges.some(e=>e.to.kind==='point'));assert.deepEqual(changed.assets[0].blob.bytes,source.assets[0].blob.bytes)
  // Exercise the imported native editor itself. The opened copy may sort before
  // or after its twin: only move/edit the pristine copy on this final step.
  const other=second.boards[0];await back(q);await q.setViewportSize({width:1440,height:900})
  await button(card(q,other.id),'打开').click();await surface(q).waitFor()
  if(await button(q,'关闭操作提示').isVisible())await button(q,'关闭操作提示').click()
  const rootNode=second.nodes.find(n=>n.kind==='mind'&&!n.parentId)
  await mindMenu(q,rootNode.id,'展开分支')
  await untilRows(q,r=>r.nodes.find(n=>n.id===rootNode.id)?.collapsed===false,'imported mind-map opened')
  const ink=second.nodes.find(n=>n.kind==='stroke')
  await inkTool(q,'eraser');await hideSettings(q);await draw(q,[[-90,85],[-90,160]],{kind:'mouse'})
  await untilRows(q,r=>r.nodes.find(n=>n.id===ink.id)?.paths.length===2,'original pressure stroke was partially erased through editor')

})

test('受控坏包/未来版本/越界名称/缺图/CRC/SHA/超低限额/中止：无外网，不发布导入记录',async t=>{
  const {page:p,ids}=await board(t)
  const bytes=Buffer.from(await p.evaluate(async id=>[...new Uint8Array(await (await qaV6.saveEditableArchive((await ops.loadBoard(id)).board)).arrayBuffer())],ids.board))
  const entries=await readZip(bytes),base=JSON.parse(entries[0][1]),scene=entries.find(e=>e[0]==='scene.json')[1]
  const altered=async change=>{const m=structuredClone(base);change(m);return zipFixture(entries.map(([n,b])=>[n,n==='manifest.json'?JSON.stringify(m):b]))}
  const crc=Buffer.from(bytes),where=crc.indexOf(scene);assert.ok(where>=0);crc[where+4]^=1
  const archiveCases=[['truncated',bytes.subarray(0,bytes.length-9)],['future',await altered(m=>{m.formatVersion=3})],
    ['unexpected path',await zipFixture([...entries,['../ignored-note.txt','ignored']])],
    ['missing image',await zipFixture(entries.filter(([k])=>!k.startsWith('assets/')))],
    ['CRC',crc],['SHA',await altered(m=>{m.assets[0].sha256='0'.repeat(64)})],
    ['object budget',bytes,{objects:2}],['point budget',bytes,{points:1}],['unpacked budget',bytes,{totalBytes:1024}]]
  for(const [name,data,limits] of archiveCases){
    const result=await p.evaluate(async({array,limits})=>{try{await qaV6.inspectEditableArchive(new Blob([new Uint8Array(array)]),{limits});return null}catch(e){return e.message}},{array:[...data],limits})
    assert.ok(result,name+' must reject')
  }
  const stopped=await p.evaluate(async id=>{
    const ac=new AbortController()
    const blob=await qaV6.saveEditableArchive((await ops.loadBoard(id)).board)
    const fail=await qaV6.inspectEditableArchive(blob,{signal:ac.signal,onProgress:()=>ac.abort()}).then(()=>null,e=>e.name)
    const prepared=await qaV6.inspectEditableArchive(blob)
    const x=new AbortController();x.abort()
    const cancelled=await qaV6.importEditableArchive(prepared,{signal:x.signal}).then(()=>null,e=>e.name)
    return [fail,cancelled]
  },ids.board)
  assert.deepEqual(stopped,['AbortError','AbortError']);assert.deepEqual((await dbSnapshot(p)).boards.map(b=>b.id),[ids.board])
})

test('320px 深色双步导出、触控切换与键盘返回，无横向溢出，保存选择器取消不触发下载',async t=>{
  const {page:p}=await board(t,320,true);const d=await popup(p);await d.getByLabel('文件格式').selectOption('jpg')
  await d.getByLabel('输出倍率').selectOption('custom');await d.getByRole('spinbutton',{name:/^目标宽度/}).fill('360')
  await shot(p,'46-06-narrow-settings')
  const touchDevice=await touchSession(p)
  try{
    const r=await button(d,'下一步：预览').boundingBox(),pt={x:r.x+r.width/2,y:r.y+r.height/2,id:1}
    await touchDevice.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[pt]})
    await touchDevice.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
  }finally{await touchDevice.detach()}
  await d.getByAltText('当前范围的作品预览').waitFor()
  const dim=await d.boundingBox();assert.ok(dim.x>=-1&&dim.x+dim.width<=321)
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
  await shot(p,'46-07-narrow-preview')
  await p.evaluate(()=>{Object.defineProperty(window,'showSaveFilePicker',{configurable:true,value:async()=>{throw new DOMException('Synthetic picker cancellation','AbortError')}})})
  let downloads=0;p.on('download',()=>downloads++)
  await button(d,'导出作品').click();await d.getByText(/已取消保存/).waitFor();assert.equal(downloads,0)
  await button(d,'返回设置').focus();await p.keyboard.press('Enter');await d.getByLabel('文件格式').waitFor()
  await p.keyboard.press('Escape');await d.waitFor({state:'hidden'});await surface(p).waitFor()
})

test('真实渲染进程中断：独立画布创建事务未提交时中断，重新打开不留半板，原工程可重试', {timeout:120000},async t=>{
  const {page:p,tab,ids}=await board(t)
  const archive=await p.evaluate(async id=>[...new Uint8Array(await (await qaV6.saveEditableArchive((await ops.loadBoard(id)).board)).arrayBuffer())],ids.board)
  const initial=await dbSnapshot(p),writer=await tab({enterApp:false})
  // Dedicated writer in its own tab, same origin and isolated synthetic data.
  // Keep the native write transaction open after the first board insert succeeds.
  // The CDP crash is a renderer test, not an operating-system power-loss test.
  const {fixturePage}=await import('./reminderFixture.mjs');await fixturePage(writer);await attachService(writer)
  const {v6Service}=await import('./canvasExportQaHelpers.mjs');await v6Service(writer)
  await writer.evaluate(async bytes=>{
    const pending=await qaV6.inspectEditableArchive(new Blob([new Uint8Array(bytes)]))
    const original=IDBObjectStore.prototype.add
    IDBObjectStore.prototype.add=function(...args){
      const request=original.apply(this,args)
      if(this.transaction.db.name==='orbit.canvas'&&this.name==='boards'){
        const store=this
        request.addEventListener('success',()=>{window.qaTransactionStarted=true
          function hold(){const r=store.get('qa-keep-alive');r.onsuccess=hold}hold()
        },{once:true})
      }
      return request
    }
    void qaV6.importEditableArchive(pending).catch(()=>{})
  },archive)
  await writer.waitForFunction(()=>window.qaTransactionStarted===true)
  const driver=await writer.context().newCDPSession(writer)
  const crashed=writer.waitForEvent('crash',{timeout:10000})
  void driver.send('Page.crash').catch(()=>{});await crashed;await writer.close()
  // Origin normally shares a renderer among related tabs. Use a fresh blank
  // tab after the crash instead of assuming the observer tab is still alive.
  const after=await tab({enterApp:false});await fixturePage(after);await attachService(after);await v6Service(after)
  assert.deepEqual(await dbSnapshot(after),initial)
  const b=await after.evaluate(async bytes=>{
    const file=new Blob([new Uint8Array(bytes)]),prepared=await qaV6.inspectEditableArchive(file)
    return qaV6.importEditableArchive(prepared)
  },archive)
  assert.notEqual(b.id,ids.board);assert.deepEqual(canonical(belongs(await dbSnapshot(after),b.id)),canonical(belongs(initial,ids.board)))
})

test('两个可编辑导出入口：规范名预览、系统选择器取消不下载、API 建议名/过滤器和实际写入一致', {timeout:120000},async t=>{
  const {page:p,ids}=await board(t,1440,true),title='风帆设计 · 交付样张'
  // Chromium writes real files into its isolated origin-private file system.
  // Only the OS chooser is mocked; no native dialog or physical disk is claimed.
  await p.evaluate(()=>{
    window.pickerCalls=[]
    Object.defineProperty(window,'showSaveFilePicker',{configurable:true,value:async options=>{
      window.pickerCalls.push({options,active:navigator.userActivation.isActive})
      if(window.cancelNextPicker)throw new DOMException('取消','AbortError')
      return (await navigator.storage.getDirectory()).getFileHandle(window.chosenName||options.suggestedName,{create:true})
    }})
  })
  let downloads=0;p.on('download',()=>downloads++)
  for(const entry of ['editor','manager']){
    let d
    if(entry==='editor')d=await popup(p,'保存可编辑副本')
    else{
      await back(p);await button(card(p,ids.board),'更多操作').click()
      await p.getByRole('menuitem',{name:'保存可编辑副本',exact:true}).click()
      d=p.getByRole('dialog',{name:'保存可编辑副本',exact:true})
    }
    const field=d.getByLabel('文件名',{exact:true})
    assert.equal(await field.inputValue(),title);await d.getByText(title+'.cvs',{exact:true}).waitFor()
    await d.getByText('ORBIT 可编辑画布（.cvs）',{exact:true}).waitFor()
    await d.getByText(/隐藏内容、折叠后代与原始素材/).waitFor()
    assert.equal(await d.getByRole('combobox').count(),0)
    const raw=entry==='editor'?'机械设计方案.v2.OrbitCanvas.CVS':'',name=entry==='editor'?'机械设计方案.v2.cvs':'未命名画布.cvs'
    await field.fill(raw);await d.getByText(name,{exact:true}).waitFor()
    if(entry==='editor')await shot(p,'51-01-save-editor')
    await p.evaluate(()=>{window.cancelNextPicker=true;window.chosenName=''})
    await button(d,'保存可编辑副本').click();await d.getByText(/已取消保存/).waitFor()
    await p.evaluate(()=>{window.cancelNextPicker=false})
    const actual=entry==='editor'?'另存地点.v2.cvs':name
    if(entry==='editor'){
      // Returning an existing legacy file name must not truncate its contents.
      await p.evaluate(async()=>{
        window.chosenName='请保留.orbitcanvas'
        const h=await (await navigator.storage.getDirectory()).getFileHandle(window.chosenName,{create:true})
        const w=await h.createWritable();await w.write('original fixture');await w.close()
      })
      await button(d,'保存可编辑副本').click();await d.getByRole('alert').filter({hasText:/\.cvs/}).waitFor()
      assert.equal(await p.evaluate(async()=>{
        const h=await (await navigator.storage.getDirectory()).getFileHandle(window.chosenName)
        return (await h.getFile()).text()
      }),'original fixture')
    }
    await p.evaluate(n=>{window.chosenName=n},actual)
    await button(d,'保存可编辑副本').click();await d.getByRole('status').filter({hasText:'已写入文件：'+actual}).waitFor()
    const result=await p.evaluate(async name=>{
      const h=await (await navigator.storage.getDirectory()).getFileHandle(name)
      return {bytes:[...new Uint8Array(await (await h.getFile()).arrayBuffer())],calls:window.pickerCalls.splice(0)}
    },actual)
    assert.equal(result.calls.length,entry==='editor'?3:2)
    for(const {options,active} of result.calls){
      assert.equal(active,true,'picker called from the user click')
      assert.equal(options.suggestedName,name);assert.equal(options.excludeAcceptAllOption,true)
      assert.deepEqual(options.types,[{description:'ORBIT 可编辑画布（.cvs）',accept:{'application/zip':['.cvs']}}])
    }
    const entries=await readZip(Buffer.from(result.bytes))
    assert.equal(JSON.parse(entries.find(([n])=>n==='manifest.json')[1]).title,title)
    await button(d,'关闭').click()
  }
  assert.equal(downloads,0,'cancel/success with a supported picker must never trigger fallback download')
  assert.equal((await dbSnapshot(p)).boards[0].title,title)
})

test('固定历史 V1/V2 工程：新旧后缀含大小写变体、空或错误 MIME 均按内容读；320px 深色兼容/隐私提示', {timeout:120000},async t=>{
  const {page:p}=await profile(t,320,false);await p.setViewportSize({width:320,height:720})
  await p.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'});await start(p)
  const inputs=[
    ['editable-v1-deflate.base64',1,'合成 v1 文档'],
    ['editable-v2-geometry.base64',2,'合成 v2 轴线'],
  ]
  let count=0
  for(const [fixture,version,title] of inputs){
    const bytes=Buffer.from(await readFile(new URL('./fixtures/'+fixture,import.meta.url),'utf8'),'base64')
    for(const [ext,mime] of [['.orbitcanvas',''],['.OrBiTcAnVaS','text/csv'],['.cvs','application/zip'],['.CvS','application/octet-stream']]){
      const d=await openImport(p,bytes,'旧方案.v1'+ext,mime)
      await d.getByText('ORBIT 可编辑画布（.cvs）',{exact:true}).waitFor()
      await d.getByText(/兼容旧版 \.orbitcanvas/).waitFor()
      await d.getByText(/隐藏内容、折叠后代与原始素材/).waitFor()
      await d.getByText('校验通过 · 格式版本 '+version,{exact:true}).waitFor()
      const before=await dbSnapshot(p);assert.equal(before.boards.length,count,'inspection alone cannot publish a board')
      if(!count){
        assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
        assert.ok(await d.evaluate(e=>e.scrollWidth<=e.clientWidth+1))
        await shot(p,'51-02-import-history')
      }
      await button(d,'确认导入').click();await button(d,'打开新画布').waitFor()
      const after=await dbSnapshot(p),newBoards=after.boards.filter(b=>!before.boards.some(x=>x.id===b.id))
      count++;assert.equal(after.boards.length,count);assert.equal(newBoards.length,1);assert.equal(newBoards[0].title,title)
      const nodes=after.nodes.filter(n=>n.boardId===newBoards[0].id);assert.equal(nodes.length,1)
      if(version===1)assert.equal(nodes[0].text,'合成兼容样例')
      else{assert.equal(nodes[0].geometryKind,'ray');assert.equal(nodes[0].rotation,90);assert.equal(nodes[0].flipX,true)}
      await button(d,'关闭').click()
    }
  }
})

test('伪装 .cvs 的普通 CSV、ZIP、损坏工程和空文件：解释错误、禁止确认，六张表无残留', {timeout:90000},async t=>{
  const {page:p}=await profile(t,320,false);await p.setViewportSize({width:320,height:720})
  await p.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'});await start(p)
  const prior=await dbSnapshot(p),csv=Buffer.from('方向,类别,数量\n甲,示例,12\n乙,示例,8\n')
  const legacy=Buffer.from(await readFile(new URL('./fixtures/editable-v1-deflate.base64',import.meta.url),'utf8'),'base64')
  const files=[
    ['普通表格.csv','text/csv',csv,/ZIP|工程/],['伪装表格.cvs','application/zip',csv,/ZIP|工程/],
    ['普通压缩包.CVS','application/zip',await zipFixture([['说明.txt','synthetic'],['另一张表.csv','x,y']]),/条目|清单/],
    ['损坏.cvs','application/octet-stream',legacy.subarray(0,legacy.length-11),/ZIP|损坏|无效/],
    ['空白.cvs','application/zip',Buffer.alloc(0),/非空/],
  ]
  for(const [name,mime,bytes,reason] of files){
    const d=await openImport(p,bytes,name,mime)
    await d.getByRole('alert').filter({hasText:reason}).waitFor()
    assert.equal(await button(d,'确认导入').isEnabled(),false)
    assert.deepEqual(await dbSnapshot(p),prior,'failed attempts cannot leave even an empty board or view')
    if(name==='伪装表格.cvs')await shot(p,'51-03-invalid-import')
    await button(d,'关闭').click()
  }
})
