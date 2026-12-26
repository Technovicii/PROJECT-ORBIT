// Bounded 1,000-node local fixture; report real shared-machine measurements,
// not a promise about a phone, FPS, native stylus latency, or total browser RSS.
import assert from 'node:assert/strict'
import test from 'node:test'
import {button,surface,rect,idleFrame,shot} from './canvasBrowserHelpers.mjs'
import {node} from './canvasElementHelpers.mjs'
import {dbRows,get,untilRows} from './canvasV4UiHelpers.mjs'
import {navPage} from './canvasV61NavigateHelpers.mjs'
const pct=(nums,x)=>{const a=nums.filter(Number.isFinite).sort((a,b)=>a-b);return a.length?+a[Math.floor((a.length-1)*x)].toFixed(2):null}
test('1000个混合对象、80条独立连线、4096点长笔迹与本地图片：实测搜索/平移/缩放/旋转/小地图、写入和 JS 堆',{timeout:200000},async t=>{
 const begin=performance.now(),{page:p,ids}=await navPage(t,'perf'),ready=performance.now(),rows=await dbRows(p)
 assert.equal(rows.nodes.length,1000);assert.equal(rows.edges.length,80);assert.equal(get(rows,ids.long).paths.flat().length,4096)
 const counts=Object.fromEntries([...new Set(rows.nodes.map(n=>n.kind))].map(kind=>[kind,rows.nodes.filter(n=>n.kind===kind).length]))
 assert.ok(counts.image>=10&&counts.stroke>=100&&counts.geometry>=100)
 const cdp=await p.context().newCDPSession(p),mb=async()=>Math.round((await cdp.send('Runtime.getHeapUsage')).usedSize/1048576*100)/100
 t.after(()=>cdp.detach().catch(()=>{}));const heapStart=await mb(),observed={}
 async function measured(name,action){const a=performance.now();const result=await action();observed[name]=Math.round((performance.now()-a)*10)/10;return result}
 await p.evaluate(()=>{
  const s=window.qaV61={writes:{},mapUpdates:0,viewportUpdates:0,frames:[],tracking:false,disposed:false,last:null}
  for(const method of ['put','add','delete']){
   const org=IDBObjectStore.prototype[method]
   IDBObjectStore.prototype[method]=function(...args){if(this.transaction.db.name==='orbit.canvas')s.writes[this.name]=(s.writes[this.name]??0)+1;return org.apply(this,args)}
  }
  const tick=now=>{if(s.disposed)return;if(s.tracking&&s.last!==null&&s.frames.length<5000)s.frames.push(now-s.last);s.last=now;requestAnimationFrame(tick)};requestAnimationFrame(tick)
 })
 const art=p.locator('[data-minimap-world]'),v=p.locator('[data-minimap-viewport]')
 await measured('首次打开小地图毫秒',async()=>{await button(p,'小地图').click();await art.waitFor();await v.waitFor();await idleFrame(p)})
 await p.evaluate(()=>{
  const s=window.qaV61
  new MutationObserver(rs=>s.mapUpdates+=rs.length).observe(document.querySelector('[data-minimap-world]'),{subtree:true,attributes:true,childList:true,characterData:true})
  new MutationObserver(rs=>s.viewportUpdates+=rs.length).observe(document.querySelector('[data-minimap-viewport]'),{attributes:true})
  s.tracking=true
 })
 const s=await rect(p),x=s.x+s.width*.48,y=s.y+s.height*.55
 await measured('20步平移毫秒',async()=>{await surface(p).focus();await p.keyboard.down('Space');try{await p.mouse.move(x,y);await p.mouse.down();try{await p.mouse.move(x+110,y-52,{steps:20})}finally{await p.mouse.up()}}finally{await p.keyboard.up('Space')}await idleFrame(p)})
 await measured('缩放来回毫秒',async()=>{await button(p,'放大').click();await idleFrame(p);await button(p,'缩小').click();await idleFrame(p)})
 const during=await p.evaluate(()=>{window.qaV61.tracking=false;const s=window.qaV61;return {content:s.mapUpdates,view:s.viewportUpdates,writes:{...s.writes},frames:s.frames.slice()}})
 assert.equal(during.content,0,'moving viewport reuses minimap contents');assert.ok(during.view>0,'viewport overlay moved')
 for(const table of ['nodes','groups','boards','edges','assets'])assert.equal(during.writes[table]??0,0,'view only: '+table)
 const search=p.getByRole('searchbox',{name:'搜索当前画布',exact:true}).or(p.getByRole('textbox',{name:'搜索当前画布',exact:true}))
 await button(p,'板内搜索').click();await search.waitFor()
 const panel=search.locator('xpath=ancestor::*[@data-canvas-interactive][1]'),result=panel.getByRole('button',{name:/远端唯一样本标签/}).first()
 await measured('键入至远端结果毫秒',async()=>{await search.fill('远端唯一样本标签');await result.waitFor();await idleFrame(p)})
 await measured('远端结果双击居中毫秒',async()=>{await result.dblclick();await node(p,ids.probe).waitFor();await idleFrame(p)})
 await button(p,'关闭板内搜索').click();await button(p,'回到原点').click();await idleFrame(p)
 await shot(p,'50-13-mixed-1000');await node(p,ids.rotate).focus();await button(p,'对象属性').click()
 const angle=p.getByRole('spinbutton',{name:'旋转角度',exact:true});await angle.fill('17')
 await measured('旋转至持久化毫秒',async()=>{await angle.press('Enter');await untilRows(p,r=>get(r,ids.rotate).rotation===17,'exact rotation');await idleFrame(p)})
 const finish=await p.evaluate(()=>{window.qaV61.disposed=true;return {content:window.qaV61.mapUpdates,view:window.qaV61.viewportUpdates,writes:window.qaV61.writes}})
 assert.equal(finish.writes.nodes,1);assert.equal(finish.writes.edges??0,0);assert.equal(finish.writes.assets??0,0)
 const heapEnd=await mb();t.diagnostic(JSON.stringify({nodes:counts,totalNodes:rows.nodes.length,independentEdges:rows.edges.length,distinctImageAssets:new Set(rows.nodes.filter(n=>n.kind==='image').map(n=>n.assetId)).size,longStrokePoints:4096,
  '初始化含建板与启动毫秒':Math.round(ready-begin),...observed,'手势帧间隔毫秒':{n:during.frames.length,p50:pct(during.frames,.5),p95:pct(during.frames,.95),max:pct(during.frames,1)},
  '仅导航时简图DOM更新':during.content,'仅导航时视框属性更新':during.view,'仅导航写库':during.writes,'全程写库':finish.writes,'JS堆MiB_前后_未强制GC':[heapStart,heapEnd]}))
})
