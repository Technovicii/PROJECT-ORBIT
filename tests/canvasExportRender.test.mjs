import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { build } from 'vite'
import { chromium } from 'playwright-core'
import { buildExportScene } from '../src/canvas/exportScene.ts'
import { planExportSize } from '../src/canvas/exportRender.ts'
import { createNode } from '../src/canvas/nodes.ts'
import { createEdge } from '../src/canvas/edges.ts'

const board='QA', shape=(id,x,y,props={})=>({...createNode('shape',board,{x,y,width:100,height:60}),id,text:'',fill:'#76be96',...props})
test('可见选择组、双端内部连线和折叠导图，隐藏节点不带入；快照命令不随原模型改变',()=>{
 const a=shape('a',-350,-200,{groupId:'g',locked:true}),b=shape('b',-100,-200,{groupId:'g'}),outside=shape('out',900,400)
 const hidden=shape('hide',3900,1,{hidden:true}),mind={...createNode('mind',board,{x:0,y:0}),id:'root',collapsed:true,text:''}
 const child={...mind,id:'child',parentId:'root',x:4000,y:1}
 const link=(from,to)=>createEdge(board,{kind:'node',nodeId:from,anchor:'right'},{kind:'node',nodeId:to,anchor:'left'})
 const data={nodes:[a,b,outside,hidden,mind,child],edges:[link('a','b'),link('b','out')],groups:[{id:'g',name:'QA',boardId:board,revision:'r'}]}
 const scene=buildExportScene(data,{kind:'selection',keys:['group:g']})
 assert.equal(scene.commands.length,4); assert.deepEqual(scene.bounds,{left:-351,top:-201,right:1,bottom:-139})
 const whole=buildExportScene(data,{kind:'whole'});assert.equal(whole.commands.length,8);assert.equal(whole.bounds.right,1001)
 const original=JSON.stringify(scene);a.x=66;a.fill='#000000';assert.equal(JSON.stringify(scene),original)
 assert.ok(Object.isFrozen(scene.commands)&&Object.isFrozen(scene.commands[0].bounds))
 assert.throws(()=>buildExportScene(data,{kind:'selection',keys:[]}),/没有/)
})
test('长宽、像素和缓冲预检在分配之前，允许等比缩至安全宽度',()=>{
 const b={left:-1000,top:0,right:200000,bottom:240}
 assert.throws(()=>planExportSize(b,{scale:1}),/8192/);assert.throws(()=>planExportSize(b,{width:-1}),/无效/)
 assert.equal(planExportSize(b,{width:1600}).height,2)
 assert.throws(()=>planExportSize({left:0,top:0,right:4080,bottom:4080}),/1600 万/)
 const p=planExportSize({left:0,top:0,right:300,bottom:200},{scale:3})
 assert.equal(p.width,900);assert.equal(p.height,600);assert.ok(p.workingBytes>=900*600*16)
})
let bundle,browser
before(async()=>{
 const result=await build({configFile:false,logLevel:'error',build:{write:false,lib:{entry:resolve('tests/canvasExportRenderHarness.mjs'),name:'renderQA',formats:['iife']}}})
 bundle=(Array.isArray(result)?result[0]:result).output.find(x=>x.type==='chunk').code
 browser=await chromium.launch(process.env.ORBIT_TEST_BROWSER_PATH?{executablePath:process.env.ORBIT_TEST_BROWSER_PATH}:{channel:'msedge'})
})
after(()=>browser?.close())
test('离线浏览器：裁切 PNG/JPG/SVG 实际像素与 EXIF 转向；局部 SVG 不携带裁切外文本、图片像素、原始元数据或私有 ID',async t=>{
 const context=await browser.newContext({offline:true});t.after(()=>context.close())
 const requests=[];await context.route(/^https?:/,r=>{requests.push(r.request().url());return r.abort()})
 const page=await context.newPage();await page.addScriptTag({content:bundle})
 const r=await page.evaluate(async()=>{
  const {buildExportScene,renderRaster,renderSvg,createNode}=renderQA
  const canvas=document.createElement('canvas');canvas.width=64;canvas.height=32
  const ctx=canvas.getContext('2d');ctx.fillStyle='red';ctx.fillRect(0,0,32,32);ctx.fillStyle='blue';ctx.fillRect(32,0,32,32)
  const jpg=await new Promise(r=>canvas.toBlob(r,'image/jpeg',1)),bytes=new Uint8Array(await jpg.arrayBuffer())
  const exif=new Uint8Array([0xff,0xe1,0,34,69,120,105,102,0,0,73,73,42,0,8,0,0,0,1,0,18,1,3,0,1,0,0,0,6,0,0,0,0,0,0,0])
  const original=new Blob([bytes.slice(0,2),exif,bytes.slice(2)],{type:'image/jpeg'})
  const assetId='PRIVATE_ASSET_TOKEN',n={...createNode('image','QA',{x:-20,y:-15,width:32,height:64}),assetId,alt:'PRIVATE_ALT_CONTENT'}
  const outside={...createNode('text','QA',{x:210,y:0}),text:'CROP_OUTSIDE_SECRET'},hidden={...outside,id:'hidden',hidden:true,x:-10,text:'HIDDEN_SECRET'}
  const escaped={...createNode('note','QA',{x:50,y:0,width:140,height:50}),text:'A&B <中文>'}
  const snapshot={nodes:[n,outside,hidden,escaped],edges:[],groups:[]}
  const read=async()=>({id:assetId,blob:original}),crop={left:-26,top:-20,right:16,bottom:12}
  const scene=buildExportScene(snapshot,{kind:'region',bounds:crop})
  const p=await renderRaster(scene,read,{width:42,height:32},'png'),j=await renderRaster(scene,read,{width:42,height:32},'jpg')
  const svg=await renderSvg(scene,read,{width:42,height:32}),source=await svg.text()
  const all=await (await renderSvg(buildExportScene(snapshot,{kind:'whole'}),read,{width:530,height:130})).text()
  async function decode(blob,coords){
    const url=URL.createObjectURL(blob),im=new Image()
    try{im.src=url;await im.decode();const cv=document.createElement('canvas');cv.width=im.naturalWidth;cv.height=im.naturalHeight
      const c=cv.getContext('2d');c.drawImage(im,0,0)
      return {w:cv.width,h:cv.height,values:coords.map(([x,y])=>Array.from(c.getImageData(x,y,1,1).data)),data:Array.from(c.getImageData(0,0,cv.width,cv.height).data)}
    }finally{URL.revokeObjectURL(url)}
  }
  const coords=[[2,2],[15,12]],pc=await decode(p,coords),jc=await decode(j,coords),sc=await decode(svg,coords)
  const inner=source.match(/href="data:image\/png;base64,([^"]+)"/)[1]
  const sanitized=Uint8Array.from(atob(inner),c=>c.charCodeAt(0)),fragment=await decode(new Blob([sanitized],{type:'image/png'}),[])
  // A larger PDF page/explicit output window must still not reveal the original crop exterior.
  const pageBounds={left:-26,top:-20,right:16,bottom:50}
  const page=await renderRaster(scene,read,{width:42,height:70,bounds:pageBounds},'png'),pagePx=await decode(page,[[15,59]])
  return {pc:pc.values,jc:jc.values,sc:sc.values,dimensions:[[pc.w,pc.h],[jc.w,jc.h],[sc.w,sc.h]],same:pc.data.every((x,i)=>Math.abs(x-sc.data[i])<4),
    hidden:/PRIVATE_|CROP_OUTSIDE_SECRET|HIDDEN_SECRET|foreignObject|<script/i.test(source),xml:all.includes('A&amp;B &lt;中文&gt;')&&!all.includes('HIDDEN_SECRET')&&!all.includes('PRIVATE_'),
    noBlue:fragment.data.every((v,i,a)=>i%4!==2||!a[i+1]||v<a[i-2]+20),inner:[fragment.w,fragment.h],
    exif:new TextDecoder().decode(sanitized).includes('Exif'),pagePx:pagePx.values[0]}
 })
 assert.deepEqual(r.dimensions,[[42,32],[42,32],[42,32]]);assert.deepEqual(r.pc[0],[0,0,0,0])
 assert.ok(r.jc[0].slice(0,3).every(x=>x>235),JSON.stringify(r));assert.ok(r.pc[1][0]>245&&r.pc[1][2]<12)
 assert.deepEqual(r.sc,r.pc);assert.equal(r.same,true);assert.equal(r.hidden,false);assert.equal(r.xml,true)
 assert.deepEqual(r.inner,[32,27]);assert.equal(r.noBlue,true);assert.equal(r.exif,false);assert.equal(r.pagePx[3],0);assert.deepEqual(requests,[])
})
test('取消、原图缺失、空心图形内部的空区域均拒绝生成（包括白底 JPG 和 SVG）',async t=>{
 const p=await browser.newPage();t.after(()=>p.close());await p.addScriptTag({content:bundle})
 const ok=await p.evaluate(async()=>{
  const {buildExportScene,renderRaster,renderSvg,createNode}=renderQA
  const n=createNode('shape','b',{x:0,y:0,width:100,height:100}),image=createNode('image','b',{x:0,y:0,width:100,height:100})
  const b={left:10,top:10,right:90,bottom:90},options={width:80,height:80},read=async()=>null
  const build=n=>buildExportScene({nodes:[n],edges:[],groups:[]},{kind:'region',bounds:b})
  const failures=[]
  for(const f of [()=>renderRaster(build(n),read,options,'jpg'),()=>renderSvg(build(n),read,options),()=>renderRaster(build(image),read,options,'png'),
    ()=>renderRaster(build(n),read,{...options,signal:AbortSignal.abort()},'png')]){
    try{await f();failures.push('NO_ERROR')}catch(e){failures.push(e.name+' '+e.message)}
  }
  return failures
 })
 assert.match(ok[0],/没有可见像素/);assert.match(ok[1],/没有可见像素/);assert.match(ok[2],/原图缺失/);assert.match(ok[3],/AbortError/)
})
test('荧光笔实像素、原生矢量、点阵、UTF-8 中文换行、不可见零透明笔迹，以及大图工作量实测',async t=>{
 const p=await browser.newPage();t.after(()=>p.close());await p.addScriptTag({content:bundle})
 const out=await p.evaluate(async()=>{
  const {buildExportScene,renderRaster,renderSvg,createNode,planExportSize}=renderQA
  const mk=(id)=>({...createNode('stroke','b',{x:10,y:10,width:120,height:28}),id,
    brush:{kind:'highlighter',version:1,width:12,color:'#00aa55',opacity:.4,smoothing:0,sensitivity:.5,pressure:false,seed:0},
    paths:[[{x:10,y:14,p:.5},{x:90,y:14,p:.5},{x:10,y:14,p:.5}]]})
  const a=mk('A'),b=mk('B');b.x+=45;b.z=1
  const invisible=mk('secret');invisible.x=6000;invisible.brush.opacity=0
  const text={...createNode('note','b',{x:70,y:60,width:72,height:55}),text:'中文 文档\n研究'}
  const shapes=Array.from({length:32},(_,i)=>({...createNode('shape','b',{x:3+24*(i%8),y:170+20*Math.floor(i/8),width:24,height:24}),fill:'#2f5879',z:i}))
  const scene=buildExportScene({nodes:[a,b,invisible,text,...shapes],edges:[],groups:[]},{kind:'whole'})
  const opt={width:230,height:280,bounds:{left:0,top:0,right:230,bottom:280}}
  const read=async()=>null,started=performance.now(),png=await renderRaster(scene,read,opt,'png'),smallMs=performance.now()-started
  const grid=await renderRaster(scene,read,{...opt,grid:true},'png'),svg=await renderSvg(scene,read,opt),xml=await svg.text()
  async function value(blob,x,y){const im=await createImageBitmap(blob);try{const c=new OffscreenCanvas(im.width,im.height).getContext('2d');c.drawImage(im,0,0);return Array.from(c.getImageData(x,y,1,1).data)}finally{im.close()}}
  const big={width:3072,height:2048,bounds:opt.bounds};const t=performance.now()
  const file=await renderRaster(scene,read,big,'png'),largeMs=performance.now()-t
  return {alpha:[(await value(png,30,24))[3],(await value(png,80,24))[3]],dots:[(await value(grid,24,48))[3],(await value(png,24,48))[3]],
    isVector:xml.includes('<path')&&xml.includes('opacity="0.4"')&&!xml.includes('<image'),excl:scene.bounds.right<210,lines:scene.commands.filter(o=>o.kind==='text').length,
    performance:{smallMs,smallBytes:png.size,largeMs,largeBytes:file.size,largeWidth:big.width,largeHeight:big.height,
    workingBytes:planExportSize({left:0,top:0,right:3072,bottom:2048},{scale:1}).workingBytes}}
 })
 assert.ok(Math.abs(out.alpha[0]-102)<=1&&Math.abs(out.alpha[1]-163)<=1);assert.ok(out.dots[0]>0&&out.dots[1]===0)
 assert.ok(out.isVector&&out.excl&&out.lines>=3,JSON.stringify(out));t.diagnostic(JSON.stringify(out.performance))
})
test('后台读取原图期间取消会立即终止作业，迟到的资源不影响重试',async t=>{
 const p=await browser.newPage();t.after(()=>p.close());await p.addScriptTag({content:bundle})
 const r=await p.evaluate(async()=>{
  const {buildExportScene,renderRaster,createNode}=renderQA
  const image=createNode('image','b',{x:0,y:0,width:40,height:40});image.assetId='local-file'
  const scene=buildExportScene({nodes:[image],edges:[],groups:[]},{kind:'whole'})
  let finish,start;const waiting=new Promise(r=>start=r)
  const read=()=>{start();return new Promise(r=>finish=r)}
  const c=new AbortController(),job=renderRaster(scene,read,{width:40,height:40,signal:c.signal},'png').then(()=>false,e=>e.name)
  await waiting;c.abort();const stopped=await job;finish(null)
  const canvas=new OffscreenCanvas(5,5),ctx=canvas.getContext('2d');ctx.fillRect(0,0,5,5)
  const blob=await canvas.convertToBlob(),result=await renderRaster(scene,async()=>({id:image.assetId,blob}),{width:40,height:40},'png')
  return [stopped,result.size]
 })
 assert.equal(r[0],'AbortError');assert.ok(r[1]>0)
})
