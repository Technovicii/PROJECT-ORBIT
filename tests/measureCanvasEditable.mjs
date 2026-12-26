// Optional engineering-package timing; all imagery and text generated here.
// ORBIT_TEST_BROWSER_PATH=... node tests/measureCanvasEditable.mjs
import {build} from 'vite'
import {chromium} from 'playwright-core'
const id='virtual:archive-measure'
const out=await build({configFile:false,logLevel:'error',plugins:[{name:'local-fixture',resolveId(v){if(v===id||v.endsWith('/'+id))return '\0'+id},load(v){
  if(v==='\0'+id)return ["export * from '/src/canvas/editableArchive';","export * from '/src/canvas/storage';","export * from '/src/canvas/nodes';","export * from '/src/canvas/imageAssets';"].join('\n')
}}],build:{write:false,lib:{entry:id,name:'work',formats:['iife']}}})
const src=(Array.isArray(out)?out[0]:out).output.find(c=>c.type==='chunk').code
const browser=await chromium.launch(process.env.ORBIT_TEST_BROWSER_PATH?{executablePath:process.env.ORBIT_TEST_BROWSER_PATH}:{channel:'msedge'})
try{for(const [width,height] of [[480,320],[3072,2048]]){
  const context=await browser.newContext({offline:true,serviceWorkers:'block'})
  const page=await context.newPage(),origin='https://orbit-synthetic-perf.test/'
  await page.route('**/*',r=>r.request().url()===origin?r.fulfill({contentType:'text/html',body:'<!doctype html><title>合成工程包资源预算</title>'}):r.abort())
  await page.goto(origin);await page.addScriptTag({content:src})
  console.log(await page.evaluate(async ([width,height])=>{
    const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height
    const ctx=canvas.getContext('2d'),img=ctx.createImageData(width,height)
    let seed=71
    for(let i=0;i<img.data.length;i+=4){
      seed=(Math.imul(seed,1664525)+1013904223)>>>0
      const v=(seed>>>24)&127;img.data[i]=v;img.data[i+1]=(v+37)%256;img.data[i+2]=202-v;img.data[i+3]=255
    }
    ctx.putImageData(img,0,0);const png=await new Promise(ok=>canvas.toBlob(ok,'image/png'));canvas.width=canvas.height=1
    const b=await work.createBoard('合成工程基准'),a={...await work.prepareCanvasImage(png),id:'original',boardId:b.id}
    const ns=Array.from({length:80},(_,i)=>({...work.createNode('note',b.id,{x:i*55,y:(i%6)*80},i),text:'合成测试第 '+i+' 条'}))
    ns.push({...work.createNode('image',b.id,{x:15,y:50,width:512,height:320},81),assetId:a.id,alt:'合成色场'})
    const result=await work.commitScene(b.id,b.revision,{changes:ns.map(after=>({before:null,after})),assets:[a]})
    const t0=performance.now(),zip=await work.saveEditableArchive(result.board),t1=performance.now()
    const handle=await work.inspectEditableArchive(zip),t2=performance.now()
    await work.importEditableArchive(handle);const t3=performance.now()
    return {fixture:width+'×'+height,nodes:handle.info.nodes,originalBytes:a.bytes,archiveBytes:zip.size,rawBytes:handle.info.bytes,
      exportMs:Math.round(t1-t0),inspectMs:Math.round(t2-t1),publishMs:Math.round(t3-t2),
      oneDecodedRgbaBytes:4*width*height}
  },[width,height]))
  await context.close()
}}finally{await browser.close()}
