import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AnnotationMode, getDocument, PDFWorker, type PDFPageProxy, type PDFDocumentProxy, type PDFDocumentLoadingTask, type RenderTask } from 'pdfjs-dist'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { ZoomView } from './ZoomView'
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
  const [state,setState]=useState<State>(),[page,setPage]=useState(1),[message,setMessage]=useState('')
  const [loaded, setLoaded] = useState<{ pdf: PDFPageProxy, size: { width: number, height: number } }>()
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
  useEffect(() => {
    if (!state) return
    let active = true
    function fail() {
      if (!active) return
      active = false
      state!.stop()
      setState(undefined)
      setMessage('PDF 页面无法加载，请下载原件查看。')
    }
    const timer = setTimeout(fail, 20000)
    void state.document.getPage(page).then(pdf => {
      if (!active) return
      const { width, height } = pdf.getViewport({ scale: 1 })
      if (![width, height].every(n => n > 0 && Number.isFinite(n) && n <= 1_000_000)) return fail()
      clearTimeout(timer)
      setLoaded({ pdf, size: { width, height } })
    }).catch(fail)
    return () => { active = false; clearTimeout(timer) }
  }, [state, page])

  useEffect(() => {
    if (message) state?.stop()
  }, [message, state])

  if (message) return <p role="status">{message}</p>
  if (!state) return <p role="status">正在解析 PDF…</p>
  const current = loaded?.pdf.pageNumber === page ? loaded : undefined
  const nav = (
    <div className="pdf-navigation">
      <button type="button" aria-label="上一页" disabled={page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft /></button>
      <span aria-live="polite">第 {page} / {state.document.numPages} 页</span>
      <button type="button" aria-label="下一页" disabled={page >= state.document.numPages} onClick={() => setPage(page + 1)}><ChevronRight /></button>
    </div>
  )
  return (
    <ZoomView kind="PDF" navigation={nav} size={current?.size} page={page}>
      {scale => current ? <PageCanvas key={page + ':' + scale} pdf={current.pdf} scale={scale} onError={setMessage} />
        : <p role="status">正在读取页面…</p>}
    </ZoomView>
  )
}

function PageCanvas({ pdf, scale, onError }: {
  pdf: PDFPageProxy, scale: number, onError: (message: string) => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [ready, setReady] = useState(false)
  useLayoutEffect(() => {
    const element = canvas.current!
    let active = true, render: RenderTask | undefined
    function fail() {
      if (!active) return
      active = false
      render?.cancel()
      onError('PDF 页面无法渲染或超时，请下载原件查看。')
    }
    const timer = setTimeout(fail, 20000)
    async function paint() {
      const base = pdf.getViewport({ scale: 1 })
      // Keep the CSS reading position independent of the bounded canvas allocation.
      const resolution = Math.min(scale * window.devicePixelRatio,
        Math.sqrt(L.canvasPixels / base.width / base.height), 8192 / Math.max(base.width, base.height))
      const view = pdf.getViewport({ scale: resolution })
      element.width = Math.max(1, Math.floor(view.width))
      element.height = Math.max(1, Math.floor(view.height))
      render = pdf.render({ canvas: element, viewport: view, annotationMode: AnnotationMode.DISABLE })
      await render.promise
      if (active) {
        clearTimeout(timer)
        setReady(true)
        pdf.cleanup()
      }
    }
    void paint().catch(fail)
    return () => {
      active = false
      clearTimeout(timer)
      render?.cancel()
      element.width = element.height = 0
    }
  }, [pdf, scale, onError])
  return <>
    {!ready && <p role="status">正在渲染页面…</p>}
    <canvas ref={canvas} aria-label={'PDF 第 ' + pdf.pageNumber + ' 页'} style={{ visibility: ready ? 'visible' : 'hidden' }} />
  </>
}
