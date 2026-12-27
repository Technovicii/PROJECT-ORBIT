import assert from 'node:assert/strict'
import test from 'node:test'
import {readFile} from 'node:fs/promises'
import {profile,origin} from './browserProfile.mjs'
import {mediaPdf,readPdf} from './laboratoryMediaFixtures.mjs'
const btn=(p,name)=>p.getByRole('button',{name,exact:true})
async function enter(t,width=1440,{offlinePrep=false}={}){
 const {page:p}=await profile(t,width,false)
 await p.addInitScript(()=>{
  Object.defineProperty(window,'showSaveFilePicker',{configurable:true,value:undefined})
  const Native=window.Worker
  window.__pdfWorkers=0
  window.Worker=class extends Native{
   constructor(...args){super(...args);window.__pdfWorkers++;this.live=true}
   terminate(){if(this.live){this.live=false;window.__pdfWorkers--}super.terminate()}
  }
 })
 await p.goto(origin);await p.locator('.module-card[data-module="laboratory"]').click()
 if(offlinePrep){
  await btn(p,'准备离线使用').click()
  await p.getByText('本页工具资源已就绪，可断网使用。',{exact:true}).waitFor({timeout:90000})
  // Page-specific route wins over context's dist fixture. From here on, even build assets are unavailable.
  const requests=[]
  await p.route(/^https?:/,route=>{requests.push(route.request().url());return route.abort()})
  t.after(()=>assert.deepEqual(requests,[],'预热后没有任何 HTTP 请求'))
 }
 await btn(p,'PDF 工具').click()
 await p.getByLabel('选择 PDF 文件',{exact:true}).waitFor()
 return p
}
const file=(name,buffer)=>({name,mimeType:'application/pdf',buffer})
const upload=async(p,files)=>p.getByLabel('选择 PDF 文件',{exact:true}).setInputFiles(files)
const message=p=>p.locator('.lab-pdf .pdf-message')
async function text(p,s){await message(p).filter({hasText:s}).waitFor({timeout:50000})}
async function generate(p){await btn(p,'生成 PDF').click();await text(p,'尚未保存')}
async function download(p){
 const d=p.waitForEvent('download');await btn(p,'保存结果').click();const download=await d
 assert.equal(await download.failure(),null);return readFile(await download.path())
}
test('PDF 离线生产页面：多源次序、复制后文本/路径/尺寸保留，区间错误、撤销和清空',{timeout:150000},async t=>{
 const p=await enter(t),a=mediaPdf('A',2),b=mediaPdf('B',2),a0=Buffer.from(a),b0=Buffer.from(b)
 await upload(p,[file('A.pdf',a),file('B.pdf',b)]);await text(p,'已加入 2 份')
 const up=btn(p,'上移 B.pdf 原第 2 页')
 for(let i=0;i<3;i++)await up.click()
 await btn(p,'移除 B.pdf 原第 1 页').click();assert.equal(await p.locator('.pdf-card').count(),3)
 await btn(p,'撤销移除').click();assert.equal(await p.locator('.pdf-card').count(),4)
 await btn(p,'移除 B.pdf 原第 1 页').click()
 await generate(p)
 const merged=await readPdf(await download(p))
 const A=await readPdf(a),B=await readPdf(b)
 assert.deepEqual(merged,[B[1],A[0],A[1]]);assert.ok(merged.every(x=>x.vector));assert.deepEqual(a,a0);assert.deepEqual(b,b0)
 await p.getByLabel('操作模式',{exact:true}).selectOption('extract');assert.equal(await btn(p,'生成 PDF').isDisabled(),true)
 const expr=p.getByLabel('页码表达式',{exact:true});await expr.fill('3-1');await btn(p,'应用页码选择').click();await text(p,'逆序')
 await expr.fill('1,2');await btn(p,'应用页码选择').click();await text(p,'已选择 2 页')
 await btn(p,'选择 B.pdf 原第 2 页').click() // Leave only A1 selected for the 90-degree increment.
 await btn(p,'选中页顺时针 90°').click()
 await btn(p,'选择 B.pdf 原第 2 页').click() // Re-select B2; extract in queue order, not click order.
 await generate(p)
 assert.deepEqual(await readPdf(await download(p)),[B[1],{...A[0],angle:(A[0].angle+90)%360}])
 p.once('dialog',d=>d.dismiss());await btn(p,'清空工作台').click();assert.equal(await p.locator('.pdf-card').count(),3)
 p.once('dialog',d=>d.accept());await btn(p,'清空工作台').click();await text(p,'已清空')
 await p.waitForFunction(()=>window.__pdfWorkers===0)
})
test('PDF 加密/损坏拒绝、100 页缩略窗口、取消后重跑、不留工作线程（320px）',{timeout:180000},async t=>{
 const p=await enter(t,320)
 const encrypted=Buffer.from(await readFile(new URL('./fixtures/laboratory-static-encrypted.base64',import.meta.url),'utf8'),'base64')
 await upload(p,[file('locked.pdf',encrypted),file('broken.pdf',Buffer.from('broken'))]);await text(p,'加密');await text(p,'文件损坏')
 assert.equal(await p.locator('.pdf-card').count(),0)
 const f=file('100.pdf',mediaPdf('S',100))
 await upload(p,[f]);await btn(p,'取消当前操作').click();await text(p,'已取消')
 await upload(p,[f]);await text(p,'已加入 1 份')
 assert.equal(await p.locator('.pdf-card').count(),8)
 await btn(p,'下一组页面').click();await btn(p,'选择 100.pdf 原第 9 页').waitFor()
 await p.getByLabel('操作模式',{exact:true}).selectOption('split')
 await p.getByLabel('拆分方式',{exact:true}).selectOption('ranges')
 await p.getByLabel('拆分区间',{exact:false}).fill('3-5;1-2')
 await generate(p);await btn(p,'保存结果（ZIP）').waitFor()
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
 p.once('dialog',d=>d.accept());await btn(p,'清空工作台').click();await text(p,'已清空');await p.waitForFunction(()=>window.__pdfWorkers===0)
})

