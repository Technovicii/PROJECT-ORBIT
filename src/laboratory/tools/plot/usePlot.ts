import {useEffect,useRef,useState} from 'react'
import assetUrl from './plot.worker?worker&url'
import type {PlotRequest,PlotResult} from './model'
let program:Promise<Blob>|undefined
function load(){
  return program??=(async()=>{
    const r=await fetch(assetUrl,{credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(15000)})
    if(!r.ok)throw Error('绘图资源不可用。')
    const b=await r.blob();if(!b.size||b.size>256*1024)throw Error('绘图资源大小异常。')
    return b.slice(0,b.size,'text/javascript')
  })().catch(e=>{program=undefined;throw e})
}
export async function prepareOffline(){if(!import.meta.env.DEV)await load()}
type Outcome={request:PlotRequest;result?:PlotResult;error?:string}
class LocalPlotter {
  next:PlotRequest|null=null; active:PlotRequest|null=null; closed=false
  worker?:Worker;url?:string;timer?:ReturnType<typeof setTimeout>;queued?:ReturnType<typeof setTimeout>;job=0
  readonly publish:(o:Outcome)=>void
  constructor(publish:(o:Outcome)=>void){this.publish=publish}
  queue(q:PlotRequest){
    // A running job cannot be interrupted by a message inside its synchronous sampler.
    // Kill stale expression/parameter jobs; coalesce fast edits before starting a new one.
    // View-only gestures may finish one short preview, but never publish obsolete results.
    const previous=this.next??this.active
    const edited=previous&&(previous.curves!==q.curves||previous.params!==q.params||previous.angle!==q.angle)
    if(edited){this.clear();this.next=q;this.queued=setTimeout(()=>{this.queued=undefined;void this.launch()},32);return}
    this.next=q;if(!this.active&&!this.queued)void this.launch()
  }
  dispose(){this.closed=true;this.next=null;this.clear()}
  clear(){this.job++;clearTimeout(this.timer);clearTimeout(this.queued);this.queued=undefined;this.worker?.terminate();this.worker=undefined;if(this.url)URL.revokeObjectURL(this.url);this.url=undefined;this.active=null}
  async launch(){
    const request=this.next;if(!request||this.closed)return
    this.next=null;this.active=request;const id=++this.job
    const finish=(out:Outcome,broken=false)=>{
      if(this.closed||id!==this.job)return
      if(broken)this.clear();else{clearTimeout(this.timer);this.active=null}
      if(!this.next)this.publish(out)
      if(this.next)void this.launch()
    }
    try{
      if(!this.worker){
        const blob=import.meta.env.DEV?null:await load()
        if(this.closed||id!==this.job)return
        if(blob)this.url=URL.createObjectURL(blob)
        this.worker=new Worker(this.url??assetUrl,{type:import.meta.env.DEV?'module':'classic',name:'orbit-plot'})
      }
      this.worker.onmessage=e=>{if(e.data.id===id)finish({request,result:e.data.result,error:e.data.error})}
      this.worker.onerror=this.worker.onmessageerror=()=>finish({request,error:'绘图线程未完成，可重试。'},true)
      this.timer=setTimeout(()=>finish({request,error:'计算超时，已停止绘图。'},true),3000)
      this.worker.postMessage({id,request})
    }catch(e){finish({request,error:e instanceof Error?e.message:'绘图失败。'},true)}
  }
}
export function usePlot(request:PlotRequest){
  const engine=useRef<LocalPlotter|null>(null),[out,setOut]=useState<Outcome>(),[cancelled,setCancelled]=useState<PlotRequest|null>(null),[attempt,retry]=useState(0)
  useEffect(()=>{const w=new LocalPlotter(setOut);engine.current=w;return()=>{w.dispose();engine.current=null}},[])
  useEffect(()=>{if(cancelled!==request)engine.current?.queue(request)},[request,cancelled,attempt])
  function stop(){const w=engine.current;if(w){w.next=null;w.clear()}setCancelled(request)}
  return {out,stop,stopped:cancelled===request,resume:()=>{setCancelled(null);retry(n=>n+1)}}
}
