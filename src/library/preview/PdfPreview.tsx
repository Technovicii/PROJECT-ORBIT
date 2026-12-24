import { useEffect, useRef, useState } from 'react'
import { AnnotationMode, getDocument, PDFWorker, type PDFDocumentProxy, type PDFDocumentLoadingTask, type RenderTask } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { PREVIEW_LIMITS as L } from './previewPolicy'

// Only static names produced by the local build can resolve. Never construct a fetch URL from PDF input.
const assets=import.meta.glob<string>([
  '/node_modules/pdfjs-dist/cmaps/*.bcmap', '/node_modules/pdfjs-dist/standard_fonts/*.{ttf,pfb}',
  '/node_modules/pdfjs-dist/wasm/{jbig2,openjpeg}.wasm',
],{eager:true,query:'?url&no-inline',import:'default'})
function localPdfAssets(signal:AbortSignal){return class LocalPdfAssets {
  async fetch({kind,filename}:{kind:string;filename:string}){
    const dir=kind==='cMapUrl'?'cmaps':kind==='standardFontDataUrl'?'standard_fonts':kind==='wasmUrl'?'wasm':''
    if(!dir||!/^[\w.-]+$/.test(filename))throw Error('Unsupported PDF resource')
    const key='/node_modules/pdfjs-dist/'+dir+'/'+filename
    if(!Object.hasOwn(assets,key))throw Error('Unsupported PDF resource')
    const response=await fetch(assets[key],{credentials:'same-origin',redirect:'error',signal})
    if(!response.ok)throw Error('Local PDF resource missing')
    return new Uint8Array(await response.arrayBuffer())
  }
}}
type State={document:PDFDocumentProxy; stop:()=>void}
export default function PdfPreview({blob}:{blob:Blob}) {
  const [state,setState]=useState<State>(),[page,setPage]=useState(1),[zoom,setZoom]=useState(100),[message,setMessage]=useState('')
  const [ready,setReady]=useState(false), box=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    let active=true, task:PDFDocumentLoadingTask|undefined, worker:Worker|undefined, pdfWorker:PDFWorker|undefined,timer:number|undefined
    const abort=new AbortController()
    function stop(){
      abort.abort()
      clearTimeout(timer)
      const t=task,w=worker,pw=pdfWorker;task=undefined;worker=undefined;pdfWorker=undefined
      if(t){const close=()=>{pw?.destroy();w?.terminate()};const guard=setTimeout(close,300)
        void t.destroy().catch(()=>{}).finally(()=>{clearTimeout(guard);close()})
      }else{pw?.destroy();w?.terminate()}
    }
    function error(msg:string){if(!active)return;setState(undefined);setMessage(msg);stop();active=false}
    async function load(){
      if(!new TextDecoder().decode(await blob.slice(0,1024).arrayBuffer()).startsWith('%PDF-'))throw Error('invalid')
      if(!active)return
      const bytes=new Uint8Array(await blob.arrayBuffer())
      if(!active)return
      worker=new Worker(workerUrl,{type:'module'})
      worker.onerror=()=>error('本地 PDF 工作线程无法运行，可下载原件查看。')
      pdfWorker=PDFWorker.create({port:worker})
      task=getDocument({data:bytes,worker:pdfWorker,enableXfa:false,disableWorkerRendering:true,
        useWorkerFetch:false,BinaryDataFactory:localPdfAssets(abort.signal),stopAtErrors:true,verbosity:0,
        maxImageSize:L.imagePixels,canvasMaxAreaInBytes:L.canvasPixels*4,pdfBug:false})
      timer=window.setTimeout(()=>error('PDF 打开超时，请下载原件查看。'),20000)
      const document=await task.promise
      if(!active)return
      clearTimeout(timer)
      if(!document.numPages || document.numPages>L.pdfPages){error('PDF 页数超过预览范围。');return}
      setState({document,stop})
    }
    void load().catch(e=>error(e?.name==='PasswordException'?'此 PDF 需要密码，当前不支持加密 PDF 预览，请下载原件。':'无法解析 PDF：文件损坏、格式不一致或当前浏览器不支持。请下载原件查看。'))
    return()=>{active=false;stop()}
  },[blob])
  useEffect(()=>{
    if(!state||!box.current)return
    const holder=box.current,canvas=document.createElement('canvas')
    canvas.setAttribute('aria-label','PDF 第 '+page+' 页')
    let active=true,render:RenderTask|undefined
    setReady(false)
    holder.replaceChildren(canvas)
    // Do not expose partial content; use visibility (not hidden) to keep layout stable.
    canvas.style.visibility='hidden'
    function fail(msg:string){if(!active)return;active=false;render?.cancel();state!.stop();setState(undefined);setMessage(msg)}
    const timer=window.setTimeout(()=>fail('PDF 页面渲染超时，请下载原件查看。'),20000)
    async function paint(){
      const current=await state!.document.getPage(page)
      if(!active)return
      const base=current.getViewport({scale:1})
      if(!(base.width>0&&base.height>0&&Number.isFinite(base.width)&&Number.isFinite(base.height)))throw Error('invalid PDF size')
      const fit=Math.min(Math.max(1,holder.clientWidth-4)/base.width,1.5)
      const scale=Math.min(fit*zoom/100,Math.sqrt(L.canvasPixels/base.width/base.height),8192/Math.max(base.width,base.height))
      const view=current.getViewport({scale})
      canvas.width=Math.max(1,Math.floor(view.width));canvas.height=Math.max(1,Math.floor(view.height))
      render=current.render({canvas,viewport:view,annotationMode:AnnotationMode.DISABLE})
      await render.promise
      if(active){clearTimeout(timer);canvas.style.visibility='visible';setReady(true);current.cleanup()}
    }void paint().catch(()=>fail('PDF 页面无法渲染，请下载原件查看。'))
    return()=>{active=false;clearTimeout(timer);render?.cancel();canvas.remove();canvas.width=canvas.height=0}
  },[state,page,zoom])
  if(message)return <p role="status">{message}</p>
  if(!state)return <p role="status">正在解析 PDF…</p>
  return <section aria-label="PDF 预览"><div className="orb-preview-controls">
    <button type="button" aria-label="上一页" disabled={page<=1} onClick={()=>setPage(v=>v-1)}>上一页</button>
    <span aria-live="polite">第 {page} / {state.document.numPages} 页</span>
    <button type="button" aria-label="下一页" disabled={page>=state.document.numPages} onClick={()=>setPage(v=>v+1)}>下一页</button>
    <button type="button" aria-label="缩小 PDF" disabled={zoom<=50} onClick={()=>setZoom(v=>v-25)}>缩小</button><span>{zoom}%</span>
    <button type="button" aria-label="放大 PDF" disabled={zoom>=200} onClick={()=>setZoom(v=>v+25)}>放大</button></div>
    {!ready&&<p role="status">正在渲染页面…</p>}<div ref={box} className="orb-preview-pdf"/></section>
}
