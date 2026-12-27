import assert from 'node:assert/strict'
import { test } from 'node:test'
import { profile } from './browserProfile.mjs'
import { start,create,back,open,card,nav,readRows,rect,pose,near,samePose,drag,button,surface,nameField,named,idleFrame,enableViewFault,shot } from './canvasBrowserHelpers.mjs'

test('画布工作台：同名分板、视角不扰乱排序、任务往返、刷新与关闭再打开',async t=>{
  const {page:p,tab}=await profile(t,1440,false)
  await p.emulateMedia({colorScheme:'light',reducedMotion:'reduce'});await start(p);await shot(p,'33-home-empty')
  await create(p,'卡车造型研究');let [a]=(await readRows(p)).boards;await back(p)
  await create(p,'卡车造型研究');const b=(await readRows(p)).boards.find(x=>x.id!==a.id)
  assert.ok(b&&a.id!==b.id);await back(p)
  // The toolbar mounts before the asynchronous Dexie list snapshot.
  await card(p,b.id).waitFor()
  assert.equal(await p.locator('article[data-board-id]').count(),2)
  const ids=()=>p.locator('article[data-board-id]').evaluateAll(cards=>cards.map(x=>x.dataset.boardId))
  assert.deepEqual(await ids(),[b.id,a.id]);await open(p,a.id)
  await button(p,'平移工具').click();await drag(p,-100,60);await button(p,'放大').click();const original=await pose(p);assert.ok(original.scale>1)
  await nav(p,'Tasks').click();await p.locator('.task-heading').waitFor();await nav(p,'Canvas').click()
  await surface(p).waitFor();samePose(await pose(p),original)
  await p.reload();await surface(p).waitFor({timeout:45000});samePose(await pose(p),original);await back(p)
  await card(p,b.id).waitFor()
  assert.deepEqual(await ids(),[b.id,a.id])
  assert.equal((await readRows(p)).boards.find(x=>x.id===a.id).updatedAt,a.updatedAt)
  await button(card(p,b.id),'更多操作').click();await p.getByRole('menuitem',{name:'重命名',exact:true}).click();const field=nameField(p);await field.fill('车身比例备选');await field.press('Enter')
  await card(p,b.id).getByText('车身比例备选',{exact:true}).first().waitFor();await shot(p,'33-home-boards')
  await open(p,b.id);samePose(await pose(p),{cx:0,cy:0,scale:1});await back(p)
  // A fresh tab has no active-board preference; persisted data survives closing all app pages.
  await p.close();const q=await tab({enterApp:false});await start(q);await open(q,a.id)
  samePose(await pose(q),original);assert.equal((await readRows(q)).boards.length,2)
})
test('双页改名冲突保留输入，旧页面离开不覆盖近期交互',async t=>{
  const {page:a,tab}=await profile(t,1280,false);await start(a);await create(a,'课程研究')
  const id=(await readRows(a)).boards[0].id,b=await tab({enterApp:false});await start(b);await open(b,id)
  for(const [p,title] of [[a,'设计课研究'],[b,'材料课研究']]){
    await button(p,'重命名画布').click();await nameField(p).fill(title)
  }
  await nameField(a).press('Enter');await nameField(a).waitFor({state:'hidden'});await named(a).waitFor()
  await nameField(b).press('Enter');await b.getByText(/已.*修改|名称冲突|其他.*更新|版本冲突/).first().waitFor()
  assert.equal(await nameField(b).inputValue(),'材料课研究')
  assert.equal((await readRows(b)).boards[0].title,'设计课研究')
  await button(b,'另存为新画布').click();await nameField(b).waitFor({state:'hidden'})
  assert.deepEqual((await readRows(b)).boards.map(x=>x.title).sort(),['材料课研究','设计课研究'].sort())
  await drag(b,80,-60,'middle');const latest=await pose(b);await back(b)
  await a.close();await open(b,id);samePose(await pose(b),latest)
})
test('视口：指针锚点与 CSS 世界标记对齐、反向滚轮缩放不漂移；缩放边界和侧栏改变',async t=>{
  const {page:p}=await profile(t,1440,false);await start(p);await create(p,'坐标验收')
  await drag(p,-100,75,'middle');await p.keyboard.down('Space');await drag(p,45,-38);await p.keyboard.up('Space')
  let v=await pose(p);near(v.cx,55,1);near(v.cy,-37,1)
  const r=await rect(p),x=Math.floor(r.x+r.width*.40),y=Math.floor(r.y+r.height*.58)
  const world={x:v.cx+(x-r.x-r.width/2)/v.scale,y:v.cy+(y-r.y-r.height/2)/v.scale}
  await p.locator('.canvas-world').evaluate((e,q)=>{
    const probe=document.createElement('i');probe.id='qa-world-marker';Object.assign(probe.style,{position:'absolute',left:q.x+'px',top:q.y+'px',width:'1px',height:'1px',pointerEvents:'none'});e.append(probe)
  },world)
  await p.mouse.move(x,y)
  for(const dy of [-120,-120,120,120,-120]){
    await p.mouse.wheel(0,dy);await idleFrame(p)
    const m=await p.locator('#qa-world-marker').boundingBox();near(m.x,x,1);near(m.y,y,1)
    const originPhase=await surface(p).evaluate(el=>{
      const style=getComputedStyle(el),mx=new DOMMatrixReadOnly(getComputedStyle(el.querySelector('.canvas-world')).transform)
      const space=parseFloat(style.backgroundSize),pos=style.backgroundPosition.split(/\s+/).map(parseFloat)
      return pos.map((v,i)=>{const cycles=((i?mx.f:mx.e)-(v+space/2))/space;return Math.abs(cycles-Math.round(cycles))*space})
    })
    assert.ok(originPhase.every(n=>n<=1),'点阵相位应与世界零点对齐：'+originPhase)
  }
  v=await pose(p);assert.ok(v.scale>1);await button(p,'隐藏侧边栏').click();await button(p,'显示侧边栏').waitFor()
  await p.waitForFunction(w=>document.querySelector('.canvas-surface').clientWidth>w+100,r.width)
  // Wait for the shell's optional width transition and the matching ResizeObserver pass.
  await p.getByRole('navigation',{name:'主导航'}).first().waitFor({state:'hidden'})
  await p.waitForFunction(({cx,cy})=>{const s=document.querySelector('.canvas-surface'),m=new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.canvas-world')).transform);return Math.abs((s.clientWidth/2-m.e)/m.a-cx)<.2&&Math.abs((s.clientHeight/2-m.f)/m.d-cy)<.2},v)
  samePose(await pose(p),v,.25);await button(p,'恢复 100% 缩放').click()
  samePose(await pose(p),{...v,scale:1},.25)
  for(const [label,limit] of [['缩小',.1],['放大',4]]){
    await button(p,label).click()
    await button(p,label).evaluate(async el=>{
      for(let i=0;i<36&&!el.disabled;i++){el.click();await new Promise(requestAnimationFrame)}
    })
    near((await pose(p)).scale,limit,.0001);assert.ok(await button(p,label).isDisabled())
  }
  await button(p,'回到原点').click();samePose(await pose(p),{cx:0,cy:0,scale:1})
})
test('模拟触控：单指→双指移动并捏合→单指无跳变；取消、失焦和编辑标题时不误拖',async t=>{
  const {page:p,context}=await profile(t,320,false);await p.setViewportSize({width:320,height:680})
  await p.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'});await start(p);await create(p,'卡车造型研究')
  await button(p,'关闭操作提示').click();assert.equal(await button(p,'操作提示').getAttribute('aria-expanded'),'false')
  const cdp=await context.newCDPSession(p)
  await cdp.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:5})
  t.after(()=>cdp.detach().catch(()=>{}));const b=await rect(p)
  const x=Math.round(b.x+b.width*.35),y=Math.round(b.y+b.height*.49)
  const at=(id,x,y)=>({id,x,y,radiusX:5,radiusY:5,force:.8})
  const touch=async(type,points)=>{await cdp.send('Input.dispatchTouchEvent',{type,touchPoints:points});await idleFrame(p)}
  await surface(p).evaluate(el=>{window.qaTouchIds=[];el.addEventListener('pointerdown',e=>{if(e.pointerType==='touch')window.qaTouchIds.push(e.pointerId)})})
  let one=at(1,x,y),two=at(2,x+66,y)
  await touch('touchStart',[one]);one=at(1,x+23,y+16);await touch('touchMove',[one])
  const pan=await pose(p);near(pan.cx,-23,1);near(pan.cy,-16,1)
  await touch('touchStart',[one,two]);samePose(await pose(p),pan,1)
  two=at(2,x+110,y+6);await touch('touchMove',[one,two]);const pinch=await pose(p);assert.ok(pinch.scale>pan.scale*1.3)
  // CDP touchEnd releases all contacts; omitting one from touchMove does not lift
  // it. Send that individual pointerup to its actual captured surface, keeping
  // the other contact live in Chromium. The remaining moves are still CDP input.
  await surface(p).evaluate((el,q)=>{
    const pointerId=window.qaTouchIds[1]
    if(!el.hasPointerCapture(pointerId))throw Error('second touch not captured')
    el.dispatchEvent(new PointerEvent('pointerup',{pointerId,pointerType:'touch',clientX:q.x,clientY:q.y,bubbles:true}))
  },two)
  const solo=await pose(p);samePose(solo,pinch,1)
  one=at(1,one.x+12,one.y+8);await touch('touchMove',[one,two]);const continued=await pose(p)
  near(continued.cx,solo.cx-12/solo.scale,1);near(continued.cy,solo.cy-8/solo.scale,1)
  await touch('touchCancel',[]);await cdp.send('Emulation.setTouchEmulationEnabled',{enabled:false});await button(p,'回到原点').click();await surface(p).focus()
  await p.keyboard.press('ArrowRight');const k=await pose(p);assert.notEqual(k.cx,0)
  await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x+8,y+8)
  await p.keyboard.press('Escape');const cancelled=await pose(p)
  await p.mouse.move(x+50,y+30);await p.mouse.up();samePose(await pose(p),cancelled,1)
  await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x+5,y+5)
  await p.evaluate(()=>window.dispatchEvent(new Event('blur')));const blurred=await pose(p)
  await p.mouse.move(x+40,y+30);await p.mouse.up();samePose(await pose(p),blurred,1)
  await button(p,'重命名画布').click();await nameField(p).press('ArrowLeft');samePose(await pose(p),blurred,1)
  await nameField(p).press('Escape');await button(p,'打开导航').click()
  const drawer=p.getByRole('dialog',{name:'移动导航',exact:true});await drawer.waitFor();await p.keyboard.press('Escape')
  await drawer.waitFor({state:'hidden'});samePose(await pose(p),blurred,1)
  const fits=await p.evaluate(()=>({w:document.documentElement.scrollWidth,h:document.documentElement.scrollHeight,i:[innerWidth,innerHeight]}))
  assert.ok(fits.w<=fits.i[0]+1&&fits.h<=fits.i[1]+1,JSON.stringify(fits))
  assert.equal(await p.locator('html').getAttribute('data-theme'),'dark');await button(p,'放大').click();await named(p).waitFor()
  const zoomed=await pose(p);await shot(p,'33-editor-narrow-dark')
  await p.emulateMedia({colorScheme:'light'});await p.waitForFunction(()=>document.documentElement.dataset.theme==='light')
  await p.setViewportSize({width:1440,height:900});await idleFrame(p);samePose(await pose(p),zoomed,1)
  await button(p,'回到原点').click();await named(p).waitFor();await button(p,'操作提示').click();await button(p,'关闭操作提示').waitFor();await shot(p,'33-editor-light')
})

