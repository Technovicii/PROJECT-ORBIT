// Independent acceptance: operate the real offline production UI, inspect native IndexedDB
// rather than calling the product's selection/move/undo implementation to verify itself.
import assert from 'node:assert/strict'
import test from 'node:test'
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {profile,origin} from './bookmarkUiProfile.mjs'

const btn=(p,name)=>p.getByRole('button',{name,exact:true}),dialog=(p,name)=>p.getByRole('dialog',{name,exact:true})
const pick=(p,name)=>p.getByRole('checkbox',{name:'选择 '+name,exact:true})
const names=['高等数学讲义','结构设计手册','开源课程索引','工程制图规范','图书馆检索','校务日历','校园新闻','竞赛公告']
const group=['课程资源','设计参考','校园入口']
const chosen=names.slice(0,5)
const count=(p,n)=>p.getByText('已选 '+n+' 项',{exact:true}).first().waitFor()
async function enter(p){await p.goto(origin);await p.locator('.module-card[data-module=bookmarks]').click();await btn(p,'收藏中心更多').waitFor()}
function fixture(n=8,cover){
  const folders=group.map((name,i)=>({key:'dir'+i,name,parent:null}))
  return JSON.stringify({format:'orbit.bookmarks',version:1,folders,bookmarks:Array.from({length:n},(_,i)=>({folder:i%4===3?null:'dir'+(i%4),title:names[i]??'合成目录资源 '+String(i).padStart(3,'0'),url:'https://demo-'+i+'.example.org/catalog',tags:i<5?['资料',...(i%2?['设计']:[])]:['校园'],note:'独立验收 · 本地合成资料 '+(i+1),...(i===0?{pin:0}:{}),...(cover&&(i===0||i===7)?{cover:{mime:'image/png',data:cover}}:{}),createdAt:10000-i}))})
}
async function upload(p,n){
  // Two independently owned copies, one selected and one unselected. Preserve the original bytes and row IDs.
  const cover=n===8?await p.evaluate(()=>{const c=document.createElement('canvas');c.width=64;c.height=32;const ctx=c.getContext('2d');ctx.fillStyle='#147d82';ctx.fillRect(0,0,64,32);ctx.fillStyle='#8ddcc3';ctx.fillRect(8,6,21,20);return c.toDataURL('image/png').split(',')[1]}):undefined
  await btn(p,'导入浏览器书签').click();const d=dialog(p,'导入浏览器书签');await d.getByLabel('选择书签文件',{exact:true}).setInputFiles({name:'合成收藏.json',mimeType:'application/json',buffer:Buffer.from(fixture(n,cover))});await btn(d,'确认导入并跳过重复项').click();await d.getByText(new RegExp('已新增 '+n+' 条收藏')).waitFor();await btn(d,'关闭面板').click()}
