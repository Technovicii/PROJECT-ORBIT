import {useCallback,useEffect,useRef,useState} from 'react'
import {defaults,full,IMAGE_LIMITS,type Crop,type Encoded,type Inspected,type Settings} from './model'
import {runWorker} from './runWorker'

export type Row={id:string;name:string;originalBytes:number;file:File|null;selected:boolean;
  status:'checking'|'ready'|'queued'|'done'|'failed'|'cancelled';revision:number;settings:Settings;
  info?:Inspected;crop?:Crop;ratio?:string;output?:Encoded;error?:string;auto?:boolean;saved?:boolean}
export const statusName:Record<Row['status'],string>={checking:'待校验',ready:'就绪',queued:'待处理',done:'已完成',failed:'失败',cancelled:'已取消'}
export function useQueue(){
  const [rows,setRows]=useState<Row[]>([]),live=useRef(rows),mounted=useRef(true)
  const [busy,setBusy]=useState(''),active=useRef<{id:string;controller:AbortController}|null>(null)
  const change=useCallback((f:(rows:Row[])=>Row[])=>{if(mounted.current){live.current=f(live.current);setRows(live.current)}},[])
  const update=(id:string,f:(r:Row)=>Row)=>change(xs=>xs.map(r=>r.id===id?f(r):r))
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;active.current?.controller.abort();live.current=[]}},[])
  async function pump(){
    if(active.current||!mounted.current)return
    while(mounted.current){
      const row=live.current.find(r=>r.status==='checking'||r.status==='queued')
      if(!row)break
      const controller=new AbortController();active.current={id:row.id,controller};setBusy(row.id)
      const set=(f:(r:Row)=>Row)=>update(row.id,r=>r.revision===row.revision?f(r):r)
      try{
        if(!row.file)throw Error(row.error||'原件不可用，请重新选择。')
        if(row.status==='checking'){
          const info=await runWorker({kind:'inspect',file:row.file},controller.signal) as Inspected
          controller.signal.throwIfAborted()
          set(r=>({...r,info,crop:full(info),ratio:'free',status:r.auto?'queued':'ready',auto:false,error:undefined}))
        }else{
          if(!row.crop||!row.info)throw Error('尚未校验原件。')
          const remaining=IMAGE_LIMITS.outputs-live.current.reduce((n,r)=>n+(r.output?.blob.size||0),0)
          const output=await runWorker({kind:'encode',file:row.file,crop:row.crop,settings:row.settings,remaining},controller.signal) as Encoded
          controller.signal.throwIfAborted()
          set(r=>({...r,output,status:'done',saved:false,error:undefined}))
        }
      }catch(error){
        if(!controller.signal.aborted)set(r=>({...r,status:'failed',error:error instanceof Error?error.message:'处理失败。'}))
      }finally{active.current=null}
    }
    if(mounted.current)setBusy('')
  }
  function add(files:File[],settings:Settings):string {
    if(!files.length)return '未发现图片文件。'
    if(files.length+live.current.length>IMAGE_LIMITS.count)return '队列最多 30 张。请分批处理，未加入本批文件。'
    let total=live.current.reduce((n,r)=>n+(r.file?.size||0),0)
    const batch:Row[]=files.map(file=>{
      const error=!file.size||file.size>IMAGE_LIMITS.file?'图片必须非空且每张不超过 20 MiB。':
        total+file.size>IMAGE_LIMITS.inputs?'原件总量超过 128 MiB。请分批处理。':undefined
      if(!error)total+=file.size
      return {id:crypto.randomUUID(),name:file.name,originalBytes:file.size,file:error?null:file,selected:!error,status:error?'failed':'checking',
        revision:0,settings:{...settings},error}
    })
    change(xs=>[...xs,...batch]);void pump();return ''
  }
  function stop(id?:string,remove=false){
    if(active.current && (!id||active.current.id===id))active.current.controller.abort()
    change(xs=>remove?xs.filter(r=>id&&r.id!==id):xs.map(r=>(!id||r.id===id)&&(r.status==='queued'||r.status==='checking')
      ?{...r,status:'cancelled',revision:r.revision+1,auto:false}:r))
  }
  function start(retry=false){
    change(xs=>xs.map(r=>{
      const eligible=retry?r.status==='failed':r.selected&&['ready','cancelled'].includes(r.status)
      return eligible&&r.file?{...r,status:r.info?'queued':'checking',auto:!r.info,error:undefined,revision:r.revision+1}:r
    }));void pump()
  }
  function edit(id:string,changes:Partial<Pick<Row,'crop'|'ratio'|'settings'>>){
    update(id,r=>r.info&&r.status!=='queued'?{...r,...changes,output:undefined,status:'ready',saved:false,error:undefined,revision:r.revision+1}:r)
  }
  function apply(settings:Settings){
    change(xs=>xs.map(r=>r.selected&&r.status!=='queued'&&r.file?{...r,settings:{...defaults,...settings},output:undefined,
      saved:false,status:r.info?'ready':r.status,error:r.info?undefined:r.error}:r))
  }
  return {rows,busy,change,update,add,stop,start,edit,apply}
}