test('PDF 预热后切断全部 HTTP，首次进入/字库缩略/输出及下载均可使用',{timeout:180000},async t=>{
 const p=await enter(t,1440,{offlinePrep:true}),data=mediaPdf('F',2)
 await upload(p,[file('fonts.pdf',data)]);await text(p,'已加入 1 份')
 // Verify pixels, not just dimensions or loading text: includes a vector rectangle and actual rendered content.
 await p.waitForFunction(()=>{
  const canvas=document.querySelector('.pdf-paper canvas');if(!canvas||canvas.width<100||canvas.height<100)return false
  const rgba=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data
  for(let i=0;i<rgba.length-4;i+=4){if(rgba[i+3]>250&&rgba[i]+rgba[i+1]+rgba[i+2]<490&&rgba[i+2]>rgba[i]+25)return true}
  return false
 },undefined,{timeout:40000})
 await btn(p,'全部顺时针 90°').click()
 await generate(p)
 assert.deepEqual(await readPdf(await download(p)),(await readPdf(data)).map(x=>({...x,angle:(x.angle+90)%360})))
 await btn(p,'工具实验室').click()
 await p.waitForFunction(()=>window.__pdfWorkers===0)
})
test('PDF 保存进入原生 OPFS close 发布阶段后取消：以实际结果为准，不能误报未保存；关闭失败也不能伪装成取消',{timeout:180000},async t=>{
 const p=await enter(t),source=mediaPdf('C',2)
 await upload(p,[file('source.pdf',source)]);await text(p,'已加入 1 份')
 await generate(p)
 // Only replace the system picker interaction. The write/close/abort are native OPFS methods.
 await p.evaluate(async()=>{
  const dir=await navigator.storage.getDirectory(),target=await dir.getFileHandle('result.pdf',{create:true})
  window.__pdfTarget=target;window.__pdfPhase='idle';window.__pdfCloseError=false
  const initial=await target.createWritable();await initial.write('prior result');await initial.close()
  Object.defineProperty(window,'showSaveFilePicker',{configurable:true,value:()=>({
   name:target.name,async createWritable(){
    const native=await target.createWritable()
    return {write:blob=>native.write(blob),abort:()=>native.abort(),async close(){
     window.__pdfPhase='closing'
     await new Promise(resolve=>{window.__pdfClose=resolve})
     if(window.__pdfCloseError)throw new DOMException('synthetic quota test','QuotaExceededError')
     await native.close();window.__pdfPhase='committed'
    }}
   }
  })})
 })
 await btn(p,'保存结果').click();await p.waitForFunction(()=>window.__pdfPhase==='closing')
 await btn(p,'取消当前操作').click();await p.evaluate(()=>window.__pdfClose());await text(p,'已保存新副本。')
 const before=Buffer.from(await p.evaluate(async()=>Array.from(new Uint8Array(await(await window.__pdfTarget.getFile()).arrayBuffer()))))
 assert.deepEqual(await readPdf(before),await readPdf(source))
 await p.evaluate(()=>{window.__pdfCloseError=true;window.__pdfPhase='idle'})
 await btn(p,'保存结果').click();await p.waitForFunction(()=>window.__pdfPhase==='closing')
 await btn(p,'取消当前操作').click();await p.evaluate(()=>window.__pdfClose());await text(p,'保存失败')
 assert.doesNotMatch(await message(p).textContent(),/已取消/)
 const after=Buffer.from(await p.evaluate(async()=>Array.from(new Uint8Array(await(await window.__pdfTarget.getFile()).arrayBuffer()))))
 assert.deepEqual(after,before)
})

