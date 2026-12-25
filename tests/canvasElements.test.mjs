// Built application with synthetic drawings/records only. No external requests.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {test} from 'node:test'
import {profile} from './browserProfile.mjs'
import {start,create,back,open,nav,button,surface,pose,samePose,near,named,shot,idleFrame,rect} from './canvasBrowserHelpers.mjs'
import {nodes,node,selected,tool,editor,rows,waitCount,point,clickWorld,dragWorld,dragScreen,textAt,makeImages,injectImage,quotaFault,select,menu} from './canvasElementHelpers.mjs'
const shot34=(p,id)=>shot(p,'34-'+id)
const dataOnly=n=>{const {revision,...rest}=n;return rest}
const record=async(p,id)=>(await rows(p)).nodes.find(n=>n.id===id)

test('四类灵感对象：负坐标创建、三种图片入口、EXIF 原比例、稳定 ID 重开与属性条', {timeout:120000}, async t=>{
  const {page:p}=await profile(t,1440,false);await p.setViewportSize({width:1440,height:900})
  await p.emulateMedia({colorScheme:'light',reducedMotion:'reduce'});await start(p);await create(p,'卡车造型研究')
  if(await button(p,'关闭操作提示').isVisible())await button(p,'关闭操作提示').click()
  const title=await textAt(p,'文字','卡车造型研究 · 方案 A',-390,-310,1)
  assert.ok(title&&title.x<0);const note=await textAt(p,'便签','轮廓评审\n优化前灯与侧窗比例。\n保留高辨识度线条。',100,90,2);assert.ok(note)
  await tool(p,'形状').click();await button(p,'矩形').click()
  await dragWorld(p,{x:7,y:-85},{x:-72,y:-121});await waitCount(p,3)
  let shape=(await rows(p)).nodes.find(n=>n.kind==='shape')
  assert.ok(shape);assert.ok(shape.width>0&&shape.height>0);near(shape.x,-72,2);near(shape.y,-121,2)
  const f=await makeImages(p)
  const chooserPromise=p.waitForEvent('filechooser');await tool(p,'图片').click();await (await chooserPromise).setFiles(f.png);await waitCount(p,4)
  let img=(await rows(p)).nodes.find(n=>n.kind==='image');assert.ok(img)
  const old=await record(p,img.id);assert.ok(old.width>0&&old.height>0)
  assert.ok((await rows(p)).assets.some(a=>a.id===img.assetId&&a.mime==='image/png'))
  // Move the file-picker image to its desired location; the initial image is centered.
  await dragWorld(p,{x:img.x+img.width/2,y:img.y+img.height/2},{x:-230,y:-110});await named(p).waitFor()
  await injectImage(p,'drop',f.jpeg,260,-110);await waitCount(p,5)
  const d=await rows(p),rot=d.nodes.find(n=>n.kind==='image'&&n.id!==img.id),rotAsset=d.assets.find(a=>a.id===rot.assetId)
  assert.equal(rotAsset.mime,'image/jpeg');assert.deepEqual([rotAsset.width,rotAsset.height],[480,260])
  near(rot.x+rot.width/2,260,2);near(rot.y+rot.height/2,-110,2)
  await injectImage(p,'paste',f.webp);await waitCount(p,6)
  const pasted=(await rows(p)).nodes.find(n=>n.kind==='image'&&![img.id,rot.id].includes(n.id))
  assert.ok(pasted,JSON.stringify((await rows(p)).nodes));assert.ok((await rows(p)).assets.some(a=>a.id===pasted.assetId&&a.mime==='image/webp'))
  // Keep 2 image references in final illustrated board; test paste undo removed its node.
  await button(p,'撤销').click();await waitCount(p,5)
  await select(p,shape.id);await menu(p,'置顶');await named(p).waitFor()
  await select(p,note.id);await button(p,'对象属性').click();await p.getByLabel('便签颜色',{exact:true}).selectOption({label:'黄色'});await named(p).waitFor();await shot34(p,'properties-light')
  const latest=await rows(p);assert.equal(latest.nodes.length,5)
  const lastTitle=latest.boards[0].title;const before=latest.nodes.map(dataOnly)
  await clickWorld(p,-410,280)
  await shot34(p,'inspiration-board')
  const id=latest.boards[0].id;await back(p);await open(p,id)
  assert.equal((await rows(p)).boards[0].title,lastTitle);assert.deepEqual((await rows(p)).nodes.map(dataOnly),before)
  assert.ok(await button(p,'撤销').isDisabled(),'会话历史重开后不残留')
})

