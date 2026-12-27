// Same V1 fixture and operations for historical and candidate production builds. No real profiles or network.
import assert from 'node:assert/strict'
import test from 'node:test'
import { profile, origin } from './bookmarkUiProfile.mjs'

const btn=(p,name)=>p.getByRole('button',{name,exact:true})
const results=p=>p.getByRole('list',{name:'收藏结果',exact:true})
const median=values=>[...values].sort((a,b)=>a-b)[Math.floor(values.length/2)]
const html='<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<DL><p>\n<DT><H3>研究目录</H3>\n<DL><p>\n'+Array.from({length:5000},(_,i)=>'<DT><A HREF="https://samples.example.org/r/'+i+'">资料索引 '+String(i).padStart(4,'0')+'</A>').join('\n')+'\n</DL><p>\n</DL><p>'
const ms=()=>performance.now()
async function enter(p){await p.goto(origin);await p.locator('.module-card[data-module=bookmarks]').click();await btn(p,'收藏中心更多').waitFor()}
async function run(t){
  const {page:p,context}=await profile(t,1440)
  await p.addInitScript(()=>{
    const urls=new Set(),create=URL.createObjectURL.bind(URL),revoke=URL.revokeObjectURL.bind(URL);window.__perf64={urls}
    URL.createObjectURL=b=>{const url=create(b);urls.add(url);return url};URL.revokeObjectURL=url=>{urls.delete(url);revoke(url)}
    const Original=Worker
    window.Worker=class extends Original {constructor(...args){super(...args);const start=performance.now();this.addEventListener('message',ev=>{if(ev.data?.source){window.__perf64.parse=performance.now()-start;window.__perf64.parsed=performance.now()}})}}
    const obs=new MutationObserver(()=>{if(window.__perf64.parsed&&!window.__perf64.preview&&Array.from(document.querySelectorAll('button')).some(b=>!b.disabled&&b.textContent==='确认导入并跳过重复项'))window.__perf64.preview=performance.now()-window.__perf64.parsed});obs.observe(document,{subtree:true,childList:true,attributes:true})
  })
  await enter(p)
  await btn(p,'导入浏览器书签').click()
  const d=p.getByRole('dialog',{name:'导入浏览器书签'}),input=d.getByLabel('选择书签文件',{exact:true})
  await input.setInputFiles({name:'5000.html',mimeType:'text/html',buffer:Buffer.from(html)})
  const confirm=btn(d,'确认导入并跳过重复项');await confirm.waitFor({timeout:120000});assert.match(await d.locator('.bm-transfer-summary').innerText(),/可新增\s*5000/)
  const stamps=await p.evaluate(()=>[window.__perf64.parse,window.__perf64.preview]);assert.ok(stamps.every(Number.isFinite))
  const start=ms();await confirm.click();await d.getByText(/已新增 5000 条收藏/).waitFor({timeout:120000});const commit=ms()-start
  await d.getByRole('button',{name:/关闭/}).click();await results(p).getByRole('listitem').first().waitFor()
  await p.evaluate(async()=>{
    const canvas=document.createElement('canvas');canvas.width=320;canvas.height=160
    const ctx=canvas.getContext('2d');ctx.fillStyle='#177977';ctx.fillRect(0,0,320,160)
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'))
    const req=r=>new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)})
    const db=await req(indexedDB.open('orbit.bookmarks')),tx=db.transaction(['bookmarks','imageBlobs'],'readwrite');const done=new Promise((ok,no)=>{tx.oncomplete=ok;tx.onabort=tx.onerror=()=>no(tx.error)})
    const all=await req(tx.objectStore('bookmarks').getAll());const records=all.sort((a,b)=>b.createdAt-a.createdAt||(a.id<b.id?-1:1)).slice(0,120)
    await Promise.all(records.flatMap((b,i)=>{const id='qa-cover-'+i;return [req(tx.objectStore('imageBlobs').add({id,ownerId:b.id,kind:'cover',blob})),req(tx.objectStore('bookmarks').put({...b,coverId:id}))]}));await done;db.close()
  })
  const cold=ms();await enter(p);const cards=results(p),first=cards.getByRole('listitem').first();await first.waitFor()
  assert.ok(await first.isVisible());const visible=ms()-cold
  const next=btn(p,'下一页');await next.focus();assert.equal(await next.evaluate(x=>x===document.activeElement&&!x.disabled),true);const interactive=ms()-cold
  await p.waitForFunction(()=>[...document.querySelectorAll('.bm-cover img')].some(i=>i.naturalWidth===320),{},{timeout:60000})
  const measured=await p.evaluate(()=>({live:window.__perf64.urls.size,decoded:[...document.querySelectorAll('.bm-cover img')].filter(x=>x.naturalWidth&&x.naturalHeight).length}))
  assert.ok(measured.live>0&&measured.live<36);assert.ok(measured.decoded>0&&measured.decoded<36)
  const scrollStart=ms();await p.locator('main').evaluate(async m=>{const frame=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));m.scrollTo(0,m.scrollHeight);await frame();m.scrollTo(0,0);await frame()});const scroll=ms()-scrollStart
  const s=ms();await p.getByLabel('搜索收藏',{exact:true}).fill('资料索引 4999');await cards.getByRole('link',{name:'资料索引 4999',exact:true}).waitFor()
  await p.waitForFunction(()=>document.querySelectorAll('.bm-results>li').length===1);const search=ms()-s
  await btn(p,'Dashboard').click();await p.waitForFunction(()=>window.__perf64.urls.size===0)
  await context.close()
  return Object.fromEntries(Object.entries({parse:stamps[0],preview:stamps[1],commit,firstVisible:visible,interactive,search,scroll,...measured}).map(([k,v])=>[k,Math.round(v)]))
}
test('#64 同机大库：5000 条 + 120 张专属封面，三次冷上下文，分页、可交互、含防抖查找和资源回收',async t=>{
  const rows=[]
  for(let i=0;i<3;i++){rows.push(await run(t));t.diagnostic('sample '+(i+1)+' '+JSON.stringify(rows.at(-1)))}
  t.diagnostic('median '+JSON.stringify(Object.fromEntries(Object.keys(rows[0]).map(k=>[k,median(rows.map(r=>r[k]))]))))
})
