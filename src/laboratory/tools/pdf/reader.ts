import {AnnotationMode,getDocument,PDFWorker,type PDFDocumentLoadingTask,type PDFDocumentProxy,type RenderTask} from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import {inspectStatic} from './copyClient'
import {PDF_LIMITS as L,wrap,type PageRef,type Source} from './model'
// Static allowlist; never turn a PDF string into a request URL.
const assets=import.meta.glob<string>([
 '/node_modules/pdfjs-dist/cmaps/*.bcmap','/node_modules/pdfjs-dist/standard_fonts/*.{ttf,pfb}',
 '/node_modules/pdfjs-dist/wasm/{jbig2,openjpeg}.wasm',
],{eager:true,query:'?url&no-inline',import:'default'})
let offline:{worker:Blob;files:Map<string,Uint8Array<ArrayBuffer>>}|undefined
let pending:Promise<void>|undefined
// Only executable support files and static fonts, never user documents. Explicit opt-in, page lifetime.
export function warmReader():Promise<void>{
 if(offline)return Promise.resolve()
 if(pending)return pending
 pending=(async()=>{
  const fetchStatic=async(url:string)=>{const r=await fetch(url,{credentials:'same-origin',redirect:'error'});if(!r.ok)throw Error('PDF 本地资源缺失');return r.arrayBuffer()}
  const worker=new Blob([await fetchStatic(workerUrl)],{type:'text/javascript'})
  const files=new Map<string,Uint8Array<ArrayBuffer>>(),urls=[...new Set(Object.values(assets))]
  let pos=0
  async function collect(){while(pos<urls.length){const url=urls[pos++];files.set(url,new Uint8Array(await fetchStatic(url)))}}
  await Promise.all([collect(),collect()]);offline={worker,files}
 })().finally(()=>{pending=undefined})
 return pending
}
function localAssets(signal:AbortSignal){return class {
 async fetch({kind,filename}:{kind:string;filename:string}){
  const dir=({cMapUrl:'cmaps',standardFontDataUrl:'standard_fonts',wasmUrl:'wasm'} as Record<string,string>)[kind]
  const url=assets['/node_modules/pdfjs-dist/'+dir+'/'+filename]
  if(!dir||!url||!/^[-\w.]+$/.test(filename))throw Error('未知本地 PDF 资源')
  if(offline?.files.has(url))return offline.files.get(url)!.slice()
  const r=await fetch(url,{credentials:'same-origin',redirect:'error',signal})
  if(!r.ok)throw Error('PDF 本地字库不可用');return new Uint8Array(await r.arrayBuffer())
 }
}}
export const abortError=()=>new DOMException('已取消。','AbortError')
export function check(signal:AbortSignal){if(signal.aborted)throw abortError()}
// RPCs in a terminated PDF.js Worker need not settle; independently release interested callers.
export function abortable<T>(work:Promise<T>,signal:AbortSignal):Promise<T>{
 return new Promise<T>((resolve,reject)=>{
  const stop=()=>reject(abortError())
  signal.addEventListener('abort',stop,{once:true})
  if(signal.aborted)stop()
  work.then(resolve,reject).finally(()=>signal.removeEventListener('abort',stop))
 })
}
type Reader={doc:PDFDocumentProxy;close:()=>void}
export async function openPdf(blob:Blob,signal:AbortSignal):Promise<Reader>{
 check(signal)
 if(!new TextDecoder().decode(await blob.slice(0,8).arrayBuffer()).startsWith('%PDF-'))throw Error('文件损坏或不是受支持的 PDF。')
 const data=new Uint8Array(await blob.arrayBuffer());check(signal)
 const localWorker=offline?URL.createObjectURL(offline.worker):undefined
 let worker:Worker
 try{worker=new Worker(localWorker??workerUrl,{type:'module'})}catch(e){if(localWorker)URL.revokeObjectURL(localWorker);throw e}
 let pw:PDFWorker
 try{pw=PDFWorker.create({port:worker})}catch(e){worker.terminate();if(localWorker)URL.revokeObjectURL(localWorker);throw e}
 const assetsAbort=new AbortController()
 let task:PDFDocumentLoadingTask|undefined,closed=false
 function close(){
  if(closed)return;closed=true;signal.removeEventListener('abort',cancel);assetsAbort.abort()
  const release=()=>{pw.destroy();worker.terminate();if(localWorker)URL.revokeObjectURL(localWorker)}
  if(!task){release();return}
  const guard=setTimeout(release,200);void task.destroy().catch(()=>{}).finally(()=>{clearTimeout(guard);release()})
 }
 let reject!:(x:Error)=>void
 const fail=new Promise<never>((_,r)=>{reject=r})
 const cancel=()=>{reject(abortError());close()}
 signal.addEventListener('abort',cancel,{once:true})
 const timer=setTimeout(()=>reject(Error('读取超时，请拆成较小的 PDF。')),L.timeoutMs)
 try{
  task=getDocument({data,worker:pw,enableXfa:false,disableWorkerRendering:true,stopAtErrors:true,
   useWorkerFetch:false,BinaryDataFactory:localAssets(assetsAbort.signal),verbosity:0,
   maxImageSize:L.previewImagePixels,canvasMaxAreaInBytes:L.previewCanvasBytes,pdfBug:false})
  task.onPassword=()=>reject(Error('不支持加密或需要密码的 PDF；不会解除保护。'))
  worker.onerror=()=>reject(Error('PDF 本地工作线程失败。'))
  const doc=await Promise.race([task.promise,fail]);check(signal)
  return {doc,close}
 }catch(e){close();if(e instanceof Error&&e.name==='PasswordException')throw Error('不支持加密 PDF。');throw e}
 finally{clearTimeout(timer)}
}
// PDF.js reports document-level features without executing actions; page validation also rejects any annotations.
export async function inspect(file:File,id:string,remaining:number,outer:AbortSignal):Promise<PageRef[]>{
 const deadline=AbortSignal.timeout(L.timeoutMs),signal=AbortSignal.any([deadline,outer])
 try{
 const expected=await inspectStatic(file,remaining,signal)
 const r=await openPdf(file,signal)
 try{
  const d=r.doc,n=d.numPages
  if(n!==expected)throw Error('两个本地 PDF 引擎预检页数不一致，未导入。')
  if(n<1||n>remaining)throw Error('总页数上限 '+L.pages+'，请缩小批次。')
  const [metadata,attachments,fields,js,permissions,open]=await abortable(Promise.all([d.getMetadata(),d.getAttachments(),d.getFieldObjects(),d.hasJSActions(),d.getPermissions(),d.getOpenAction()]),signal)
  const info=metadata.info as Record<string,unknown>
  if(info.EncryptFilterName||permissions!==null)throw Error('拒绝加密或有权限保护的 PDF。')
  if(info.IsSignaturesPresent||info.IsAcroFormPresent||info.IsXFAPresent||d.isPureXfa||fields?.size)throw Error('含数字签名或表单，不支持保真复制。')
  if(info.IsCollectionPresent||attachments?.size||js||open?.size)throw Error('含嵌入附件、脚本或打开动作，未导入。')
  const pages:PageRef[]=[]
  for(let i=1;i<=n;i++){
   check(signal);const p=await abortable(d.getPage(i),signal)
   try{
    if((await abortable(p.getAnnotations(),signal)).length||(await abortable(p.getJSActions(),signal))?.size)throw Error('第 '+i+' 页含批注、链接或交互元素，不支持静态页复制。')
    const {width,height}=p.getViewport({scale:1,rotation:0}),angle=wrap(p.rotate)
    if(![width,height].every(x=>Number.isFinite(x)&&x>0&&x<=L.pagePoints)||angle%90)throw Error('第 '+i+' 页尺寸或方向不受支持。')
    pages.push({key:id+':'+i,source:id,number:i,angle,offset:0,width,height})
   } finally{p.cleanup()}
  }
  return pages
 }finally{r.close()}
 } catch(e){if(deadline.aborted&&!outer.aborted)throw Error('PDF 预检超时，请分批。');throw e}
}
// One render at a time; at most one retained source document and eight visible bounded canvases.
export class ThumbnailSession {
 private tail:Promise<void>=Promise.resolve()
 private active:{id:string;reader:Reader}|undefined
 private life=new AbortController()
 start(){if(this.life.signal.aborted)this.life=new AbortController()}
 stop(){this.life.abort();this.active?.reader.close();this.active=undefined}
 paint(source:Source,page:PageRef,canvas:HTMLCanvasElement,signal:AbortSignal):Promise<void>{
  const life=this.life.signal
  const job=async()=>{
   check(life);check(signal)
   if(this.active?.id!==source.id){this.active?.reader.close();this.active=undefined
    this.active={id:source.id,reader:await openPdf(source.file,life)}}
   const painting=AbortSignal.any([life,signal,AbortSignal.timeout(L.timeoutMs)])
   check(painting);const p=await abortable(this.active.reader.doc.getPage(page.number),painting)
   let task:RenderTask|undefined
   const cancel=()=>task?.cancel(),timer=setTimeout(cancel,L.timeoutMs)
   try{
    check(life);check(signal)
    const rot=wrap(page.angle+page.offset),base=p.getViewport({scale:1,rotation:rot})
    const viewport=p.getViewport({scale:Math.min(L.thumbSide/Math.max(base.width,base.height),2),rotation:rot})
    canvas.width=Math.max(1,Math.ceil(viewport.width));canvas.height=Math.max(1,Math.ceil(viewport.height))
    task=p.render({canvas,viewport,annotationMode:AnnotationMode.DISABLE})
    signal.addEventListener('abort',cancel,{once:true});life.addEventListener('abort',cancel,{once:true})
    await abortable(task.promise,painting)
   }finally{clearTimeout(timer);signal.removeEventListener('abort',cancel);life.removeEventListener('abort',cancel);p.cleanup()}
  }
  const next=this.tail.then(job);this.tail=next.catch(()=>{});return next
 }
}
