import {useEffect,useMemo,useRef,useState} from 'react'
import url from './surface.worker?worker&url'
import type {SurfaceArgs,SurfacePair} from './surfaceMesh'

let resource:Promise<Blob>|undefined
function load() {
  return resource??=(async()=>{
    const r=await fetch(url,{redirect:'error',credentials:'same-origin',signal:AbortSignal.timeout(15000)})
    if(!r.ok)throw Error('曲面绘图资源不可用。')
    const blob=await r.blob()
    if(!blob.size||blob.size>256*1024)throw Error('曲面绘图资源大小异常。')
    return blob.slice(0,blob.size,'text/javascript')
  })().catch(e=>{resource=undefined;throw e})
}
export async function prepareSurfaceOffline(){if(!import.meta.env.DEV)await load()}

type Job = {id:string;args:SurfaceArgs}
type Item = {key:string;mesh?:SurfacePair;error?:string}
// One bounded worker, one row at a time. Retain only matching row results so a
// slow / invalid expression can never remove another row or paint stale input.
export function useSurfaceSampling(request:Job[]) {
  const key=JSON.stringify(request)
  const jobs=useMemo(()=>JSON.parse(key) as Job[],[key])
  const [halted,setHalted]=useState<string|null>(null),stopped=halted===key
  const [retry,setRetry]=useState(0),cache=useRef(new Map<string,Item>())
  const [snapshot,setSnapshot]=useState(()=>new Map<string,Item>())
  useEffect(()=>{
    if(stopped)return
    const wanted=new Map(jobs.map(j=>[j.id,JSON.stringify(j.args)]))
    for(const [id,item] of cache.current){if(wanted.get(id)!==item.key||item.error)cache.current.delete(id)}
    const pending=jobs.filter(j=>!cache.current.has(j.id))
    let live=true,worker:Worker|null=null,workerUrl='',timer:ReturnType<typeof setTimeout>|undefined
    const release=()=>{
      clearTimeout(timer);worker?.terminate();worker=null
      if(workerUrl){URL.revokeObjectURL(workerUrl);workerUrl=''}
    }
    function save(j:Job,data:{mesh?:SurfacePair;error?:string}){
      if(!live)return
      cache.current.set(j.id,{key:wanted.get(j.id)!,...data});setSnapshot(new Map(cache.current))
    }
    async function next(){
      const job=pending.shift()
      if(!live||!job){release();return}
      try{
        if(!worker){
          const blob=import.meta.env.DEV?null:await load()
          if(!live)return
          if(blob)workerUrl=URL.createObjectURL(blob)
          worker=new Worker(workerUrl||url,{type:import.meta.env.DEV?'module':'classic',name:'orbit-surface'})
        }
        const active=worker
        let settled=false
        function finish(out:{mesh?:SurfacePair;error?:string},reset:boolean){
          if(!live||settled||worker!==active)return
          settled=true;clearTimeout(timer);save(job!,out);if(reset)release();void next()
        }
        active.onmessage=e=>{
          if(e.data.id===job.id)finish(e.data.mesh?{mesh:e.data.mesh}:{error:e.data.error||'曲面采样失败，可重试。'},false)
        }
        active.onerror=active.onmessageerror=()=>finish({error:'曲面线程失败，请重新计算。'},true)
        timer=setTimeout(()=>finish({error:'曲面采样超时，线程已停止。可降低质量后重试。'},true),3200)
        active.postMessage(job)
      }catch(e){
        if(live){save(job,{error:e instanceof Error?e.message:'无法启动曲面计算，可重试。'});release();void next()}
      }
    }
    // Coalesce editing/slider events before starting a new thread.
    const delay=setTimeout(()=>void next(),55)
    return()=>{live=false;clearTimeout(delay);release()}
  },[jobs,stopped,retry])
  const matched=new Map<string,Item>()
  if(!stopped)for(const j of jobs){
    const item=snapshot.get(j.id);if(item?.key===JSON.stringify(j.args))matched.set(j.id,item)
  }
  const resume=()=>{for(const [id,item] of cache.current)if(item.error)cache.current.delete(id);setSnapshot(new Map(cache.current));setHalted(null);setRetry(i=>i+1)}
  return {items:matched,ready:!stopped&&matched.size===jobs.length,stopped,stop:()=>setHalted(key),resume}
}
