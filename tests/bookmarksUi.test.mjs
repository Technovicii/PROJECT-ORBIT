// Real production entry, offline allowlist, disposable synthetic bookmarks only.
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { build } from 'vite'
import { profile, origin, fixturePage } from './bookmarkUiProfile.mjs'

const btn=(p,name)=>p.getByRole('button',{name,exact:true})
const field=(p,name)=>p.getByLabel(name,{exact:true})
const dialog=(p,name)=>p.getByRole('dialog',{name,exact:true})
const results=p=>p.getByRole('list',{name:'收藏结果',exact:true})
const card=(p,title)=>results(p).getByRole('link',{name:title,exact:true})
const fits=p=>p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1&&document.querySelector('main').scrollWidth<=document.querySelector('main').clientWidth+1)
async function enter(p){await p.goto(origin);await p.locator('.module-card[data-module=bookmarks]').click();await btn(p,'收藏中心更多').waitFor({timeout:45000})}
async function shot(p,name){const dir=process.env.ORBIT_BOOKMARKS_SCREENSHOTS;if(!dir)return;await mkdir(dir,{recursive:true});await p.evaluate(()=>document.fonts.ready);await p.screenshot({path:join(dir,'54-'+name+'.jpg'),type:'jpeg',quality:85,animations:'disabled'})}
async function add(p,url,title,tag=''){
  await btn(p,'添加收藏').click();const d=dialog(p,'添加收藏')
  await field(d,'网址').fill(url);await field(d,'标题').fill(title)
  if(tag){await field(d,'标签').fill(tag);await field(d,'标签').press('Enter')}
  await btn(d,'保存收藏').click();await d.waitFor({state:'hidden'});await card(p,title).waitFor()
}
async function act(p,title,name){await btn(p,'更多操作：'+title).click();await btn(dialog(p,'收藏操作'),name).click()}
async function theme(p,value){await p.getByRole('button',{name:/切换主题，当前/}).click();await btn(p,value).click()}
async function folder(p,name){await btn(p,'新建文件夹').click();const d=dialog(p,'新建文件夹');await field(d,'文件夹名称').fill(name);await btn(d,'保存文件夹').click();await d.waitFor({state:'hidden'})}

