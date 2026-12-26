import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {build} from 'vite'
import {chromium} from 'playwright-core'
const origin='https://orbit-v61-export.test'
let source,browser,fixture
before(async()=>{
 const built=await build({configFile:false,logLevel:'error',build:{write:false,lib:{entry:resolve('tests/canvasV61OutputHarness.mjs'),formats:['iife'],name:'v61'}}})
 source=(Array.isArray(built)?built[0]:built).output.find(c=>c.type==='chunk').code
 fixture=(await readFile(new URL('./fixtures/editable-v2-geometry.base64',import.meta.url),'utf8')).trim()
 browser=await chromium.launch(process.env.ORBIT_TEST_BROWSER_PATH?{executablePath:process.env.ORBIT_TEST_BROWSER_PATH}:{channel:'msedge'})
})
after(()=>browser?.close())
async function page(t){
 const c=await browser.newContext({offline:true,serviceWorkers:'block'})
 t.after(()=>c.close())
 await c.route('**/*',r=>r.request().url()===origin+'/'?r.fulfill({body:'<title>V6.1 输出检验</title>',contentType:'text/html'}):r.abort())
 const p=await c.newPage();await p.goto(origin);await p.addScriptTag({content:source});return p
}
test('外部 Python ZIP V2→独立新板→副本／回收站恢复／再次读写；v6 客户端不能降级写入',async t=>{
 const p=await page(t)
 const data=await p.evaluate(async fixture=>{
  const b=new Blob([Uint8Array.from(atob(fixture),v=>v.charCodeAt(0))])
  const prepared=await v61.inspectEditableArchive(b)
  const before=(await indexedDB.databases()).length,one=await v61.importEditableArchive(prepared)
  const copy=await v61.copyBoard(one.id,one.revision)
  const restored=await v61.restoreBoard(one.id,(await v61.trashBoard(one.id,one.revision)).revision)
  const saved=await v61.saveEditableArchive(copy),again=await v61.inspectEditableArchive(saved)
  const two=await v61.importEditableArchive(again),all=await Promise.all([restored.id,copy.id,two.id].map(id=>v61.loadScene(id)))
  const failed=await new Promise(resolve=>{
   const q=indexedDB.open('orbit.canvas',60);q.onerror=()=>resolve(q.error.name)
   q.onsuccess=()=>{const d=q.result,tx=d.transaction('boards','readwrite');tx.objectStore('boards').put({...one,title:'不应出现的旧客户端覆盖'});tx.oncomplete=()=>{d.close();resolve('old-write-committed')}}
  })
  const thumbnail=await v61.renderBoardThumbnail(restored,new AbortController().signal)
  const im=await createImageBitmap(thumbnail);const surf=new OffscreenCanvas(im.width,im.height),ctx=surf.getContext('2d')
  ctx.drawImage(im,0,0);im.close();const pixels=ctx.getImageData(0,0,surf.width,surf.height).data
  let green=0;for(let i=0;i<pixels.length;i+=4)if(pixels[i+1]-pixels[i]>35)green++
  return {before,version:again.info.formatVersion,db:(await indexedDB.databases()).find(d=>d.name==='orbit.canvas').version,failed,title:(await v61.loadScene(one.id)).board.title,rows:all.map(a=>a.nodes[0]),green}
 },fixture)
 assert.equal(data.before,0);assert.equal(data.db,70);assert.equal(data.failed,'VersionError');assert.equal(data.version,2);assert.equal(data.title,'合成 v2 轴线')
 assert.equal(new Set(data.rows.map(n=>n.id)).size,3)
 const keys=['x','y','width','height','rotation','flipX','geometryKind','points','stroke','opacity','strokeWidth']
 for(const row of data.rows){for(const k of keys)assert.deepEqual(row[k],data.rows[0][k]);assert.equal(row.geometryKind,'ray');assert.equal(row.flipX,true)}
 assert.ok(data.green>5,'thumbnail actually drew extended ray')
})
test('成品 PNG/JPG/SVG / PDF：远处射线裁剪、旋转后的原图像素和着色，外部坐标与原件不进入分享文件',async t=>{
 const p=await page(t)
 const r=await p.evaluate(async()=>{
  const area={left:0,top:0,right:120,bottom:90},opts={width:120,height:90}
  const ray=v61.createGeometry('ray',[{x:-4573,y:60},{x:-4543,y:60}],'b');ray.stroke='#00bb00';ray.strokeWidth=3
  const img={...v61.createNode('image','b',{x:20,y:10,width:40,height:20},2),assetId:'private-original',rotation:90,alt:'ORBIT_HIDDEN_ALT'}
  const hidden={...v61.createNode('text','b',{x:20,y:10}),text:'PRIVATE_HIDDEN_LAYER',hidden:true}
  const c=document.createElement('canvas');c.width=40;c.height=20;const g=c.getContext('2d')
  g.fillStyle='#ff0000';g.fillRect(0,0,20,20);g.fillStyle='#0000ff';g.fillRect(20,0,20,20)
  const original=await new Promise(r=>c.toBlob(r)),asset=async()=>({id:img.assetId,blob:original})
  const scene=scope=>v61.buildExportScene({nodes:[img,ray,hidden],edges:[],groups:[]},{kind:'region',bounds:scope})
  const broad=scene(area),narrow=scene({left:33,top:3,right:47,bottom:16})
  const files=await Promise.all([v61.renderRaster(broad,asset,opts,'png'),v61.renderRaster(broad,asset,{...opts,background:'#ffffff',quality:1},'jpg'),v61.renderSvg(narrow,asset,{width:14,height:13}),v61.renderPdf(narrow,asset,v61.defaultPdfOptions(),{background:'#ffffff'})])
  const sample=async (blob,pixels)=>{const im=await createImageBitmap(blob),ctx=new OffscreenCanvas(im.width,im.height).getContext('2d');ctx.drawImage(im,0,0);im.close();return pixels.map(([x,y])=>Array.from(ctx.getImageData(x,y,1,1).data))}
  const xml=await files[2].text(),svg=new DOMParser().parseFromString(xml,'image/svg+xml')
  const href=svg.querySelector('image').getAttribute('href'),embedded=new Blob([Uint8Array.from(atob(href.split(',')[1]),v=>v.charCodeAt(0))],{type:'image/png'})
  const pdf=new TextDecoder('latin1').decode(await files[3].arrayBuffer())
  return {png:await sample(files[0],[[40,8],[40,32],[100,60],[20,14]]),jpg:await sample(files[1],[[40,8],[40,32],[100,60]]),
    embedded:await sample(embedded,[[1,1],[7,6],[12,11]]),xml:xml.replace(/data:image[^"]+/g,'data:GENERATED'),pdfCrop:pdf.startsWith('%PDF-1.4')&&pdf.includes('/Subtype /Image'),types:files.map(f=>f.type)}
 })
 assert.deepEqual(r.types,['image/png','image/jpeg','image/svg+xml','application/pdf'])
 assert.deepEqual(r.png,[[255,0,0,255],[0,0,255,255],[0,187,0,255],[0,0,0,0]])
 assert.ok(r.jpg[0][0]>235&&r.jpg[1][2]>235&&r.jpg[2][1]>135)
 assert.ok(r.embedded.every(px=>px[0]>250&&px[2]<5));assert.doesNotMatch(r.xml,/private-original|ORBIT_HIDDEN_ALT|PRIVATE_HIDDEN_LAYER|4573|4543/);assert.ok(r.pdfCrop)
})
test('真实 Dexie v6/native60 笔迹原样迁移，旧编辑器重开后不能越过版本围栏覆写',async t=>{
 const p=await page(t)
 const got=await p.evaluate(async()=>{
   const old=v61.legacyClient(),id='v6-fixture',board={id,title:'旧版 v6',createdAt:5,updatedAt:6,revision:'v6-r'}
   const ink={...v61.createNode('stroke',id,{x:4,y:5,width:80,height:32}),id:'v6-ink',paths:[[{x:2,y:3,p:.33},{x:72,y:28,p:.9}]]}
   await old.open();await old.table('boards').put(board);await old.table('nodes').put(ink)
   const versionBefore=old.backendDB().version;old.close()
   const read=await v61.loadScene(id)
   let rejection
   const stale=v61.legacyClient()
   try{await stale.open();await stale.table('boards').put({...board,title:'意外覆盖'});rejection='written'}catch(e){rejection=e.name+':'+e.message}finally{stale.close()}
   const after=await v61.loadScene(id)
   return {ink,board,read,after,rejection,versionBefore,versionAfter:(await indexedDB.databases()).find(v=>v.name==='orbit.canvas').version}
 })
 assert.equal(got.versionBefore,60);assert.equal(got.versionAfter,70);assert.notEqual(got.rejection,'written')
 assert.deepEqual(got.read.board,got.board);assert.deepEqual(got.read.nodes,[got.ink]);assert.deepEqual(got.after,got.read)
})
