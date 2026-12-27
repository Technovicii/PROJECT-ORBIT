import workerUrl from './copy.worker?worker&url'
import {PDF_LIMITS as L,type PageRef,type Source} from './model'
import type {CopyJob,CopyReply} from './copyProtocol'

// The cache holds only the verified bundled program, not inputs or open worker instances.
let program:Promise<Blob>|undefined
function loadProgram(){
 return program??=(async()=>{
  const response=await fetch(workerUrl,{credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(15000)})
  if(!response.ok)throw Error('本地 PDF 写入器资源缺失。')
  const blob=await response.blob()
  if(!blob.size||blob.size>2*1024**2)throw Error('PDF 写入器资源大小异常。')
  return blob.slice(0,blob.size,'text/javascript')
 })().catch(e=>{program=undefined;throw e})
}
export async function warmCopy(){if(!import.meta.env.DEV)await loadProgram()}
function run(job:CopyJob,signal:AbortSignal):Promise<Extract<CopyReply,{ok:true}>>{
 return new Promise((resolve,reject)=>{
  signal.throwIfAborted()
  let worker:Worker|undefined,url:string|undefined,done=false
  function clean(){
   done=true;clearTimeout(timer);signal.removeEventListener('abort',cancel)
   worker?.terminate();if(url)URL.revokeObjectURL(url)
  }
  function fail(e:unknown){if(!done){clean();reject(e)}}
  const cancel=()=>fail(new DOMException('已取消。','AbortError'))
  const timer=setTimeout(()=>fail(Error('PDF 对象预检或写入超时，已释放工作线程；请分批。')),L.timeoutMs)
  signal.addEventListener('abort',cancel,{once:true})
  async function launch(){
   if(!import.meta.env.DEV){
    const blob=await loadProgram()
    if(done)return
    url=URL.createObjectURL(blob)
   }
   if(done)return
   worker=new Worker(url??workerUrl,{name:'orbit-local-pdf-copy',type:'module'})
   worker.onmessage=({data}:MessageEvent<CopyReply>)=>{
    if(done)return
    if(!data.ok){fail(Error(data.message));return}
    clean();resolve(data)
   }
   worker.onerror=worker.onmessageerror=()=>fail(Error('本地 PDF 写入器运行失败。'))
   worker.postMessage(job)
  }
  void launch().catch(fail)
 })
}
export async function inspectStatic(file:File,remaining:number,signal:AbortSignal){
 const result=await run({kind:'inspect',file,remaining},signal)
 if(!('count' in result))throw Error('PDF 预检返回无效。')
 return result.count
}
export async function copyStatic(sources:Source[],pages:PageRef[],maxBytes:number,signal:AbortSignal){
 const result=await run({kind:'copy',sources:sources.map(({id,file})=>({id,file})),pages,maxBytes},signal)
 if(!('bytes' in result))throw Error('PDF 写入返回无效。')
 return new Blob([result.bytes],{type:'application/pdf'})
}