test('纯文本、中文与 composition 守卫、未提交导航保护、撤销后分叉；正文快捷键不误删节点', {timeout:90000},async t=>{
  const {page:p}=await profile(t,1440,false);await p.emulateMedia({reducedMotion:'reduce'});await start(p);await create(p,'文本编辑路径')
  const txt=await textAt(p,'文字','中文设计😀\n'+('超长词组'.repeat(120)),-280,-180,1);assert.ok(txt)
  await node(p,txt.id).dblclick();let ed=editor(p);await ed.waitFor();const saved=await record(p,txt.id)
  // Composition and native text selection/delete should not be interpreted as canvas actions.
  await ed.dispatchEvent('compositionstart',{data:''})
  await ed.dispatchEvent('compositionupdate',{data:'中文'})
  await ed.dispatchEvent('keydown',{key:'Enter',ctrlKey:true,isComposing:true})
  assert.equal(await ed.isVisible(),true)
  await ed.dispatchEvent('compositionend',{data:'中文'})
  await ed.fill('<img src="https://unused.invalid/x" onerror="alert(1)">\n纯文本😀')
  await ed.press('ControlOrMeta+a');await ed.press('Backspace')
  assert.equal(await ed.inputValue(),'');assert.equal((await rows(p)).nodes.length,1)
  await ed.fill('中文改稿😀\n排版换行')
  await nav(p,'Tasks').click();await ed.waitFor();assert.equal(await ed.inputValue(),'中文改稿😀\n排版换行')
  await button(p,'取消正文').click();await ed.waitFor({state:'hidden'});assert.deepEqual(dataOnly(await record(p,txt.id)),dataOnly(saved))
  await node(p,txt.id).dblclick();ed=editor(p);await ed.fill('<img src="https://unused.invalid/x" onerror="alert(1)">\n纯文本😀')
  await ed.press('ControlOrMeta+Enter');await ed.waitFor({state:'hidden'});await named(p).waitFor()
  assert.equal(await node(p,txt.id).locator('img').count(),0)
  const changed=await record(p,txt.id);assert.match(JSON.stringify(changed),/纯文本/)
  await button(p,'撤销').click();await named(p).waitFor();assert.deepEqual(dataOnly(await record(p,txt.id)),dataOnly(saved))
  assert.ok(await button(p,'重做').isEnabled())
  await node(p,txt.id).dblclick();await editor(p).fill('独立新分支');await button(p,'提交正文').click();await named(p).waitFor()
  assert.ok(await button(p,'重做').isDisabled())
  await tool(p,'文字').click();await clickWorld(p,160,220);await editor(p).waitFor()
  await editor(p).press('Escape');await editor(p).waitFor({state:'hidden'});await waitCount(p,1)
})

test('拖动缩放一次提交；撤销、重做与 Ctrl+D 复制；双标签旧草稿冲突受保护', {timeout:90000},async t=>{
  const {page:p,tab}=await profile(t,1440,false);await start(p);await create(p,'图形拖动路径')
  await tool(p,'形状').click();await button(p,'矩形').click();await dragWorld(p,{x:-250,y:-160},{x:-20,y:60});await waitCount(p,1)
  const initial=(await rows(p)).nodes[0],id=initial.id
  await dragWorld(p,{x:initial.x+initial.width/2,y:initial.y+1},{x:initial.x+initial.width/2+72,y:initial.y+42});await named(p).waitFor()
  const after=await record(p,id);near(after.x,initial.x+72,1);near(after.y,initial.y+41,1)
  await button(p,'撤销').click();await named(p).waitFor();assert.deepEqual(dataOnly(await record(p,id)),dataOnly(initial))
  await button(p,'重做').click();await named(p).waitFor();assert.deepEqual(dataOnly(await record(p,id)),dataOnly(after))
  await select(p,id)
  const handle=p.locator('[data-canvas-resize="br"]').first(),h=await handle.boundingBox();assert.ok(h)
  await dragScreen(p,{x:h.x+h.width/2,y:h.y+h.height/2},{x:h.x+h.width/2-400,y:h.y+h.height/2-400})
  await named(p).waitFor();const resized=await record(p,id);assert.ok(resized.width>0&&resized.height>0);near(resized.x,after.x,1);near(resized.y,after.y,1)
  await surface(p).focus();await p.keyboard.press('ControlOrMeta+d');await waitCount(p,2)
  await button(p,'撤销').click();await waitCount(p,1)
  const board=(await rows(p)).boards[0],q=await tab({enterApp:false});await start(q);await open(q,board.id)
  await select(p,id);await surface(p).focus();await p.keyboard.press('ArrowRight');await named(p).waitFor()
  const newer=await record(p,id)
  await select(q,id);await surface(q).focus();await q.keyboard.press('ArrowDown')
  await q.getByText(/冲突|其他标签页|没有覆盖/).first().waitFor()
  assert.deepEqual(dataOnly(await record(q,id)),dataOnly(newer))
  await button(q,'重新加载画布').click();await named(q).waitFor();assert.deepEqual(dataOnly(await record(q,id)),dataOnly(newer))
})