function featurePdf({catalog='',page='',contents='',more=[]}={}){
 // Independent fixture bytes: ordinary xref table; no implementation library constructs these PDFs.
 const obj=[null,'<< /Type /Catalog /Pages 2 0 R '+catalog+' >>','<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 250 310] /Resources << >> /Contents 4 0 R '+page+' >>',
  '<< /Length 0 '+contents+' >>\nstream\nendstream',...more]
 let data='%PDF-1.4\n';const offsets=[]
 for(let i=1;i<obj.length;i++){offsets.push(data.length);data+=i+' 0 obj\n'+obj[i]+'\nendobj\n'}
 const start=data.length
 return Buffer.from(data+'xref\n0 '+obj.length+'\n0000000000 65535 f \n'+offsets.map(x=>String(x).padStart(10,'0')+' 00000 n \n').join('')+
 'trailer\n<< /Size '+obj.length+' /Root 1 0 R >>\nstartxref\n'+start+'\n%%EOF\n','ascii')
}
test('PDF 双重静态预检拒绝脚本、间接签名、链接、附件、外部文件流和可选图层；合成静态页仍可写出',{timeout:180000},async t=>{
 const p=await enter(t)
 const files=[
  file('script.pdf',featurePdf({catalog:'/Open#41ction 5 0 R',more:['<< /S /Java#53cript /JS (void 0) >>']})),
  file('signature.pdf',featurePdf({catalog:'/AcroForm << /Fields [5 0 R] >>',more:['<< /FT /Sig /T (Synthetic) /V 6 0 R >>','<< /Type /Sig /ByteRange [0 1 2 3] >>']})),
  file('link.pdf',featurePdf({page:'/Annots 5 0 R',more:['[6 0 R]','<< /Type /Annot /Subtype /Link /Rect [0 0 10 10] /A << /S /URI /URI (https://fixture.invalid) >> >>']})),
  file('attachment.pdf',featurePdf({catalog:'/Names << /EmbeddedFiles << /Names [(sample.txt) 5 0 R] >> >>',more:['<< /Type /Filespec /F (sample.txt) /EF << /F 6 0 R >> >>','<< /Type /EmbeddedFile /Length 0 >>\nstream\nendstream']})),
  file('external.pdf',featurePdf({contents:'/F (https://fixture.invalid/sample.txt)'})),
  file('layer.pdf',featurePdf({catalog:'/OCProperties << /OCGs [5 0 R] /D << >> >>',more:['<< /Type /OCG /Name (SyntheticLayer) >>']})),
  file('static.pdf',mediaPdf('T',1))]
 await upload(p,files);await text(p,'已加入 1 份')
 for(const bad of files.slice(0,-1))await text(p,bad.name+'：')
 const msg=await message(p).textContent()
 for(const [i,reason] of [/脚本|动作/,/数字签名|表单/,/批注|链接/,/嵌入/,/外部文件流/,/图层/].entries()){
  const line=msg.split('\n').find(s=>s.startsWith(files[i].name+'：'))
  assert.match(line,reason)
 }
 assert.equal(await p.locator('.pdf-card').count(),1)
 await generate(p);assert.deepEqual(await readPdf(await download(p)),await readPdf(files.at(-1).buffer))
})
test('PDF 实际写入 Worker 中途取消不发布，随后旋转重试成功；活跃线程归零',{timeout:180000},async t=>{
 const p=await enter(t),bytes=mediaPdf('R',8)
 await upload(p,[file('eight.pdf',bytes)]);await text(p,'已加入 1 份')
 await btn(p,'全部顺时针 90°').click()
 await p.evaluate(()=>{
  window.__copyPosted=0
  const original=window.Worker.prototype.postMessage
  window.Worker.prototype.postMessage=function(data,...others){
   original.call(this,data,...others)
   if(data?.kind==='copy'){
    window.__copyPosted++
    if(window.__copyPosted===1)queueMicrotask(()=>{
     Array.from(document.querySelectorAll('.lab-pdf button')).find(x=>x.textContent==='取消当前操作')?.click()
    })
   }
  }
 })
 await btn(p,'生成 PDF').click();await text(p,'已取消')
 assert.equal(await p.evaluate(()=>window.__copyPosted),1)
 assert.ok(await btn(p,'保存结果').isDisabled())
 await generate(p)
 assert.deepEqual(await readPdf(await download(p)),(await readPdf(bytes)).map(x=>({...x,angle:(x.angle+90)%360})))
 await btn(p,'工具实验室').click();await p.waitForFunction(()=>window.__pdfWorkers===0)
})