test('存储故障保留实际视角、阻止意外退出；点击重试只保存当前草稿',async t=>{
  const {page:p}=await profile(t,1440,false);await start(p);await create(p,'本地存储试验')
  await enableViewFault(p,true);await drag(p,128,-49,'middle');const draft=await pose(p)
  await button(p,'重试保存').waitFor();await shot(p,'33-view-retry')
  const before=(await readRows(p)).views[0];assert.ok(!before||before.cx!==draft.cx)
  p.on('dialog',d=>d.dismiss());await nav(p,'Tasks').click();await surface(p).waitFor();samePose(await pose(p),draft)
  await enableViewFault(p,false);await button(p,'重试保存').click();await named(p).waitFor()
  await nav(p,'Tasks').click();await p.locator('.task-heading').waitFor()
  await nav(p,'Canvas').click();await surface(p).waitFor();samePose(await pose(p),draft)
})
test('完全重启隔离的 Chromium 持久档案后，每个画布恢复原位；损坏视角只复位本板',async t=>{
  const {mkdtemp,rm}=await import('node:fs/promises'),{tmpdir}=await import('node:os'),{join}=await import('node:path')
  const dir=await mkdtemp(join(tmpdir(),'orbit-canvas-profile-')),contexts=[]
  t.after(async()=>{for(const c of contexts)await c.close();await rm(dir,{recursive:true,force:true})})
  const first=await profile(t,1100,false,dir),p=first.page;contexts.push(first.context);await start(p);await create(p,'重启样本 A')
  const id=(await readRows(p)).boards[0].id
  await drag(p,-83,35,'middle');const a=await pose(p);await named(p).waitFor();await back(p)
  await create(p,'重启样本 B');const id2=(await readRows(p)).boards.find(b=>b.id!==id).id
  await drag(p,20,70,'middle');const b=await pose(p);await named(p).waitFor();await back(p)
  await first.context.close()
  const second=await profile(t,1100,false,dir),q=second.page;contexts.push(second.context);await start(q);await open(q,id);samePose(await pose(q),a);await back(q)
  await open(q,id2);samePose(await pose(q),b);await back(q)
  await q.evaluate(async key=>{
    const req=q=>new Promise((r,j)=>{q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error)})
    const db=await req(indexedDB.open('orbit.canvas'));try{
      const s=db.transaction('views','readwrite').objectStore('views'),row=await req(s.get(key))
      const done=new Promise((r,j)=>{s.transaction.oncomplete=r;s.transaction.onerror=j});s.put({...row,cx:NaN});await done
    }finally{db.close()}
  },id)
  await open(q,id);samePose(await pose(q),{cx:0,cy:0,scale:1})
  await q.getByText(/视角记录异常/).first().waitFor()
  const saved=await readRows(q);assert.equal(saved.boards.length,2);samePose(saved.views.find(v=>v.boardId===id2),b)
  assert.ok(Number.isNaN(saved.views.find(v=>v.boardId===id).cx),'viewing is not implicit repair')
})
test('旧标签阻塞升级：真实首次入口提示重试，释放锁不会补做未授权的新建',async t=>{
  const {page:p,tab}=await profile(t,1100,false),owner=await tab({enterApp:false})
  const {fixturePage}=await import('./reminderFixture.mjs')
  await fixturePage(owner)
  await owner.evaluate(()=>new Promise((resolve,reject)=>{
    const r=indexedDB.open('orbit.canvas',10);r.onerror=()=>reject(r.error)
    // Simulated old-format test DB, not a user's records.
    r.onupgradeneeded=()=>{const d=r.result;d.createObjectStore('boards',{keyPath:'id'}).createIndex('updatedAt','updatedAt');d.createObjectStore('views',{keyPath:'boardId'})}
    r.onsuccess=()=>{window.qaOldCanvas=r.result;window.qaOldCanvas.onversionchange=()=>{};resolve()}
  }))
  await start(p);await p.getByRole('alert').filter({hasText:/旧页面阻塞/}).waitFor()
  assert.ok(!await button(p,'新建画布').first().isEnabled())
  await owner.evaluate(()=>window.qaOldCanvas.close())
  // Wait on an independent readonly open, queued behind the native upgrade request.
  await owner.evaluate(()=>new Promise((r,j)=>{const q=indexedDB.open('orbit.canvas');q.onsuccess=()=>{q.result.close();r()};q.onerror=()=>j(q.error)}))
  await button(p,'重试').click();await p.locator('.canvas-empty').waitFor();assert.equal((await readRows(p)).boards.length,0)
  await create(p,'阻塞解除后的新画布');assert.equal((await readRows(p)).boards.length,1)
})
test('A 读取未结束时返回列表并打开 B：迟到的 A 不能替换编辑器',async t=>{
  const {page:p,tab}=await profile(t,1200,false);await start(p);await create(p,'切换样本甲');await back(p)
  await create(p,'切换样本乙');await back(p);const {boards}=await readRows(p)
  const a=boards.find(x=>x.title==='切换样本甲'),b=boards.find(x=>x.title==='切换样本乙')
  const holder=await tab({enterApp:false}),{fixturePage}=await import('./reminderFixture.mjs');await fixturePage(holder)
  await holder.evaluate(()=>new Promise((resolve,reject)=>{
    const q=indexedDB.open('orbit.canvas');q.onerror=()=>reject(q.error);q.onsuccess=()=>{
      const db=q.result,tx=db.transaction('views','readwrite'),end=performance.now()+20000
      const s=tx.objectStore('views');let keep=true;window.qaRelease=()=>{keep=false}
      tx.oncomplete=()=>db.close();tx.onabort=()=>db.close()
      function wait(){const r=s.count();r.onsuccess=()=>{resolve();if(keep&&performance.now()<end)wait()}}wait()
    }
  }))
  await p.evaluate(()=>{const seen=window.qaSeenBoards=[];new MutationObserver(()=>{
    const id=document.querySelector('.canvas-editor')?.dataset.boardId;if(id&&seen.at(-1)!==id)seen.push(id)
  }).observe(document.querySelector('main'),{subtree:true,childList:true})})
  try {
    await button(card(p,a.id),'打开').click();await p.getByText('正在打开画布…',{exact:true}).waitFor()
    await button(p,'返回画布列表').click()
    await button(card(p,b.id),'打开').click();await p.getByText('正在打开画布…',{exact:true}).waitFor()
  }finally{await holder.evaluate(()=>window.qaRelease())}
  await surface(p).waitFor();assert.equal(await p.locator('.canvas-editor').getAttribute('data-board-id'),b.id)
  assert.deepEqual(await p.evaluate(()=>window.qaSeenBoards),[b.id])
})
