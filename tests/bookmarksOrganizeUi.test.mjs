// V2 drag and browser-open contracts through the real local production entry.
// Files, links, folders and blocked popup responses are synthetic and never leave Chromium.
import assert from 'node:assert/strict'
import test from 'node:test'
import {profile,origin} from './bookmarkUiProfile.mjs'

const btn=(p,name)=>p.getByRole('button',{name,exact:true})
const dialog=(p,name)=>p.getByRole('dialog',{name,exact:true})
const list=p=>p.getByRole('list',{name:'收藏结果',exact:true})
const book=(p,title)=>p.locator('.bm-results>li').filter({has:p.getByText(title,{exact:true})})
function html(){const sites=(folder,n)=>Array.from({length:n},(_,i)=>'<DT><A HREF="https://'+folder+'.example.org/'+i+'">'+folder+' 站 '+i+'</A>').join('\n')
  return '<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<DL><p>\n<DT><H3>合成资料</H3>\n<DL><p>\n'+sites('parent',7)+'\n<DT><H3>课程</H3>\n<DL><p>\n'+sites('child',2)+'\n</DL><p>\n</DL><p>\n<DT><H3>空目标</H3>\n<DL><p>\n</DL><p>\n</DL><p>'
}
async function enter(p){await p.goto(origin);await p.locator('.module-card[data-module=bookmarks]').click();await btn(p,'添加收藏').waitFor()}
async function importSites(p){await enter(p);await btn(p,'导入浏览器书签').click();const d=dialog(p,'导入浏览器书签')
  await d.getByLabel('选择书签文件',{exact:true}).setInputFiles({name:'synthetic-v2.html',mimeType:'text/html',buffer:Buffer.from(html())})
  await btn(d,'确认导入并跳过重复项').click();await d.getByText(/已新增 9 条收藏/).waitFor();await d.getByRole('button',{name:/关闭/}).click();await list(p).waitFor()
}
const rows=(p)=>p.evaluate(async()=>{const req=r=>new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)})
  const db=await req(indexedDB.open('orbit.bookmarks'));try{const tx=db.transaction(['folders','bookmarks']),[bs,fs]=await Promise.all(['bookmarks','folders'].map(t=>req(tx.objectStore(t).getAll())))
  return Object.fromEntries(bs.map(b=>[b.title,{folder:fs.find(f=>f.id===b.folderId)?.name??null,pin:b.pinnedOrder,revision:b.revision}]))}finally{db.close()}})

test('#64 desktop drag cancel / drag selected to a folder / exact undo / keyboard manual order leaves pins unchanged',async t=>{
  const {page:p,context}=await profile(t);await importSites(p)
  const before=await rows(p)
  await btn(p,'批量处理').click()
  const a=p.getByRole('checkbox',{name:'选择 parent 站 0',exact:true}),b=p.getByRole('checkbox',{name:'选择 child 站 0',exact:true})
  await a.press('Space');await b.click();await p.getByText('已选 2 项',{exact:true}).waitFor()
  // Real native drag, no accepted drop target. Release outside any directory or card.
  const source=book(p,'parent 站 0');const r=await source.boundingBox()
  await p.mouse.move(r.x+9,r.y+9);await p.mouse.down();await p.mouse.move(r.x+28,r.y+12,{steps:6});await p.keyboard.press('Escape');await p.mouse.up()
  assert.deepEqual(await rows(p),before,'cancel must not change revisions, paths or pins')
  const target=btn(p.getByRole('navigation',{name:'收藏目录'}),'空目标')
  await source.dragTo(target);await p.getByText('已将 2 个网站移至空目标',{exact:true}).waitFor()
  const moved=await rows(p);assert.equal(moved['parent 站 0'].folder,'空目标');assert.equal(moved['child 站 0'].folder,'空目标')
  assert.deepEqual(Object.keys(moved).filter(k=>before[k].revision!==moved[k].revision).sort(),['child 站 0','parent 站 0'])
  await btn(p,'撤销').click();await p.getByText(/已撤销整理，恢复 2/).waitFor()
  const reversed=await rows(p);for(const title of Object.keys(before))assert.equal(reversed[title].folder,before[title].folder)
  await btn(p,'课程').click();await btn(p,'更多操作：child 站 1').click();await btn(dialog(p,'收藏操作'),'置顶到快捷访问').click()
  await list(p).waitFor();await p.getByRole('region',{name:'快捷访问'}).waitFor();await p.getByLabel('收藏排序',{exact:true}).selectOption('manual')
  const names=await p.locator('.bm-results .bm-card-title a').allTextContents()
  assert.equal(names.length,2)
  const second=names[1];await p.getByLabel('收藏排序',{exact:true}).selectOption('name')
  await btn(p,'更多操作：'+second).click();p.once('dialog',d=>d.dismiss());await btn(dialog(p,'收藏操作'),'目录内前移一位').press('Enter')
  assert.equal(await p.getByLabel('收藏排序',{exact:true}).inputValue(),'name')
  p.once('dialog',d=>d.accept());await btn(dialog(p,'收藏操作'),'目录内前移一位').press('Enter')
  await p.getByText('已更新同目录手动顺序，快捷置顶顺序不变。',{exact:true}).waitFor()
  assert.equal(await p.getByLabel('收藏排序',{exact:true}).inputValue(),'manual')
  assert.deepEqual(await p.locator('.bm-results .bm-card-title a').allTextContents(),names.reverse())
  assert.equal((await rows(p))['child 站 1'].pin,0);assert.equal(context.pages().length,1)
})

