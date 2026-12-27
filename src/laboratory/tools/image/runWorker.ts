import assetUrl from './image.worker?worker&url'
import {IMAGE_LIMITS,type Input,type Encoded,type Inspected} from './model'

// Only the trusted, bundled executable is page-cached; never input pixels or results.
// Reuse its bytes, not a live worker. The caller owns each instance and its URL.
let program:Promise<Blob>|undefined
function loadProgram(){
  return program??=(async()=>{
    const response=await fetch(assetUrl,{credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(15000)})
    if(!response.ok)throw Error('本地图片工作线程资源缺失，请重新打开工作台。')
    const bytes=await response.blob()
    if(!bytes.size||bytes.size>512*1024)throw Error('本地图片工作线程资源大小异常。')
    return bytes.slice(0,bytes.size,'text/javascript')
  })().catch(e=>{program=undefined;throw e})
}
export async function prepareImageOffline(){if(!import.meta.env.DEV)await loadProgram()}
export function runWorker(job:Input,signal:AbortSignal):Promise<Encoded|Inspected>{
  return new Promise((resolve,reject)=>{
    signal.throwIfAborted()
    let worker:Worker|undefined,url:string|undefined,done=false
    const cancel=()=>fail(new DOMException('已取消','AbortError'))
    const timer=setTimeout(()=>fail(Error('单张处理超过 60 秒，已释放资源。请降低分辨率再试。')),IMAGE_LIMITS.timeoutMs)
    function clean(){
      done=true;clearTimeout(timer);signal.removeEventListener('abort',cancel)
      worker?.terminate()
      if(url){URL.revokeObjectURL(url);url=undefined}
    }
    function fail(e:unknown){if(!done){clean();reject(e)}}
    signal.addEventListener('abort',cancel,{once:true})
    async function launch(){
      const code=import.meta.env.DEV?null:await loadProgram()
      if(done)return
      if(code)url=URL.createObjectURL(code)
      // Vite dev worker files resolve module imports relative to their original URL.
      worker=new Worker(url??assetUrl,{type:import.meta.env.DEV?'module':'classic',name:'orbit-local-image'})
      worker.onmessage=e=>{if(done)return;clean();if(e.data.ok)resolve(e.data.value);else reject(Error(e.data.message))}
      worker.onerror=worker.onmessageerror=()=>fail(Error('本地图片工作线程失败，未生成文件。'))
      worker.postMessage(job)
    }
    void launch().catch(fail)
  })
}
