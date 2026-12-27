// Real UI, synthetic disposable records only. All external network blocked by profile.
import assert from 'node:assert/strict'
import test,{before} from 'node:test'
import {mkdir} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {build} from 'vite'
import {profile,origin} from './bookmarkUiProfile.mjs'

const btn=(p,name)=>p.getByRole('button',{name,exact:true}),dlg=(p,name)=>p.getByRole('dialog',{name,exact:true})
const menu=async(p,name)=>{await btn(p,'收藏中心更多').click();await btn(dlg(p,'收藏中心更多'),name).click()}
let js
before(async()=>{const b=await build({logLevel:'error',configFile:false,build:{write:false,lib:{entry:resolve('tests/bookmarkTransferHarness.mjs'),name:'qa',formats:['iife']}}});js=(Array.isArray(b)?b[0]:b).output.find(o=>o.type==='chunk').code})
async function start(t,width){const {page:p}=await profile(t,width);await p.goto(origin);await p.locator('.module-card[data-module=bookmarks]').click();await btn(p,'收藏中心更多').waitFor();await p.addScriptTag({content:js});return p}
async function shot(p,file){const dir=process.env.ORBIT_BOOKMARKS_SCREENSHOTS;if(dir){await mkdir(dir,{recursive:true});await p.screenshot({path:join(dir,'64-'+file+'.png'),animations:'disabled'})}}
async function snap(p){return p.evaluate(()=>window.bookmarkTransferQA.repo.readSnapshot())}
const html=(label,url)=>'<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<DL><p>\n<DT><H3>合成课程</H3>\n<DL><p>\n<DT><A HREF="'+url+'">'+label+'</A>\n</DL><p>\n</DL><p>'
test('Q: 三种桌面浏览器指南、不重复导入和仅选新增 ID，JSON 保留目录',async t=>{
  const p=await start(t);await menu(p,'导入浏览器书签');const d=dlg(p,'导入浏览器书签'),choose=d.getByLabel('选择书签文件')
  for(const browser of ['Edge','Chrome','Firefox']){
    await btn(d,browser).click();assert.equal(await btn(d,browser).getAttribute('aria-pressed'),'true')
    assert.ok(await d.getByRole('link',{name:'查看 '+browser+' 官方说明'}).count())
    const file={name:browser+'.html',mimeType:'text/html',buffer:Buffer.from(html(browser,'https://course.example.org/'+browser))}
    await choose.setInputFiles(file);await btn(d,'确认导入并跳过重复项').click();await d.getByText(/已新增 1 条收藏/).waitFor()
    await choose.setInputFiles(file);await d.getByText(/库内重复 1/).waitFor();await btn(d,'确认导入并跳过重复项').click();await d.getByText(/已新增 0 条收藏/).waitFor()
  }
  await shot(p,'三种浏览器迁移指南')
  const file={name:'备份.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({format:'orbit.bookmarks',version:1,folders:[{key:'lab',name:'合成实验',parent:null}],bookmarks:[{folder:'lab',title:'实验一',url:'https://course.example.org/new',tags:['合成'],note:''}]}))}
  await choose.setInputFiles(file);await btn(d,'确认导入并跳过重复项').click();await btn(d,'整理本次新增的 1 个网站').click();await d.waitFor({state:'hidden'})
  const s=await snap(p);assert.equal(s.bookmarks.length,4);assert.equal(s.folders.find(v=>v.name==='合成实验').id,s.bookmarks.find(b=>b.title==='实验一').folderId)
  await p.getByText('已选 1 项',{exact:true}).first().waitFor()
})
test('R: 实时逐行输出、明确跳过协议/批内/库内/回收冲突，多标签原子添加；草稿保留',async t=>{
  const p=await start(t,320)
  await p.evaluate(async()=>{const r=window.bookmarkTransferQA.repo;await r.saveBookmark({url:'https://learn.example.org/existing'});const b=await r.saveBookmark({url:'https://learn.example.org/trash'});await r.applyBulk([b],{kind:'trash'})})
  await btn(p,'添加收藏').click();let d=dlg(p,'添加收藏');await btn(d,'批量添加').click()
  const list='新资料\thttps://learn.example.org/one\n\nhttps://learn.example.org/existing\nhttps://learn.example.org/one\nhttps://learn.example.org/trash\nftp://bad.example.org/private\nlearn.example.org/two'
  await d.getByLabel('网址清单').fill(list);await d.getByText(/第 7 行/).waitFor()
  assert.match(await d.innerText(),/库内已有/);assert.match(await d.innerText(),/回收站冲突/);assert.match(await d.innerText(),/粘贴内容内重复/);assert.match(await d.innerText(),/HTTP\/HTTPS/)
  const save=btn(d,'添加 2 个网站');assert.equal(await save.isDisabled(),true)
  p.once('dialog',dialog=>dialog.dismiss());await btn(d,'单条添加').click();assert.equal(await d.getByLabel('网址清单').inputValue(),list)
  await d.getByLabel(/确认跳过以上 4 项/).check();await d.getByLabel(/统一标签/).fill('课程，合成');await save.click();await d.getByText(/已添加 2 个网站/).waitFor()
  const s=await snap(p);assert.equal(s.bookmarks.length,4);assert.equal(s.bookmarks.filter(b=>b.tagIds.length===2).length,2);assert.equal(s.bookmarks.filter(b=>b.deletedAt!==null).length,1)
})
test('S: 必须确认冲突字段；指定主项、保留原网址、合并与撤销恢复双方字段',async t=>{
  const p=await start(t)
  await p.evaluate(async()=>{const r=window.bookmarkTransferQA.repo;for(const k of ['a','b'])await r.saveBookmark({url:'https://example.org/Guide?course=20&utm_source='+k+'#A',title:'合成项目 '+k,note:'合成备注 '+k,tags:[k]})})
  await menu(p,'相似网址复核');const d=dlg(p,'相似网址人工复核');const save=btn(d,'确认合并这两条');await save.waitFor();assert.ok(await save.isDisabled())
  await btn(d,'交换主次记录').click();await d.getByLabel('标题冲突').selectOption('main');await d.getByLabel('备注冲突').selectOption('other');await d.getByLabel('标签冲突').selectOption('union')
  const original=await snap(p);await save.click();await btn(d,'撤销本次合并').waitFor();const s=await snap(p),active=s.bookmarks.find(b=>!b.deletedAt),other=s.bookmarks.find(b=>b.deletedAt)
  assert.ok(active&&other);assert.equal(active.note,other.note);assert.ok(active.url.includes('utm_source'));assert.equal(active.tagIds.length,2)
  await btn(d,'撤销本次合并').click();await d.getByText(/已撤销合并，两条原记录均已恢复/).waitFor();const after=await snap(p)
  const details=s=>s.bookmarks.map(({id,title,note,url,tagIds,deletedAt})=>({id,title,note,url,tagIds,deletedAt}));assert.deepEqual(details(after),details(original))
})
test('X: 状态筛选、离线与取消无误删、受限原因可见，手动复查不得产生后台请求',async t=>{
  const p=await start(t)
  await p.evaluate(async()=>{const r=window.bookmarkTransferQA.repo;for(const [name,status] of [['复核 A','missing'],['复核 B','restricted'],['复核 C',null]]){const b=await r.saveBookmark({title:name,url:'https://manual.example.org/'+name.at(-1)});if(status)await r.saveCheck(b.id,b.canonicalUrl,{status,checkedAt:Date.now(),reason:status==='missing'?'HEAD HTTP 410':'HEAD HTTP 403'},b.revision)}})
  await menu(p,'链接检查');const d=dlg(p,'链接检查 · 待复查');await d.getByText('复核 C').waitFor();await d.getByLabel('检查状态').selectOption('restricted');await d.getByText('复核 B').waitFor();assert.match(await d.innerText(),/HEAD HTTP 403/);await shot(p,'待复查视图')
  assert.equal(await d.getByRole('link',{name:'手动验证'}).getAttribute('rel'),'noopener noreferrer')
  await d.getByLabel('检查状态').selectOption('unchecked');await btn(d,'重新检查').click();const check=dlg(p,'检查收藏链接');await btn(check,'开始检查 1 项').click();await check.getByText(/检查完成/).waitFor();await btn(check,'关闭面板').click()
  await d.getByLabel('检查状态').selectOption('unknown');await d.getByText('复核 C').waitFor();assert.match(await d.innerText(),/离线|浏览器限制|未发起请求/);assert.ok((await snap(p)).bookmarks.every(b=>!b.deletedAt))
  // A delayed HEAD becomes abortable after the user starts it. Keep the previous result.
  await p.evaluate(()=>{window.abortLab={started:false,aborted:false};Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>true})
    const real=window.fetch.bind(window);window.fetch=(u,o)=>{if(new URL(u instanceof Request?u.url:String(u),location.href).origin===location.origin)return real(u,o)
      window.abortLab.started=true;return new Promise((_,reject)=>o.signal.addEventListener('abort',()=>{window.abortLab.aborted=true;reject(new DOMException('取消','AbortError'))},{once:true}))}})
  const before=(await snap(p)).bookmarks.find(b=>b.title==='复核 C').check;await btn(d,'重新检查').click();await btn(check,'开始检查 1 项').click()
  await p.waitForFunction(()=>window.abortLab.started);await btn(check,'取消检查').click();await p.waitForFunction(()=>window.abortLab.aborted)
  assert.deepEqual((await snap(p)).bookmarks.find(b=>b.title==='复核 C').check,before)
})
test('W: 逐站明确授权、同源缓存、恢复默认、失败后退避且不碰封面',async t=>{
  const p=await start(t)
  await p.evaluate(async()=>{const r=window.bookmarkTransferQA.repo,c=document.createElement('canvas');c.width=c.height=24;const ctx=c.getContext('2d');ctx.fillStyle='teal';ctx.fillRect(0,0,24,24)
    const img=await new Promise(done=>c.toBlob(done)),real=window.fetch.bind(window);window.iconLab=[]
    for(const [key,host] of [['甲','study.example.org'],['乙','study.example.org'],['丙','failure.example.org']])await r.saveBookmark({title:'模拟图标'+key,url:'https://'+host+'/'+key,cover:img})
    Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>true})
    window.fetch=async(u,o)=>{const url=new URL(u instanceof Request?u.url:String(u),location.href);if(url.origin===location.origin)return real(u,o)
      window.iconLab.push([url.href,o.method,o.credentials,o.redirect,o.referrerPolicy]);if(url.host==='failure.example.org')throw Error('合成的跨域拒绝');return new Response(img)}
  })
  const original=await snap(p),d=dlg(p,'收藏操作'),retry=btn(d,'重试获取站点图标'),close=btn(d,'关闭收藏操作')
  await btn(p,'更多操作：模拟图标甲').click();p.once('dialog',m=>m.dismiss());await retry.click();assert.deepEqual(await p.evaluate(()=>window.iconLab),[])
  p.once('dialog',m=>m.accept());await retry.click();await btn(d,'恢复默认图标').waitFor();await close.click()
  await btn(p,'更多操作：模拟图标乙').click();p.once('dialog',m=>m.accept());await retry.click();await btn(d,'恢复默认图标').waitFor()
  p.once('dialog',m=>m.accept());await btn(d,'恢复默认图标').click();await d.getByText('已恢复默认图标。').waitFor();await close.click()
  assert.deepEqual(await p.evaluate(()=>window.iconLab),[['https://study.example.org/favicon.ico','GET','omit','manual','no-referrer']])
  await btn(p,'更多操作：模拟图标丙').click();p.once('dialog',m=>m.accept());await retry.click();await d.getByText(/合成的跨域拒绝/).waitFor()
  p.once('dialog',m=>m.accept());await retry.click();await d.getByText(/30 秒后重试/).waitFor()
  const s=await snap(p);assert.equal(s.preferences.autoIcons,false);assert.equal(s.bookmarks.filter(b=>b.iconId).length,1);assert.deepEqual(s.bookmarks.map(b=>b.coverId),original.bookmarks.map(b=>b.coverId));assert.equal((await p.evaluate(()=>window.iconLab)).length,2)
})