test('#54 实际日常路径：文件夹、连续添加、两条同标题条件、置顶、搜索、重复定位、两种视图和键盘',async t=>{
  const {page:p}=await profile(t,1440,false);await p.emulateMedia({reducedMotion:'reduce',colorScheme:'light'});await enter(p)
  assert.equal(await p.locator('.topbar h1').innerText(),'Bookmarks 网络收藏中心')
  await folder(p,'课程设计');await btn(p,'课程设计').click()
  await btn(p,'添加收藏').click();const d=dialog(p,'添加收藏')
  assert.equal(await field(d,'网址').evaluate(n=>n===document.activeElement),true)
  await field(d,'网址').fill('resources.example.edu/reference');await field(d,'标题').fill('机械设计手册')
  await field(d,'标签').fill('机械');await field(d,'标签').press('Enter');await field(d,'标签').fill('课程设计')
  await d.locator('summary').click();await field(d,'备注').fill('合成教学书签：常用机械结构与设计表格。')
  await d.locator('summary').click();await field(d,'连续添加，保留目标文件夹').check();await shot(p,'add-dialog')
  await btn(d,'保存收藏').click();await d.getByText('已添加，可继续保存到此目录。').waitFor();assert.equal(await field(d,'网址').inputValue(),'')
  assert.notEqual(await field(d,'文件夹').inputValue(),'');await field(d,'网址').fill('https://library.example.edu/index');await field(d,'标题').fill('校园数字图书馆')
  await field(d,'连续添加，保留目标文件夹').uncheck();await btn(d,'保存收藏').click();await d.waitFor({state:'hidden'})
  await card(p,'机械设计手册').waitFor();const link=card(p,'机械设计手册')
  assert.equal(await link.getAttribute('href'),'https://resources.example.edu/reference');assert.equal(await link.getAttribute('target'),'_blank');assert.equal(await link.getAttribute('referrerpolicy'),'no-referrer')
  await act(p,'机械设计手册','置顶到快捷访问');await p.getByRole('region',{name:'快捷访问'}).getByRole('link',{name:'机械设计手册'}).waitFor()
  await field(p,'搜索收藏').fill('机械 课程');await p.waitForFunction(()=>document.querySelectorAll('.bm-results>li').length===1)
  await act(p,'机械设计手册','编辑收藏');const e=dialog(p,'编辑收藏');await field(e,'标题').fill('机械设计手册 · 合成');await btn(e,'保存收藏').click();await card(p,'机械设计手册 · 合成').waitFor();assert.equal(await field(p,'搜索收藏').inputValue(),'机械 课程')
  await btn(p,'清除搜索').click();await btn(p,'全部收藏').click();await add(p,'https://tools.example.edu/units','单位换算工作页','数学')
  await btn(p,'添加收藏').click();await field(d,'网址').fill('https://RESOURCES.example.edu:443/reference');await btn(d,'保存收藏').click();await d.getByText('这个网址已经收藏').waitFor()
  await shot(p,'duplicate');await btn(d,'查看已有').click();await p.locator('.bm-located').waitFor()
  await shot(p,'desktop-light');await btn(p,'紧凑列表').click();await p.locator('.bm-list').waitFor();await theme(p,'深色');await shot(p,'desktop-dark-list')
  await btn(p,'隐藏侧边栏').click();await p.locator('.bm-list').waitFor();await btn(p,'显示侧边栏').click();await btn(p,'卡片视图').click()
  assert.ok(await fits(p));await btn(p,'收藏中心更多').click();await p.keyboard.press('Escape');await dialog(p,'收藏中心更多').waitFor({state:'hidden'})
})
test('#54 320px、899/900 断点和暗色抽屉，批量回收/精确撤销/永久删除保护，跨标签页拒绝过期草稿',async t=>{
  const {page:p,tab}=await profile(t,900,false);await p.emulateMedia({reducedMotion:'reduce',colorScheme:'dark'})
  await p.goto(origin);await p.locator('.module-card[data-module=bookmarks]').waitFor({timeout:45000})
  const desktopEntry=btn(p.locator('#desktop-sidebar'),'Bookmarks 网络收藏中心')
  await desktopEntry.click({timeout:45000}).catch(async e=>{throw Error(e.message+'; viewport/sidebar '+await p.evaluate(()=>JSON.stringify([innerWidth,document.getElementById('desktop-sidebar')?.outerHTML.slice(0,200),[...document.querySelectorAll('.nav-link')].filter(x=>x.textContent.includes('Bookmarks')).map(x=>[x.textContent,x.getBoundingClientRect().width,x.getBoundingClientRect().height])])))});await btn(p,'添加收藏').waitFor()
  await add(p,'https://test.example.org/a','课程入口甲','课程');await add(p,'https://test.example.org/b','课程入口乙','课程')
  await btn(p,'批量处理').click();await btn(p,'选择本页').click();await btn(p,'更多').click();await btn(p,'所选移入回收站').click();await p.getByText('已移入回收站：2 条',{exact:true}).waitFor()
  await btn(p,'撤销移入回收站').click();await card(p,'课程入口甲').waitFor();await act(p,'课程入口甲','移入回收站')
  await p.setViewportSize({width:899,height:800});await btn(p,'打开收藏目录').click();await btn(dialog(p,'收藏目录'),'回收站').click()
  await p.setViewportSize({width:320,height:700});await p.getByRole('heading',{name:'回收站',exact:true}).waitFor()
  await shot(p,'trash-narrow-dark');assert.ok(await fits(p));await act(p,'课程入口甲','永久删除');const del=dialog(p,'永久删除收藏')
  assert.equal(await btn(del,'取消').evaluate(n=>n===document.activeElement),true);await p.keyboard.press('Escape')
  await act(p,'课程入口甲','恢复收藏');await btn(p,'打开收藏目录').click();await btn(dialog(p,'收藏目录'),'全部收藏').click();await card(p,'课程入口甲').waitFor()
  await shot(p,'narrow-dark');await p.setViewportSize({width:900,height:800});await btn(p,'收起收藏目录').waitFor()
  // Independent open editor keeps its original revision, never overwrites another tab.
  const p2=await tab({enterApp:false});await enter(p2)
  await act(p,'课程入口甲','编辑收藏');await act(p2,'课程入口甲','编辑收藏')
  const d1=dialog(p,'编辑收藏'),d2=dialog(p2,'编辑收藏')
  await field(d2,'标题').fill('保留的过期草稿');await field(d1,'标题').fill('另一页已保存');await btn(d1,'保存收藏').click();await d1.waitFor({state:'hidden'})
  await btn(d2,'保存收藏').click();await d2.getByRole('alert').waitFor();assert.equal(await field(d2,'标题').inputValue(),'保留的过期草稿')
  p2.once('dialog',d=>d.dismiss());await p2.keyboard.press('Escape');await d2.waitFor();p2.once('dialog',d=>d.accept());await p2.keyboard.press('Escape');await d2.waitFor({state:'hidden'});await card(p2,'另一页已保存').waitFor()
  await p.setViewportSize({width:320,height:700});await btn(p,'打开导航').click();await btn(dialog(p,'移动导航'),'Dashboard').click();await btn(p,'打开导航').click()
  await btn(dialog(p,'移动导航'),'Bookmarks 网络收藏中心').click();await card(p,'另一页已保存').waitFor();assert.ok(await fits(p))
})
const file=(name,body)=>({name,mimeType:'text/html',buffer:Buffer.from(body)})
test('#54 5000 条合成浏览器收藏：真实迁移、分页、查找和滚动；未确认不写，未访问站点',async t=>{
  const {page:p}=await profile(t,1440,false);await enter(p)
  const html='<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<DL><p>\n<DT><H3>研究目录</H3>\n<DL><p>\n'+Array.from({length:5000},(_,i)=>'<DT><A HREF="https://samples.example.org/r/'+i+'">资料索引 '+String(i).padStart(4,'0')+'</A>').join('\n')+'\n</DL><p>\n</DL><p>'
  await btn(p,'导入浏览器书签').click();const d=dialog(p,'导入浏览器书签'),t0=performance.now()
  await field(d,'选择书签文件').setInputFiles(file('合成-5000.html',html))
  const commit=btn(d,'确认导入并跳过重复项');await commit.waitFor({timeout:120000})
  const parsed=performance.now();assert.match(await d.locator('.bm-transfer-summary').textContent(),/可新增\s*5000/)
  await d.locator('summary').first().click();await shot(p,'migration-preview')
  const confirming=performance.now();await commit.click();await d.getByText(/已新增 5000 条收藏/).waitFor({timeout:120000})
  const imported=performance.now();await d.getByRole('button',{name:/关闭/}).click()
  await results(p).waitFor({timeout:45000}).catch(async e=>{throw Error(e.message+'; visible synthetic app state: '+(await p.locator('main').innerText()).slice(0,1600)+' dialogs: '+await p.locator('dialog[open]').count())});assert.equal(await results(p).getByRole('listitem').count(),36)
  const first=performance.now();await btn(p,'下一页').click();await p.getByText('第 2 / 139 页').waitFor()
  const scrollStart=performance.now();await p.locator('main').evaluate(m=>m.scrollTo(0,m.scrollHeight));await p.locator('main').evaluate(m=>m.scrollTo(0,0))
  const scrollEnd=performance.now(),s0=performance.now();await field(p,'搜索收藏').fill('资料索引 4999');await card(p,'资料索引 4999').waitFor({timeout:45000})
  assert.equal(await results(p).getByRole('listitem').count(),1)
  t.diagnostic('Synthetic 5000: parse/preview '+Math.round(parsed-t0)+' ms, confirmation/commit '+Math.round(imported-confirming)+' ms, dialog close + first visible page '+Math.round(first-imported)+' ms, two scrolls '+Math.round(scrollEnd-scrollStart)+' ms, search (includes debounce) '+Math.round(performance.now()-s0)+' ms; 36/5000 cards at once; zero decoded images/Blob URLs in this text-only fixture.')
  // Enrich the same synthetic library with 120 dedicated covers (not external site resources).
  // A fresh load uses production's viewport image reader; measure raster pixels, not OS RAM.
  await p.evaluate(async()=>{
    const canvas=document.createElement('canvas');canvas.width=320;canvas.height=160
    const ctx=canvas.getContext('2d');ctx.fillStyle='#177977';ctx.fillRect(0,0,320,160)
    const blob=await new Promise(ok=>canvas.toBlob(ok,'image/png'))
    const req=r=>new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)})
    const db=await req(indexedDB.open('orbit.bookmarks')),tx=db.transaction(['bookmarks','imageBlobs'],'readwrite'),all=await req(tx.objectStore('bookmarks').getAll())
    const records=all.sort((a,b)=>b.createdAt-a.createdAt||(a.id<b.id?-1:1)).slice(0,120)
    await Promise.all(records.flatMap((b,i)=>{const id='qa-cover-'+i;return [req(tx.objectStore('imageBlobs').add({id,ownerId:b.id,kind:'cover',blob})),req(tx.objectStore('bookmarks').put({...b,coverId:id}))]}))
    await new Promise((ok,no)=>{tx.oncomplete=ok;tx.onerror=()=>no(tx.error)});db.close()
  })
  await p.addInitScript(()=>{
    const alive=new Set(),create=URL.createObjectURL.bind(URL),revoke=URL.revokeObjectURL.bind(URL)
    window.__bmUiUrls=alive;URL.createObjectURL=b=>{const url=create(b);alive.add(url);return url};URL.revokeObjectURL=url=>{alive.delete(url);return revoke(url)}
  })
  const cold=performance.now();await enter(p);await results(p).waitFor();const firstVisibleMs=Math.round(performance.now()-cold)
  await p.waitForFunction(()=>[...document.querySelectorAll('.bm-cover img')].some(i=>i.naturalWidth===320),{},{timeout:60000})
  const measured=await p.evaluate(()=>({active:window.__bmUiUrls.size,decoded:[...document.querySelectorAll('.bm-cover img')].filter(i=>i.naturalWidth*i.naturalHeight).length}))
  assert.ok(measured.active>0&&measured.active<36,'bounded visible cover URLs, not every record')
  await btn(p,'Dashboard').click();await p.waitForFunction(()=>window.__bmUiUrls.size===0)
  t.diagnostic('5000 metadata + 120 dedicated covers: fresh launch through first visible cards '+firstVisibleMs+' ms; live cover URLs '+measured.active+', decoded '+measured.decoded+' x 320x160 RGBA ≈ '+(measured.decoded*320*160*4/1048576).toFixed(2)+' MiB (not measured process memory); all revoked on exit.')

})
test('#54 原生编辑弹窗阻隔背景，#31 通知查看任务仍服从脏草稿守卫；同意后按稳定 ID 跳转',async t=>{
  const {page:p}=await profile(t,1440,false)
  await p.clock.setFixedTime(new Date('2030-05-06T17:10:00'));await fixturePage(p)
  const out=await build({configFile:false,logLevel:'error',build:{write:false,lib:{entry:resolve('src/tasks/taskService.ts'),name:'qaBookmarksReminder',formats:['iife']}}})
  await p.addScriptTag({content:(Array.isArray(out)?out[0]:out).output.find(f=>f.type==='chunk').code})
  await p.evaluate(()=>qaBookmarksReminder.taskService.create({title:'合成目标：核对收藏',notes:'用于通知跳转测试',dueDate:'2030-05-06',dueTime:'19:00',priority:'medium',reminder:{kind:'minutes',minutes:60}}))
  await enter(p);await btn(p,'添加收藏').click();const d=dialog(p,'添加收藏');await field(d,'标题').fill('未保存的收藏草稿')
  await p.clock.setFixedTime(new Date('2030-05-06T18:05:00'));await p.evaluate(()=>window.dispatchEvent(new Event('pageshow')))
  // Native modal blocks ordinary background clicks. An OS callback / queued route can still
  // reach the same app action. Exercise the real reminder button handler, not an exposed test hook.
  const bell=p.locator('.reminders button[aria-label^="通知中心"]')
  await p.waitForFunction(()=>document.querySelector('.reminders button[aria-label^="通知中心"]')?.getAttribute('aria-label')?.includes('未读'))
  await bell.evaluate(e=>e.click())
  const target=p.locator('.reminder-panel .reminder-actions button').filter({hasText:'查看任务'}).first()
  await target.waitFor({state:'attached',timeout:45000})
  p.once('dialog',answer=>answer.dismiss());await target.evaluate(e=>e.click())
  assert.equal(await field(d,'标题').inputValue(),'未保存的收藏草稿')
  await p.waitForFunction(()=>document.querySelector('.reminder-panel')?.textContent.includes('未打开目标任务'))
  p.once('dialog',answer=>answer.accept());await target.evaluate(e=>e.click())
  const details=dialog(p,'任务详情');await details.waitFor();assert.equal(await field(details,'任务标题').inputValue(),'合成目标：核对收藏')
})
test('#54 模拟触屏与中文组合输入：打开移动目录，编辑时不误提交，快捷排序不误开链接',async t=>{
  const {page:p,context}=await profile(t,320,false);const cdp=await context.newCDPSession(p)
  await p.setViewportSize({width:320,height:720});await cdp.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:3})
  const tap=async locator=>{await locator.scrollIntoViewIfNeeded();const b=await locator.boundingBox();assert.ok(b&&b.width>=40&&b.height>=40);await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:b.x+b.width/2,y:b.y+b.height/2}]});await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})}
  await p.goto(origin);await tap(p.locator('.module-card[data-module=bookmarks]'))
  await btn(p,'添加收藏').waitFor();await tap(btn(p,'打开收藏目录'));await dialog(p,'收藏目录').waitFor();await tap(btn(dialog(p,'收藏目录'),'全部收藏'))
  await tap(btn(p,'添加收藏'));const d=dialog(p,'添加收藏')
  await field(d,'网址').fill('https://reference.example.org/ime');await field(d,'标题').focus()
  await cdp.send('Input.imeSetComposition',{text:'课程工具',selectionStart:4,selectionEnd:4});await d.waitFor()
  await cdp.send('Input.insertText',{text:'课程工具'});assert.equal(await field(d,'标题').inputValue(),'课程工具');await tap(btn(d,'保存收藏'))
  await card(p,'课程工具').waitFor();await add(p,'https://reference.example.org/docs','研究资料')
  await act(p,'课程工具','置顶到快捷访问');await act(p,'研究资料','置顶到快捷访问')
  await p.getByRole('region',{name:'快捷访问'}).getByRole('link',{name:'研究资料'}).waitFor()
  const order=()=>p.locator('.bm-quick-cell a').allTextContents()
  const before=await order();assert.match(before[0],/课程工具/)
  await tap(btn(p,'快捷排序：研究资料'));await btn(dialog(p,'收藏操作'),'快捷前移一位').focus();await p.keyboard.press('Enter');await p.waitForFunction(()=>document.querySelector('.bm-quick-cell a').textContent.includes('研究资料'))
  assert.equal(context.pages().length,1);assert.ok(await fits(p))
})
test('#54 重复项恢复：已删除原目录时保留备注并明确提示转入未分类',async t=>{
  const {page:p}=await profile(t);await enter(p);await folder(p,'临时课程目录');await btn(p,'临时课程目录').click()
  await btn(p,'添加收藏').click();let d=dialog(p,'添加收藏');await field(d,'网址').fill('https://duplicates.example.org/restore');await field(d,'标题').fill('复原资料')
  await d.locator('summary').click();await field(d,'备注').fill('必须保留的合成备注');await btn(d,'保存收藏').click();await d.waitFor({state:'hidden'})
  await act(p,'复原资料','移入回收站');await btn(p,'管理文件夹 临时课程目录').click()
  const manage=dialog(p,'管理文件夹');await manage.locator('summary').click();await btn(manage,'查看删除确认').click();await btn(manage,'确认移除文件夹').click();await manage.waitFor({state:'hidden'})
  await btn(p,'全部收藏').click();await btn(p,'添加收藏').click();d=dialog(p,'添加收藏')
  await field(d,'网址').fill('https://DUPLICATES.example.org:443/restore');await btn(d,'保存收藏').click();await btn(d,'恢复已有收藏').click()
  await p.getByText('已恢复已有收藏；原文件夹已不存在，已转入未分类。',{exact:true}).waitFor();await btn(p,'未分类').click();await card(p,'复原资料').waitFor()
  await act(p,'复原资料','编辑收藏');const editor=dialog(p,'编辑收藏');await editor.locator('summary').click();assert.equal(await editor.getByRole('textbox',{name:'备注',exact:true}).inputValue(),'必须保留的合成备注')
})