test('#64 explicit folder scope and blocked popup: accurate count, five per click, no inferred success or external contacts',async t=>{
  const {page:p,context}=await profile(t);await p.addInitScript(()=>{window.__syntheticOpen=[];window.open=(url,_target,features)=>{window.__syntheticOpen.push([url,features]);return null}})
  await importSites(p);await btn(p,'打开此文件夹网站：合成资料').click();const d=dialog(p,'打开此文件夹网站')
  await d.getByText(/去重后共 7 个网站/).waitFor();assert.equal(await d.getByRole('link').count(),7)
  await d.getByRole('checkbox',{name:/包含子目录/}).check();await d.getByText(/去重后共 9 个网站/).waitFor()
  await btn(d,'确认打开范围：9 个网站').click();assert.equal(await p.evaluate(()=>window.__syntheticOpen.length),0)
  await btn(d,'请求打开 5 个网站').click();assert.equal(await p.evaluate(()=>window.__syntheticOpen.length),5)
  await d.getByText(/无法确认是否被拦截/).waitFor();await btn(d,'请求下一批 4 个网站').click()
  const opens=await p.evaluate(()=>window.__syntheticOpen);assert.equal(new Set(opens.map(x=>x[0])).size,9);assert.ok(opens.every(x=>x[1]==='noopener,noreferrer'))
  assert.equal(await d.getByRole('link').count(),9);assert.equal(context.pages().length,1);await p.keyboard.press('Escape')
})

test('#64 corrupt local metadata: non-web URL is excluded from counts, bulk opening, links and copy',async t=>{
  const {page:p}=await profile(t);await p.addInitScript(()=>{window.__requests=[];window.open=url=>{window.__requests.push(url);return null}})
  await importSites(p)
  // Simulates an old invalid local record, not untrusted third-party content or a live website.
  await p.evaluate(async()=>{const req=r=>new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)})
    const db=await req(indexedDB.open('orbit.bookmarks'));const tx=db.transaction('bookmarks','readwrite'),store=tx.objectStore('bookmarks'),[b]=await req(store.index('canonicalUrl').getAll('https://child.example.org/1'))
    await req(store.put({...b,url:'file:///synthetic-unsupported',canonicalUrl:'file:///synthetic-unsupported',revision:'invalid-fixture'}))
    await new Promise((ok,no)=>{tx.oncomplete=ok;tx.onerror=no});db.close()})
  await enter(p);await btn(p,'打开此文件夹网站：课程').click();const d=dialog(p,'打开此文件夹网站')
  await d.getByText(/已排除 1 个格式异常或不安全的网址/).waitFor();assert.equal(await d.getByRole('link').count(),1)
  await btn(d,'请求打开 1 个网站').click();assert.deepEqual(await p.evaluate(()=>window.__requests),['https://child.example.org/0'])
  await p.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async value=>{window.__copied=value}}}))
  await btn(d,'复制网址列表').click();assert.equal(await p.evaluate(()=>window.__copied),'https://child.example.org/0')
})