test('图片异常无半成品、配额失败保留重试；复制仅共享 Blob，删除/撤销/重做后重启原图完整',{timeout:110000},async t=>{
  const {page:p}=await profile(t,1440,false);await start(p);await create(p,'图片事务路径')
  const f=await makeImages(p),input=p.locator('[data-canvas-image-input]')
  await input.setInputFiles({name:'伪造.png',mimeType:'image/png',buffer:Buffer.from('invalid png')})
  await p.getByRole('alert').filter({hasText:'伪造.png'}).waitFor();assert.equal((await rows(p)).nodes.length,0);await button(p,'清除失败提示').click()
  const huge=Buffer.from(f.png.buffer)
  huge.writeUInt32BE(50000,16);huge.writeUInt32BE(50000,20)
  await input.setInputFiles({name:'尺寸过大.png',mimeType:'image/png',buffer:huge})
  const err=p.getByRole('alert').filter({hasText:'尺寸过大.png'});await err.waitFor();assert.match(await err.innerText(),/像素|尺寸|过大/);assert.equal((await rows(p)).assets.length,0);await button(p,'清除失败提示').click()
  // Allocate the large synthetic fixture inside Chromium. Transferring a >20MiB
  // base64 buffer from the automation driver itself can time out before the app
  // receives a File. This still drives the production input change handler.
  const bytes=await input.evaluate(el=>{
    const data=new DataTransfer(),file=new File([new Uint8Array(20*1024*1024+1)],'超过20MiB.png',{type:'image/png'})
    data.items.add(file);el.files=data.files;el.dispatchEvent(new Event('change',{bubbles:true}))
    return file.size
  });assert.equal(bytes,20*1024*1024+1)
  const tooLarge=p.getByRole('alert').filter({hasText:'超过20MiB.png'});await tooLarge.waitFor();assert.match(await tooLarge.innerText(),/20|大小|容量/);assert.equal((await rows(p)).assets.length,0);await button(p,'清除失败提示').click()
  await quotaFault(p,'assets',true)
  await input.setInputFiles(f.png);await button(p,'重试保存').waitFor();assert.equal((await rows(p)).nodes.length,0);assert.equal((await rows(p)).assets.length,0)
  await shot34(p,'quota-failed');await quotaFault(p,'assets',false);await button(p,'重试保存').click();await waitCount(p,1)
  const orig=(await rows(p)).nodes[0],asset=(await rows(p)).assets[0];assert.equal(orig.assetId,asset.id)
  await select(p,orig.id);await surface(p).focus();await p.keyboard.press('ControlOrMeta+d');await waitCount(p,2)
  let state=await rows(p);assert.equal(state.assets.length,1);assert.ok(state.nodes.every(n=>n.assetId===asset.id))
  await button(p,'撤销').click();await waitCount(p,1);await button(p,'重做').click();await waitCount(p,2)
  const copy=(await rows(p)).nodes.find(n=>n.id!==orig.id)
  await select(p,copy.id);await surface(p).focus();await p.keyboard.press('Delete');await waitCount(p,1)
  assert.deepEqual((await rows(p)).assets[0],asset)
  await button(p,'撤销').click();await waitCount(p,2)
  await button(p,'重做').click();await waitCount(p,1)
  const id=(await rows(p)).boards[0].id;await p.reload();await surface(p).waitFor({timeout:45000})
  assert.equal((await rows(p)).boards[0].id,id)
  assert.equal((await rows(p)).nodes[0].assetId,asset.id)
  const digest=await p.evaluate(async id=>{
    const req=q=>new Promise((r,j)=>{q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error)})
    const db=await req(indexedDB.open('orbit.canvas'));try{
      const a=await req(db.transaction('assets').objectStore('assets').get(id))
      const hash=await crypto.subtle.digest('SHA-256',await a.blob.arrayBuffer())
      return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')
    }finally{db.close()}
  },asset.id)
  assert.equal(digest,createHash('sha256').update(f.png.buffer).digest('hex'))
  const png=node(p,orig.id).locator('img');await png.waitFor()
  await p.waitForFunction(id=>{const n=document.querySelector('[data-canvas-node-id="'+id+'"] img');return n?.complete&&n?.naturalWidth>0},orig.id)
})

