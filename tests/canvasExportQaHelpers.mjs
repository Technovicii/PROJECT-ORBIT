// Synthetic offline board and independent file readers. Production UI tests click
// normal controls and read the actual download, never a test-only implementation.
import assert from 'node:assert/strict'
import { readFile,mkdir,writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { build } from 'vite'
import { origin,profile } from './browserProfile.mjs'
import { fixturePage } from './reminderFixture.mjs'
import { attachService } from './canvasBoardManagementHelpers.mjs'
import { button,start,open,named,idleFrame } from './canvasBrowserHelpers.mjs'

const moduleSource = ['export * from "./src/canvas/exportScene.ts"','export * from "./src/canvas/exportRender.ts"',
  'export * from "./src/canvas/exportPdf.ts"','export * from "./src/canvas/editableArchive.ts"',
  'export * from "./src/canvas/imageAssets.ts"'].join(';')
let services
export async function v6Service(p) {
  if(!services)services=(async()=>{
    const virtual=resolve('canvas-export-test-fixture.js')
    const out=await build({configFile:false,logLevel:'error',plugins:[{name:'qa-local-v6',resolveId(id){if(id===virtual)return virtual},load(id){if(id===virtual)return moduleSource}}],build:{write:false,
      lib:{entry:virtual,name:'qaV6',formats:['iife']}}})
    return (Array.isArray(out)?out[0]:out).output.find(x=>x.type==='chunk').code
  })()
  await p.addScriptTag({content:await services})
}
export async function board(t,width=1440,go=false) {
  const s=await profile(t,width,false),p=s.page
  await p.setViewportSize({width,height:width<=480?720:900})
  await p.emulateMedia({colorScheme:width<=480?'dark':'light',reducedMotion:'reduce'})
  await fixturePage(p);await attachService(p);await v6Service(p)
  const ids=await p.evaluate(async()=>{
    const b=await ops.createBoard('风帆设计 · 交付样张')
    const group=ops.createGroup(b.id,'图版与说明'),nodes=[],edges=[],ids={board:b.id,group:group.id}
    // Oriented original is 120×320, 90° clockwise into 320×120. Magenta
    // occupies the right half only. The preview intentionally differs from it.
    const c=document.createElement('canvas');c.width=120;c.height=320
    const g=c.getContext('2d')
    g.fillStyle='#008580';g.fillRect(0,0,120,320)
    g.fillStyle='#ee00d4';g.fillRect(0,0,120,160)
    g.fillStyle='#e0ede0';g.beginPath();g.moveTo(72,286);g.lineTo(30,220);g.lineTo(72,220);g.fill()
    const jpeg=await new Promise(r=>c.toBlob(r,'image/jpeg',.97)),raw=new Uint8Array(await jpeg.arrayBuffer())
    const exif=new Uint8Array([255,225,0,34,69,120,105,102,0,0,73,73,42,0,8,0,0,0,1,0,18,1,3,0,1,0,0,0,6,0,0,0,0,0,0,0])
    const original=new Blob([raw.subarray(0,2),exif,raw.subarray(2)],{type:'image/jpeg'})
    const asset={...await qaV6.prepareCanvasImage(original),id:crypto.randomUUID(),boardId:b.id}
    ids.asset=asset.id
    const node=(key,kind,x,y,w,h,extra={})=>{
      const n=Object.assign(ops.createNode(kind,b.id,{x,y,width:w,height:h},nodes.length),extra)
      nodes.push(n);ids[key]=n.id;return n
    }
    const pic=node('image','image',-240,-40,320,120,{assetId:asset.id,alt:'设计照片',groupId:group.id})
    const text=node('text','text',-240,-150,360,60,{text:'风帆结构 · 研究图版',bold:true,color:'#203653',groupId:group.id})
    node('repeat','image',330,130,80,30,{assetId:asset.id,alt:'局部参考'})
    node('locked','shape',135,-70,85,70,{locked:true,fill:'#176573',stroke:'#176573',text:'定稿'})
    node('hidden','note',-170,-20,120,45,{hidden:true,fill:'#fff1b5',text:'QA-HIDDEN-DRAFT-38'})
    const root=node('root','mind',110,65,160,52,{collapsed:true,text:'结构说明'})
    node('folded','mind',260,265,130,42,{parentId:root.id,text:'QA-FOLDED-LEAF-64'})
    const ink=node('ink','stroke',-170,100,200,52)
    ink.brush={...ink.brush,width:9,pressure:true,color:'#cc4938',sensitivity:.7}
    ink.paths=[[{x:9,y:32,p:.2},{x:72,y:12,p:.9},{x:151,y:35,p:.4},{x:193,y:15,p:.7}]]
    const ep=(n,anchor)=>({kind:'node',nodeId:n.id,anchor})
    const addEdge=(k,a,z,extra)=>{const e=Object.assign(ops.createEdge(b.id,a,z),extra);edges.push(e);ids[k]=e.id}
    addEdge('internal',ep(text,'bottom'),ep(pic,'top'),{label:'设计线',path:'curve'})
    addEdge('external',ep(pic,'right'),ep(root,'left'),{label:'方案标注',path:'elbow'})
    await ops.commitScene(b.id,b.revision,{changes:nodes.map(after=>({before:null,after})),edgeChanges:edges.map(after=>({before:null,after})),groupChanges:[{before:null,after:group}],assets:[asset]})
    return ids
  })
  if(go)await openBoard(p,ids.board)
  return {...s,ids}
}
export async function openBoard(p,id) {
  await start(p);await open(p,id);await named(p).waitFor()
  if(await button(p,'关闭操作提示').isVisible())await button(p,'关闭操作提示').click()
  await idleFrame(p)
}
export async function popup(p,what='导出作品'){
  await button(p,'导出').click();await p.getByRole('menuitem',{name:what,exact:true}).click()
  const d=p.getByRole('dialog',{name:what,exact:true});await d.waitFor();return d
}
export async function downloaded(p,click){
  const [dl]=await Promise.all([p.waitForEvent('download',{timeout:35000}),click()])
  const path=await dl.path();assert.ok(path);return {filename:dl.suggestedFilename(),bytes:await readFile(path)}
}
export async function downloadFallback(p){
  await p.addInitScript(()=>{Object.defineProperty(window,'showSaveFilePicker',{value:undefined,configurable:true})})
  await p.evaluate(()=>{Object.defineProperty(window,'showSaveFilePicker',{value:undefined,configurable:true})})
}
export async function installPdfReader(p){
  // Only the existing vendored PDF.js decoder and parser worker are served.
  for(const file of ['pdf.min.mjs','pdf.worker.min.mjs'])await p.route(origin+'/qa/'+file,r=>r.fulfill({path:resolve('node_modules/pdfjs-dist/build/'+file),contentType:'application/javascript'}))
  await p.evaluate(async base=>{
    const pdfjs=await import(base+'/qa/pdf.min.mjs')
    pdfjs.GlobalWorkerOptions.workerSrc=base+'/qa/pdf.worker.min.mjs'
    window.readQaPdf=async bytes=>{
      const task=pdfjs.getDocument({data:bytes,useWorkerFetch:false,disableWorkerRendering:true,stopAtErrors:true,verbosity:0})
      const doc=await task.promise,arr=[]
      try{
        for(let i=1;i<=doc.numPages;i++){
          const page=await doc.getPage(i),v=page.getViewport({scale:1}),canvas=document.createElement('canvas')
          canvas.width=Math.ceil(v.width);canvas.height=Math.ceil(v.height)
          const ctx=canvas.getContext('2d',{willReadFrequently:true})
          await page.render({canvas,canvasContext:ctx,viewport:v}).promise
          const text=await page.getTextContent(),ops=await page.getOperatorList(),names=new Map(Object.entries(pdfjs.OPS).map(([k,v])=>[v,k]))
          arr.push({page:i,width:v.width,height:v.height,text:text.items.map(x=>x.str).join(''),operators:ops.fnArray.map(code=>names.get(code)),canvas,ctx})
        }
        return arr
      }finally{await task.destroy()}
    }
  },origin)
}

// Optional acceptance artifacts, all from actual generated files with synthetic data.
export async function outputFile(name,bytes){
  const dir=process.env.ORBIT_CANVAS_SCREENSHOTS;if(!dir)return
  await mkdir(dir,{recursive:true});await writeFile(resolve(dir,name),bytes)
}
