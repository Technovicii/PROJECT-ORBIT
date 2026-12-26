import assert from 'node:assert/strict'
import {test} from 'node:test'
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

const file=bytes=>({name:'研究图版.orbitcanvas',mimeType:'application/zip',buffer:bytes})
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
async function openImport(p,bytes){
  await button(p,'导入').click()
  const d=p.getByRole('dialog',{name:'导入画布',exact:true})
  await d.getByLabel('选择 .orbitcanvas 文件').setInputFiles(file(bytes));return d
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

test('真实可编辑副本下载 → 独立空浏览器确认/取消/配额回滚、重复同名导入、原图字节/关系/笔迹保持独立可改', {timeout:180000},async t=>{
  const {page:p,ids}=await board(t,1440,true);await downloadFallback(p)
  const source=belongs(await dbSnapshot(p),ids.board)
  await back(p);await button(card(p,ids.board),'更多操作').click()
  await p.getByRole('menuitem',{name:'保存可编辑副本',exact:true}).click()
  const exportD=p.getByRole('dialog',{name:'保存可编辑副本',exact:true}),out=await downloaded(p,()=>button(exportD,'保存可编辑副本').click())
  assert.match(out.filename,/\.orbitcanvas$/);await outputFile('46-synthetic-board.orbitcanvas',out.bytes)
  const entries=await readZip(out.bytes),manifest=JSON.parse(entries.find(([k])=>k==='manifest.json')[1])
  assert.deepEqual(manifest.counts,{nodes:8,edges:2,groups:1,assets:1})
  assert.deepEqual(entries.map(x=>x[0]).sort(),['assets/a000001','manifest.json','scene.json'])
  assert.deepEqual(entries.find(([s])=>s.startsWith('assets/'))[1],Buffer.from(source.assets[0].blob.bytes),'the exact oriented original, once')
  const {page:q}=await profile(t,320,false);await q.setViewportSize({width:320,height:720})
  await q.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'});await start(q)
  let d=await openImport(q,out.bytes);await d.getByText(/校验通过/).waitFor()
  assert.equal((await dbSnapshot(q)).boards.length,0);await shot(q,'46-04-import-confirm-320')
  await q.keyboard.press('Escape');assert.equal((await dbSnapshot(q)).boards.length,0)
  d=await openImport(q,out.bytes);await d.getByText(/校验通过/).waitFor()
  await quotaFault(q,'nodes',true);await button(d,'确认导入').click();await d.getByRole('alert').waitFor()
  const empty=await dbSnapshot(q);assert.ok(Object.values(empty).every(v=>v.length===0),'no table may partially publish')
  await shot(q,'46-05-import-error-320')
  await quotaFault(q,'nodes',false);await button(d,'确认导入').click();await button(d,'打开新画布').waitFor();await button(d,'关闭').click()
  d=await openImport(q,out.bytes);await d.getByText(/校验通过/).waitFor();await button(d,'确认导入').click()
  await button(d,'打开新画布').click();await surface(q).waitFor()
  const dest=await dbSnapshot(q),[first,second]=dest.boards.map(b=>belongs(dest,b.id))
  for(const copy of [first,second]){
    assert.deepEqual(canonical(copy),canonical(source))
    for(const k of ['boards','nodes','edges','groups','assets'])assert.ok(copy[k].every(n=>!source[k].some(x=>n.id===x.id)))
  }
  for(const k of ['boards','nodes','edges','groups','assets'])assert.ok(first[k].every(n=>!second[k].some(x=>n.id===x.id)))
  // Delete the original document in its own profile after download. A later
  // persistent update proves imported rows and their links remain live.
  await attachService(p);await p.evaluate(async id=>{const b=(await ops.loadBoard(id)).board,t=await ops.trashBoard(id,b.revision);await ops.purgeBoard(t.id,t.revision)},ids.board)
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
  const archiveCases=[['truncated',bytes.subarray(0,bytes.length-9)],['future',await altered(m=>{m.formatVersion=2})],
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