test('320px 深色文字编辑与触控第二指取消对象拖动；属性热区、侧栏变化和键盘',{timeout:90000},async t=>{
  const {page:p,context}=await profile(t,320,false);await p.setViewportSize({width:320,height:680})
  await p.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'});await start(p);await create(p,'窄屏编辑')
  if(await button(p,'关闭操作提示').isVisible())await button(p,'关闭操作提示').click()
  await tool(p,'便签').click();await clickWorld(p,-90,-80);await editor(p).fill('灵感评语😀\n缩短前悬\n保持整体比例')
  // Emulate a much shorter editing viewport (not a real IME).
  await p.setViewportSize({width:320,height:480});await idleFrame(p)
  const fits=await p.evaluate(()=>({w:document.documentElement.scrollWidth,h:document.documentElement.scrollHeight,i:[innerWidth,innerHeight]}))
  assert.ok(fits.w<=fits.i[0]+1&&fits.h<=fits.i[1]+1,JSON.stringify(fits))
  const commit=await button(p,'提交正文').boundingBox();assert.ok(commit&&commit.y>=0&&commit.y+commit.height<=480)
  await p.waitForFunction(()=>{
    const ed=document.querySelector('.canvas-object-editor'),top=document.querySelector('.canvas-top-row')??document.querySelector('.canvas-top-strip')
    if(!ed||!top)return false
    const a=ed.getBoundingClientRect(),b=top.getBoundingClientRect(),padding=parseFloat(getComputedStyle(ed).paddingTop)
    return a.top+padding>=b.bottom+1&&a.top+padding+80<innerHeight-100
  })
  await shot34(p,'narrow-edit-dark');await button(p,'提交正文').click();await waitCount(p,1)
  const a=(await rows(p)).nodes[0];await p.setViewportSize({width:320,height:680});await idleFrame(p)
  const client=await context.newCDPSession(p);await client.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:5})
  const nr=await node(p,a.id).boundingBox();assert.ok(nr)
  const b=await rect(p),x=Math.round(Math.max(b.x+22,Math.min(b.x+b.width-90,nr.x+nr.width*.27))),y=Math.round(Math.max(b.y+110,Math.min(b.y+b.height*.61,nr.y+nr.height*.5)))
  const at=(id,x,y)=>({id,x,y,radiusX:4,radiusY:4,force:.8})
  const touch=async(type,touchPoints)=>{await client.send('Input.dispatchTouchEvent',{type,touchPoints});await idleFrame(p)}
  const before=await pose(p)
  await touch('touchStart',[at(1,x,y)]);await touch('touchMove',[at(1,x+24,y+15)])
  await touch('touchStart',[at(1,x+24,y+15),at(2,x+70,y+10)])
  await touch('touchMove',[at(1,x+13,y+25),at(2,x+103,y+10)]);const moved=await pose(p)
  await touch('touchEnd',[]);await named(p).waitFor()
  assert.ok(moved.scale>before.scale);assert.deepEqual(dataOnly(await record(p,a.id)),dataOnly(a))
  await client.send('Emulation.setTouchEmulationEnabled',{enabled:false});await client.detach()
  await p.setViewportSize({width:1440,height:900});await idleFrame(p);await button(p,'隐藏侧边栏').click();await idleFrame(p)
  samePose(await pose(p),moved,1)
})

