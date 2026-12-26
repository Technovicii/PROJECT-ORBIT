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

test('成品及缩略图：四种文字边框/底组合、15 导图轮廓、独立透明度与零透明内容剔除，PDF 实际 RGB 与 PNG 合成一致',async t=>{
 const p=await page(t)
 const r=await p.evaluate(async()=>{
  const b=await v61.createBoard('合成样式板'),node=(kind,x,y,w,h,extra)=>({...v61.createNode(kind,b.id,{x,y,width:w,height:h}),...extra})
  const textboxes=Array.from({length:4},(_,i)=>node('text',10+100*i,10,80,60,{
   text:'PRIVATE_ZERO_ALPHA_TEXT',textOpacity:0,showBorder:!!(i&1),showBackground:!!(i&2),
   backgroundColor:'#ff0000',backgroundOpacity:.5,borderColor:'#0000ff',borderWidth:8,borderOpacity:.4
  }))
  const minds=v61.mindShapes.map((mindShape,i)=>node('mind',10+82*(i%5),100+82*Math.floor(i/5),68,68,
   {mindShape,fill:'#00aa00',fillEnabled:i!==1,fillOpacity:.6,stroke:'#0000ff',strokeWidth:3,strokeOpacity:i===1?0:.25,textOpacity:.5}))
  const shape=node('shape',10,355,70,40,{shape:'rectangle',fill:'#ff00ff',fillOpacity:0,stroke:'#660000',strokeWidth:8,strokeOpacity:0,text:''})
  const note=node('note',110,355,70,40,{fill:'#aa5500',fillOpacity:.35,text:''})
  const txt=node('text',210,355,185,40,{color:'#000000',text:'Visible sample',textOpacity:.4,fontSize:18})
  const edge={...v61.createEdge(b.id,{kind:'point',x:20,y:420},{kind:'point',x:180,y:420}),stroke:'#990099',strokeWidth:6,opacity:.5,arrow:'none'}
  const hidden={...edge,id:'zero-opacity-edge',opacity:0,from:{kind:'point',x:20,y:440},to:{kind:'point',x:180,y:440},label:'PRIVATE_ZERO_EDGE_LABEL'}
  const nodes=[...textboxes,...minds,shape,note,txt],edges=[edge,hidden],groups=[]
  const receipt=await v61.commitScene(b.id,b.revision,{changes:nodes.map(after=>({before:null,after})),edgeChanges:edges.map(after=>({before:null,after}))})
  const initial=await v61.loadScene(b.id),archive=await v61.inspectEditableArchive(await v61.saveEditableArchive(receipt.board)),imported=await v61.importEditableArchive(archive)
  const data=await v61.loadScene(imported.id)
  const area={left:0,top:0,right:420,bottom:470},scene=v61.buildExportScene({nodes,edges,groups},{kind:'whole'}),read=async()=>null
  const opt={width:420,height:470,bounds:area}
  const png=await v61.renderRaster(scene,read,opt,'png'),jpg=await v61.renderRaster(scene,read,{...opt,quality:1},'jpg')
  const svg=await v61.renderSvg(scene,read,opt),source=await svg.text()
  const pdf=await v61.renderPdf(scene,read,{...v61.defaultPdfOptions(),dpi:144})
  const thumb=await v61.renderBoardThumbnail(receipt.board,new AbortController().signal),plan=v61.thumbnailPlan(nodes,edges,groups)
  const decode=async(blob)=>{
   const url=blob.type==='image/svg+xml'?URL.createObjectURL(blob):null,im=url?new Image():await createImageBitmap(blob)
   try{if(url){im.src=url;await im.decode()}const ctx=new OffscreenCanvas(im.width,im.height).getContext('2d');ctx.drawImage(im,0,0);return ctx}
   finally{if(url)URL.revokeObjectURL(url);else im.close()}
  }
  const pc=await decode(png),sc=await decode(svg),jc=await decode(jpg),tc=await decode(thumb)
  const sample=(ctx,coords)=>coords.map(([x,y])=>Array.from(ctx.getImageData(Math.round(x),Math.round(y),1,1).data))
  const coords=[[50,40],[112,40],[150,40],[250,40],[350,40],[312,40],[44,134],[126,134],[15,103],[214,134],[44,302],[145,375],[20,420],[44,440],[40,375]]
  const pdfBytes=new Uint8Array(await pdf.arrayBuffer()),pdfString=new TextDecoder('latin1').decode(pdfBytes)
  const stream=pdfString.match(/\/Subtype \/Image \/Width (\d+) \/Height (\d+) \/ColorSpace \/DeviceRGB \/BitsPerComponent 8 \/Filter \/FlateDecode \/Length (\d+) >>\nstream\n/)
  if(!stream)throw Error('translucent PDF must be raster page')
  const begin=stream.index+stream[0].length,width=+stream[1],height=+stream[2],rgb=new Uint8Array(await new Response(new Blob([pdfBytes.slice(begin,begin + +stream[3])]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer())
  const pdfPlan=v61.planPdf(scene.bounds,{...v61.defaultPdfOptions(),dpi:144}).pages[0],lb=pdfPlan.bounds
  const pdfPixels=coords.filter(([x,y])=>x>=lb.left&&x<lb.right&&y>=lb.top&&y<lb.bottom).map(([x,y])=>{
   const i=3*(width*Math.floor((y-lb.top)/(lb.bottom-lb.top)*height)+Math.floor((x-lb.left)/(lb.right-lb.left)*width))
   return {x,y,rgb:Array.from(rgb.slice(i,i+3))}
  })
  let maxTextAlpha=0;for(const a of pc.getImageData(211,355,180,40).data.filter((_,i)=>i%4===3))maxTextAlpha=Math.max(maxTextAlpha,a)
  const thumbPixels=sample(tc,[[50,40],[250,40],[350,40],[44,134],[126,134],[145,375],[67,420]].map(([x,y])=>[x*plan.scale+plan.tx,y*plan.scale+plan.ty]))
  return {version:archive.info.formatVersion,styles:data.nodes.map(({id,revision,boardId,...style})=>style).sort((a,b)=>a.x-b.x||a.y-b.y),initial:initial.nodes.map(({id,revision,boardId,...style})=>style).sort((a,b)=>a.x-b.x||a.y-b.y),
    edgeAlpha:data.edges.map(e=>e.opacity).sort(),coords,png:sample(pc,coords),jpg:sample(jc,coords),svg:sample(sc,coords),source,thumbPixels,pdfPixels,maxTextAlpha}
 })
 assert.equal(r.version,2);assert.deepEqual(r.styles,r.initial);assert.deepEqual(r.edgeAlpha,[0,.5])
 const expect=(i,color,tol=2)=>assert.ok(r.png[i].every((v,j)=>Math.abs(v-color[j])<=tol),JSON.stringify({i,pixel:r.png[i],color}))
 expect(0,[0,0,0,0]);expect(1,[0,0,255,102]);expect(2,[0,0,0,0]);expect(3,[255,0,0,128]);expect(4,[255,0,0,128])
 // Fill is composited below the independent blue stroke, not one global alpha.
 expect(5,[109,0,146,179],3);expect(6,[0,170,0,153]);expect(7,[0,0,0,0]);expect(11,[170,85,0,89],3);expect(12,[153,0,153,128]);expect(13,[0,0,0,0]);expect(14,[0,0,0,0])
 assert.ok(r.maxTextAlpha>=85&&r.maxTextAlpha<=102)
 for(const i of [0,1,2,3,4,5,6,7,11,12,13,14])assert.ok(r.svg[i].every((v,j)=>Math.abs(v-r.png[i][j])<=3),'SVG differs at '+i)
 const onWhite=px=>px.slice(0,3).map(v=>Math.round(v*px[3]/255+255*(1-px[3]/255)))
 for(const {x,y,rgb} of r.pdfPixels){
  const i=r.coords.findIndex(p=>p[0]===x&&p[1]===y)
  if(![8,9,10].includes(i))assert.ok(rgb.every((v,j)=>Math.abs(v-onWhite(r.png[i])[j])<=5),'PDF differs at '+i+' '+rgb)
 }
 for(const i of [0,2,3,4,6,7,11,13,14])assert.ok(r.jpg[i].slice(0,3).every((v,j)=>Math.abs(v-onWhite(r.png[i])[j])<=22),'JPG differs at '+i)
 assert.doesNotMatch(r.source,/PRIVATE_ZERO_ALPHA_TEXT|PRIVATE_ZERO_EDGE_LABEL/);assert.match(r.source,/fill-opacity="0.5"/);assert.match(r.source,/stroke-opacity="0.4"/)
 const tp=r.thumbPixels
 assert.ok(tp[0][0]>210&&tp[0][1]>210&&tp[2][0]>tp[2][1]+45&&tp[3][1]>tp[3][0]+50&&tp[4][0]>210&&tp[4][1]>210,JSON.stringify(tp))
})

test('极端文字导图仍按安全文字框真实裁切；SVG 不可解除遮罩找回未绘制部分',async t=>{
 const p=await page(t)
 const data=await p.evaluate(async()=>{
  const n={...v61.createNode('mind','board',{x:10,y:10,width:120,height:120}),mindShape:'star',fillEnabled:false,strokeOpacity:0,
    fontSize:120,color:'#0055aa',text:'W'}
  const scene=v61.buildExportScene({nodes:[n],edges:[],groups:[]},{kind:'whole'}),read=async()=>null
  const area={left:0,top:0,right:140,bottom:140},opts={width:140,height:140,bounds:area}
  const png=await v61.renderRaster(scene,read,opts,'png'),svg=await v61.renderSvg(scene,read,opts),xml=await svg.text()
  const im=await createImageBitmap(png),ctx=new OffscreenCanvas(im.width,im.height).getContext('2d')
  ctx.drawImage(im,0,0);im.close()
  const px=ctx.getImageData(0,0,140,140).data,frame=v61.mindTextFrame(n),op=scene.commands[0]
  let inside=0,outside=0
  for(let y=0;y<140;y++)for(let x=0;x<140;x++)if(px[(y*140+x)*4+3]){
    if(x>=n.x+Math.floor(frame.x)&&x<n.x+Math.ceil(frame.x+frame.width)&&y>=n.y+Math.floor(frame.y)&&y<n.y+Math.ceil(frame.y+frame.height))inside++;else outside++
  }
  return {inside,outside,source:xml.replace(/data:image[^"]+/g,'data:GENERATED'),clip:op.clip,frame}
 })
 assert.ok(data.inside>0,JSON.stringify(data));assert.equal(data.outside,0);assert.ok(data.clip)
 assert.match(data.source,/<image /);assert.doesNotMatch(data.source,/<clipPath|<text/)
})

test('半透明普通连线的箭头和线体作为同一绘制层，不在重叠处重复加深；标签背景与正文同理',async t=>{
 const p=await page(t)
 const r=await p.evaluate(async()=>{
  const edge={...v61.createEdge('b',{kind:'point',x:20,y:65},{kind:'point',x:180,y:65}),
   arrow:'both',stroke:'#ee0000',strokeWidth:8,opacity:.5,label:'ALPHA'}
  const sc=v61.buildExportScene({nodes:[],edges:[edge],groups:[]},{kind:'whole'}),read=async()=>null,o={width:200,height:130,bounds:{left:0,top:0,right:200,bottom:130}}
  const png=await v61.renderRaster(sc,read,o,'png'),svg=await v61.renderSvg(sc,read,o),src=await svg.text()
  const pixels=async blob=>{
    const url=blob.type==='image/svg+xml'?URL.createObjectURL(blob):null,image=url?new Image():await createImageBitmap(blob)
    try{if(url){image.src=url;await image.decode()}
      const ctx=new OffscreenCanvas(image.width,image.height).getContext('2d');ctx.drawImage(image,0,0)
      const a=ctx.getImageData(0,0,200,130).data
      const get=(x,y)=>a[(y*200+x)*4+3]
      let maxLabel=0;for(let y=54;y<60;y++)for(let x=87;x<113;x++)maxLabel=Math.max(maxLabel,get(x,y))
      return {stem:get(135,65),overlap:get(158,65),arrow:get(150,59),maxLabel}
    }finally{if(url)URL.revokeObjectURL(url);else image.close()}
  }
  return {png:await pixels(png),svg:await pixels(svg),src,groups:sc.commands.map(o=>o.batchId)}
 })
 assert.ok(Object.values(r.png).every(v=>Math.abs(v-128)<=2),JSON.stringify(r.png))
 assert.deepEqual(r.svg,r.png)
 assert.equal(new Set(r.groups).size,2)
 assert.equal((r.src.match(/<g opacity="0.5">/g)||[]).length,2)
})

test('外部 Python 旧笔迹工程：无基准 v1 原样打开，实际平滑编辑后 v2 保留旧压感与分段；两套点列的预算和全板原子副本',async t=>{
 const p=await page(t),fixture=(await readFile(new URL('./fixtures/editable-v1-ink-deflate.base64',import.meta.url),'utf8')).trim()
 const result=await p.evaluate(async fixture=>{
  const blob=new Blob([Uint8Array.from(atob(fixture),c=>c.charCodeAt(0))])
  const inspected=await v61.inspectEditableArchive(blob),oldBoard=await v61.importEditableArchive(inspected),old=(await v61.loadScene(oldBoard.id)).nodes[0]
  const untouched=await v61.inspectEditableArchive(await v61.saveEditableArchive(oldBoard))
  let oldDenied='NO_REJECTION'
  try{await v61.saveEditableArchive(oldBoard,{limits:{points:5}})}catch(e){oldDenied=e.message}
  const edited=v61.editStrokeBrush(old,{smoothing:.8,width:7})
  if(!edited?.basePaths)throw Error('old stroke did not establish baseline on first smoothing edit')
  const receipt=await v61.commitScene(oldBoard.id,oldBoard.revision,{changes:[{before:old,after:edited}]})
  const data=await v61.loadScene(oldBoard.id),stroke=data.nodes[0],points=[...stroke.paths,...stroke.basePaths].reduce((s,p)=>s+p.length,0)
  let saveDenied='NO_REJECTION',inspectDenied='NO_REJECTION'
  try{await v61.saveEditableArchive(data.board,{limits:{points:points-1}})}catch(e){saveDenied=e.name+':'+e.message+':'+String(e)}
  const updated=await v61.saveEditableArchive(receipt.board,{limits:{points}}),checked=await v61.inspectEditableArchive(updated,{limits:{points}})
  try{await v61.inspectEditableArchive(updated,{limits:{points:points-1}})}catch(e){inspectDenied=e.name+':'+e.message+':'+String(e)}
  const imported=await v61.importEditableArchive(checked)
  const copied=await v61.copyBoard(oldBoard.id,data.board.revision),deleted=await v61.trashBoard(copied.id,copied.revision),restored=await v61.restoreBoard(copied.id,deleted.revision)
  const all=await Promise.all([oldBoard.id,imported.id,restored.id].map(id=>v61.loadScene(id)))
  const world=(n,paths)=>paths.map(part=>part.map(p=>[n.x+p.x,n.y+p.y,p.p]))
  return {versions:[inspected.info.formatVersion,untouched.info.formatVersion,checked.info.formatVersion],oldHadBase:Object.hasOwn(old,'basePaths'),
   oldWorld:world(old,old.paths),baseWorld:world(stroke,stroke.basePaths),paths:stroke.paths,base:stroke.basePaths,points,oldDenied,saveDenied,inspectDenied,
   records:all.map(s=>s.nodes[0])}
 },fixture)
 assert.deepEqual(result.versions,[1,1,2]);assert.equal(result.oldHadBase,false)
 assert.equal(result.points,12);assert.match(result.oldDenied,/点数/);assert.match(result.saveDenied,/点数/);assert.match(result.inspectDenied,/点数/)
 for(let i=0;i<result.oldWorld.length;i++)for(let j=0;j<result.oldWorld[i].length;j++)
   assert.ok(result.oldWorld[i][j].every((v,k)=>Math.abs(v-result.baseWorld[i][j][k])<=1e-7))
 assert.deepEqual(result.paths.map(p=>p.map(q=>q.p)),result.base.map(p=>p.map(q=>q.p)))
 assert.equal(new Set(result.records.map(r=>r.id)).size,3)
 for(const row of result.records)for(const k of ['x','y','width','height','brush','paths','basePaths'])assert.deepEqual(row[k],result.records[0][k])
})

test('保留的基准坐标不会进入 PNG/JPG/SVG/PDF 或缩略图边界；基准独占区域不能分享',async t=>{
 const p=await page(t)
 const result=await p.evaluate(async()=>{
  const b=await v61.createBoard('合成未平滑基准保护'),n={...v61.createNode('stroke',b.id,{x:0,y:0,width:1000,height:900}),
   brush:{kind:'highlighter',version:1,color:'#00bb00',width:8,opacity:.6,smoothing:.8,sensitivity:.5,pressure:true,seed:170},
   paths:[[{x:20,y:30,p:.3},{x:50,y:30,p:.4},{x:80,y:30,p:.5}],[{x:20,y:60,p:.8},{x:50,y:60,p:.85},{x:80,y:60,p:.9}]],
   basePaths:[[{x:20,y:30,p:.3},{x:820,y:730,p:.4},{x:80,y:30,p:.5}],[{x:20,y:60,p:.8},{x:880,y:760,p:.85},{x:80,y:60,p:.9}]]}
  const copy={...n};delete copy.basePaths
  const snap=node=>({nodes:[node],edges:[],groups:[]}),read=async()=>null
  const a=v61.buildExportScene(snap(n),{kind:'whole'}),d=v61.buildExportScene(snap(copy),{kind:'whole'})
  const render=async scene=>Promise.all([
   v61.renderRaster(scene,read,{width:140,height:100},'png'),
   v61.renderRaster(scene,read,{width:140,height:100},'jpg'),
   v61.renderSvg(scene,read,{width:140,height:100}),
   v61.renderPdf(scene,read,{...v61.defaultPdfOptions(),dpi:144})
  ])
  const files=await render(a),clean=await render(d)
  const identical=await Promise.all(files.map(async(f,i)=>{
   const x=new Uint8Array(await f.arrayBuffer()),y=new Uint8Array(await clean[i].arrayBuffer());return x.length===y.length&&x.every((v,j)=>v===y[j])
  }))
  let denied=false
  try{v61.buildExportScene(snap(n),{kind:'region',bounds:{left:810,top:720,right:900,bottom:780}})}catch(e){denied=/没有可见内容/.test(e.message)}
  const receipt=await v61.commitScene(b.id,b.revision,{changes:[{before:null,after:n}]})
  const plan=v61.thumbnailPlan([n],[],[]),thumb=await v61.renderBoardThumbnail(receipt.board,new AbortController().signal),im=await createImageBitmap(thumb),ctx=new OffscreenCanvas(im.width,im.height).getContext('2d')
  ctx.drawImage(im,0,0);im.close();const rgba=ctx.getImageData(0,0,320,180).data
  let green=0;for(let i=0;i<rgba.length;i+=4)if(rgba[i+1]-rgba[i]>40&&rgba[i+1]-rgba[i+2]>45)green++
  const src=await files[2].text()
  return {identical,denied,bounds:a.bounds,scale:plan.scale,green,source:src.replace(/data:image[^"]+/g,'data:GENERATED')}
 })
 assert.deepEqual(result.identical,[true,true,true,true]);assert.ok(result.denied)
 assert.deepEqual(result.bounds,{left:16,top:26,right:84,bottom:64})
 assert.ok(result.scale>2&&result.green>100,JSON.stringify(result))
 assert.doesNotMatch(result.source,/basePaths|820|880|730|760/)
})