async function contents(p){
  return p.evaluate(async()=>{
    const get=r=>new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)})
    const db=await get(indexedDB.open('orbit.bookmarks')),tx=db.transaction(['bookmarks','folders','tags','imageBlobs'])
    const [rows,folders,tags,images]=await Promise.all(['bookmarks','folders','tags','imageBlobs'].map(n=>get(tx.objectStore(n).getAll())));db.close()
    const fm=new Map(folders.map(f=>[f.id,f.name])),tm=new Map(tags.map(t=>[t.id,t.name]))
    return {folders:folders.map(f=>f.name).sort(),sites:Object.fromEntries(rows.map(b=>[b.title,{url:b.url,folder:fm.get(b.folderId)??null,tags:b.tagIds.map(id=>tm.get(id)),note:b.note,pin:b.pinnedOrder,deleted:b.deletedAt,cover:b.coverId??null,id:b.id}])),bytes:await Promise.all(images.map(async x=>[x.id,x.ownerId,Array.from(new Uint8Array(await x.blob.arrayBuffer()))]))}
  })
}
const evidence=process.env.ORBIT_BOOKMARKS_V2_EVIDENCE
async function shot(p,id){if(!evidence)return;await mkdir(evidence,{recursive:true});await p.evaluate(()=>document.fonts.ready);await p.screenshot({path:join(evidence,id+'.png'),animations:'disabled'})}
async function record(p,t){
  if(!evidence)return async()=>{}
  const dir=join(evidence,'frames');await mkdir(dir,{recursive:true});const cdp=await p.context().newCDPSession(p),frames=[],writes=[];let stopped=false
  cdp.on('Page.screencastFrame',e=>{if(stopped)return;void cdp.send('Page.screencastFrameAck',{sessionId:e.sessionId}).catch(()=>{});const name='frame-'+String(frames.length).padStart(5,'0')+'.jpg';frames.push([name,e.metadata.timestamp]);writes.push(writeFile(join(dir,name),Buffer.from(e.data,'base64')))})
  await cdp.send('Page.startScreencast',{format:'jpeg',quality:82,everyNthFrame:1});const stop=async()=>{if(stopped)return;stopped=true;await cdp.send('Page.stopScreencast').catch(()=>{});await Promise.all(writes);await writeFile(join(dir,'frames.json'),JSON.stringify(frames));await cdp.detach().catch(()=>{})};t.after(stop);return stop
}
const shown=p=>p.locator('.bm-results>li')
async function selectFive(p){await btn(p,'批量处理').click();for(const title of chosen){const x=pick(p,title);if(title===chosen[0]){await x.focus();await x.press('Space')}else await x.click()}await count(p,5)}
const sameUnchosen=(a,b)=>{for(const k of names.slice(5))assert.deepEqual(a.sites[k],b.sites[k],k)}
const fit=async p=>{const geom=await p.evaluate(()=>[document.documentElement.scrollWidth,innerWidth,document.querySelector('main').scrollWidth,document.querySelector('main').clientWidth]);assert.ok(geom[0]<=geom[1]+1&&geom[2]<=geom[3]+1,'No horizontal viewport overflow: '+geom)}
test('#64 独立五站验收：跨目录移动、真实目标成员与撤销、三态增减标签、刷新、双主题与窄屏',async t=>{
  const {page:p,context}=await profile(t);await p.emulateMedia({colorScheme:'light',reducedMotion:'reduce'});await enter(p);await upload(p,8)
  const before=await contents(p);assert.equal(before.bytes.length,2);assert.ok(before.bytes.every(row=>row[2].length>50));assert.equal(Object.keys(before.sites).length,8);assert.equal(new Set(chosen.map(k=>before.sites[k].folder)).size,4)
  const stop=await record(p,t);await selectFive(p)
  assert.equal(await p.getByRole('checkbox',{name:'快捷选择 '+chosen[0]}).getAttribute('aria-checked'),'true');await btn(p,'移动到').click()
  const m=dialog(p,'移动到文件夹');await btn(m,'就地新建文件夹').click();await m.getByLabel('新文件夹名称').fill('学习网站')
  assert.match(await m.innerText(),/实际移动 5 项 · 已在目标中 0 项/);await btn(m,'移动 5 个网站').click();await p.getByText('已将 5 个网站移至学习网站',{exact:true}).waitFor()
  await btn(p,'查看文件夹').click();await p.getByRole('heading',{name:'学习网站',exact:true}).waitFor()
  const moved=await contents(p);assert.equal(await shown(p).count(),5);assert.deepEqual(new Set(await shown(p).locator('.bm-card-title a').allTextContents()),new Set(chosen))
  for(const k of chosen)assert.deepEqual(moved.sites[k],{...before.sites[k],folder:'学习网站'});sameUnchosen(moved,before);assert.deepEqual(moved.bytes,before.bytes)
  await shot(p,'01-五站已移入学习网站');await btn(p,'撤销').click();await p.getByText(/已撤销整理，恢复 5 个网站/).waitFor()
  await enter(p);await btn(p,'批量处理').waitFor();assert.deepEqual(await contents(p),before);await stop()
  await selectFive(p);await btn(p,'标签').click();const d=dialog(p,'批量标签')
  for(const [name,state] of [['资料','true'],['设计','mixed'],['校园','false']])assert.equal(await d.getByRole('checkbox',{name,exact:true}).getAttribute('aria-checked'),state)
  await shot(p,'02-标签的三种选中状态');await d.getByLabel('添加多个标签').fill('学习、待整理');await btn(d,'应用标签更改').click();await p.getByText(/已更新 5 个网站的标签/).waitFor()
  const added=await contents(p);sameUnchosen(added,before);for(const k of chosen){assert.deepEqual(new Set(added.sites[k].tags),new Set([...before.sites[k].tags,'学习','待整理']));assert.equal(added.sites[k].folder,before.sites[k].folder)}
  await selectFive(p);await btn(p,'标签').click();for(const name of ['资料','待整理'])await d.getByRole('checkbox',{name,exact:true}).click();await btn(d,'应用标签更改').click();await d.waitFor({state:'hidden'})
  await enter(p);const removed=await contents(p);sameUnchosen(removed,before);for(const k of chosen)assert.deepEqual(new Set(removed.sites[k].tags),new Set(added.sites[k].tags.filter(t=>!['资料','待整理'].includes(t))))
  await btn(p,'导航模式').click();await p.locator('.bm-navgroups').waitFor();await shot(p,'03-导航视图');await enter(p);await p.locator('.bm-navgroups').waitFor()
  await selectFive(p);await p.setViewportSize({width:900,height:800});await btn(p,'收起收藏目录').waitFor();await p.setViewportSize({width:899,height:800});await btn(p,'打开收藏目录').waitFor()
  await p.setViewportSize({width:320,height:720});await p.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'});await btn(p,'移动到').scrollIntoViewIfNeeded();await fit(p)
  const bar=p.getByRole('region',{name:'批量操作'});for(const n of ['移动到','标签','更多'])assert.equal(await btn(bar,n).isVisible(),true)
  await shot(p,'04-320px窄屏批量栏');assert.equal(context.pages().length,1)
})
test('#64 独立跨页快照：置顶重复只算一次，换布局保留，新增记录不混入，外部编辑阻止整批变化',async t=>{
  const {page:p,tab}=await profile(t);await enter(p);await upload(p,84);await btn(p,'批量处理').click()
  // DOM content click + Shift and keyboard selection. No selected row exposes an external href.
  await shown(p).nth(0).locator('strong').click();await shown(p).nth(2).locator('strong').click({modifiers:['Shift']});await count(p,3)
  assert.equal(await shown(p).locator('a[href]').count(),0);await btn(p,'选择本页').click();await count(p,36);await btn(p,'下一页').click()
  await p.getByText('第 2 / 3 页',{exact:true}).waitFor();await btn(p,'选择本页').click();await count(p,72)
  await btn(p,'选择全部匹配 84 项').click();await count(p,84);await btn(p,'导航模式').click();await p.locator('.bm-navgroups').waitFor();await count(p,84);await p.getByText('第 2 / 3 页',{exact:true}).waitFor();assert.equal(await btn(p,'导航模式').evaluate(b=>b===document.activeElement),true)
  await btn(p,'核对所选').click();const review=dialog(p,'核对已选网站');await btn(review,'下一组').click();const exclude=await review.locator('li').first().locator('strong').innerText();await btn(review,'移除').first().click();await p.keyboard.press('Escape');await count(p,83)
  const p2=await tab();await enter(p2);await btn(p2,'添加收藏').click();const add=dialog(p2,'添加收藏');await add.getByLabel('网址',{exact:true}).fill('https://later.example.org/new');await add.getByLabel('标题',{exact:true}).fill('选择之后加入');await btn(add,'保存收藏').click();await add.waitFor({state:'hidden'})
  await btn(p,'选择全部匹配 85 项').waitFor();await count(p,83)
  p.once('dialog',d=>d.dismiss());await btn(p,'未分类').click();await count(p,83)
  await btn(p,'标签').click();const tags=dialog(p,'批量标签');await tags.getByLabel('添加多个标签').fill('精确范围');await btn(tags,'应用标签更改').click();await tags.waitFor({state:'hidden'})
  const snap=await contents(p);assert.deepEqual(Object.keys(snap.sites).filter(k=>!snap.sites[k].tags.includes('精确范围')).sort(),[exclude,'选择之后加入'].sort())
  await btn(p,'卡片视图').click();await btn(p,'批量处理').click();await btn(p,'选择全部匹配 85 项').click();await btn(p,'移动到').click();const m=dialog(p,'移动到文件夹');await btn(m,'就地新建文件夹').click();await m.getByLabel('新文件夹名称').fill('冲突时不得创建')
  await p2.getByLabel('搜索收藏',{exact:true}).fill('选择之后加入');await btn(p2,'更多操作：选择之后加入').click();await btn(dialog(p2,'收藏操作'),'编辑收藏').click();const edit=dialog(p2,'编辑收藏')
  await edit.getByLabel('标题',{exact:true}).fill('二号页的最新编辑');await btn(edit,'保存收藏').click();await edit.waitFor({state:'hidden'});const pre=await contents(p2)
  await btn(m,'移动 85 个网站').click();await m.getByRole('alert').waitFor();assert.deepEqual(await contents(p),pre);await btn(m,'取消').click();await count(p,85)
  p.once('dialog',d=>d.accept());await btn(p,'未分类').click();await p.getByRole('heading',{name:'未分类',exact:true}).waitFor();assert.equal(await p.getByRole('region',{name:'批量操作'}).count(),0)
})
test('#64 独立迁移与复查入口：三套真实向导、状态隔离、打开面板不检查不删除且无外联',async t=>{
  const {page:p}=await profile(t);await enter(p);await upload(p,8);const base=await contents(p)
  await btn(p,'收藏中心更多').click();await btn(dialog(p,'收藏中心更多'),'导入浏览器书签').click();const d=dialog(p,'导入浏览器书签')
  for(const [n,text] of [['Chrome','chrome://bookmarks'],['Firefox','资料库窗口'],['Edge','edge://favorites']]){await btn(d,n).click();assert.ok((await d.innerText()).includes(text))}
  await shot(p,'05-浏览器书签导入向导');await btn(d,'关闭面板').click()
  // Persist three *synthetic* historical results. Opening the review screen itself must make no requests.
  await p.evaluate(async titles=>{
    const get=r=>new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)})
    const db=await get(indexedDB.open('orbit.bookmarks')),tx=db.transaction('bookmarks','readwrite'),done=new Promise((yes,no)=>{tx.oncomplete=yes;tx.onabort=tx.onerror=()=>no(tx.error)}),table=tx.objectStore('bookmarks'),rows=await get(table.getAll())
    for(const [i,status] of ['missing','restricted','unknown'].entries()){const row=rows.find(r=>r.title===titles[i]);await get(table.put({...row,check:{status,checkedAt:Date.now()-95000,reason:['合成检查：404，建议人工复查','合成检查：访问受限，不判定失效','合成检查：无法确认跨域响应'][i]}}))}
    await done;db.close()
  },names);await enter(p)
  await btn(p,'收藏中心更多').click();await btn(dialog(p,'收藏中心更多'),'链接检查').click();const panel=dialog(p,'链接检查 · 待复查')
  const state=panel.getByRole('combobox',{name:/检查状态/});for(const [status,title] of [['missing',names[0]],['restricted',names[1]],['unknown',names[2]]]){await state.selectOption(status);await panel.getByText(title,{exact:true}).waitFor();assert.equal(await panel.locator('article').count(),1)}
  await state.selectOption('unchecked');assert.equal(await panel.locator('article').count(),5);await state.selectOption('all');assert.equal(await panel.locator('article').count(),8)
  await shot(p,'06-链接检查待复查');await btn(panel,'关闭面板').click();assert.deepEqual(await contents(p),base)
})