test('重叠命中透明描边内可穿透，边可选，置底与触发撤销失败不推进历史',{timeout:80000},async t=>{
  const {page:p}=await profile(t,1440,false);await start(p);await create(p,'命中与历史')
  const under=await textAt(p,'便签','下层内容',-120,-110,1)
  await clickWorld(p,-400,230);await selected(p).waitFor({state:'hidden'})
  await tool(p,'形状').click();await button(p,'矩形').click()
  await dragWorld(p,{x:under.x-10,y:under.y-10},{x:under.x+under.width+10,y:under.y+under.height+10});await waitCount(p,2)
  const over=(await rows(p)).nodes.find(n=>n.kind==='shape')
  await clickWorld(p,over.x+over.width/2,over.y+over.height/2)
  assert.equal(await selected(p).getAttribute('data-selection-id'),under.id)
  await clickWorld(p,over.x+over.width*.65,over.y+1);assert.equal(await selected(p).getAttribute('data-selection-id'),over.id)
  await menu(p,'置底');await named(p).waitFor()
  const order=(await rows(p)).nodes.sort((a,b)=>a.z-b.z);assert.equal(order[0].id,over.id)
  await quotaFault(p,'boards',true);await button(p,'撤销').click();await button(p,'重试保存').waitFor()
  assert.equal((await rows(p)).nodes.sort((a,b)=>a.z-b.z)[0].id,over.id)
  await quotaFault(p,'boards',false);await button(p,'重试保存').click();await named(p).waitFor()
  const again=(await rows(p)).nodes.sort((a,b)=>a.z-b.z);assert.equal(again[0].id,under.id)
  assert.ok(await button(p,'重做').isEnabled())
})

test('图片预览处理期间禁止切板和通知外导航；松开合成解码屏障只写原板一次',{timeout:50000},async t=>{
  const {page:p}=await profile(t,1440,false);await start(p);await create(p,'目标原板')
  const f=await makeImages(p),id=(await rows(p)).boards[0].id
  await p.evaluate(()=>{
    const decode=window.createImageBitmap
    window.createImageBitmap=async(...args)=>{
      window.createImageBitmap=decode
      await new Promise(r=>{window.qaReleaseImageDecode=r})
      return decode(...args)
    }
  })
  await p.locator('[data-canvas-image-input]').setInputFiles(f.png)
  await p.waitForFunction(()=>typeof window.qaReleaseImageDecode==='function')
  try{
    await button(p,'返回画布列表').click();await surface(p).waitFor()
    await nav(p,'Tasks').click();await surface(p).waitFor()
    assert.equal((await rows(p)).nodes.length,0)
  }finally{await p.evaluate(()=>window.qaReleaseImageDecode())}
  await waitCount(p,1);await back(p);await create(p,'另一张空画板')
  assert.equal(await nodes(p).count(),0)
  const d=await rows(p);assert.equal(d.nodes.length,1);assert.equal(d.nodes[0].boardId,id)
  assert.equal(d.assets.length,1);assert.equal(d.assets[0].boardId,id)
})

test('长正文恢复稿明确待提交；保留 IME 草稿，刷新后可提交一次，取消新文字不留半对象',{timeout:80000},async t=>{
  const {page:p}=await profile(t,1440,false);await start(p);await create(p,'恢复文本')
  const initial=await textAt(p,'便签','旧评审意见',-160,-100,1)
  await node(p,initial.id).dblclick({position:{x:30,y:35}})
  const draft='多行草稿😀\n'+('资料核对'.repeat(300))
  await editor(p).fill(draft)
  await p.waitForFunction(id=>{const x=sessionStorage.getItem('orbit.canvas.draft.'+id);return !!x&&x.includes('多行草稿')},(await rows(p)).boards[0].id)
  assert.match(await p.locator('.canvas-save').innerText(),/正文待提交|草稿保存中/)
  assert.equal((await record(p,initial.id)).text,'旧评审意见')
  p.once('dialog',d=>d.accept());await p.reload()
  await editor(p).waitFor({timeout:45000})
  assert.equal(await editor(p).inputValue(),draft);await button(p,'提交正文').click();await editor(p).waitFor({state:'hidden'});await named(p).waitFor()
  const updated=await record(p,initial.id);assert.equal(updated.text,draft);assert.ok(updated.height>initial.height)
  assert.equal((await rows(p)).nodes.length,1)
})
