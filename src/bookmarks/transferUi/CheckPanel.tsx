import {useEffect,useRef,useState} from 'react'
import {type Bookmark,type LinkCheck} from '../model'
import {saveCheck} from '../repository'
import {checkLabels,checkLink} from '../siteResources/network'
import {TransferModal} from './Modal'
export function CheckPanel({records,onClose}:{records:Bookmark[];onClose:()=>void}) {
  const [initial]=useState(()=>records.filter(b=>b.deletedAt===null)),[progress,setProgress]=useState(0),[running,setRunning]=useState(false),[message,setMessage]=useState(''),[results,setResults]=useState<Record<string,LinkCheck>>({})
  const job=useRef<AbortController|null>(null)
  useEffect(()=>()=>job.current?.abort(),[])
  const start=async()=>{
    if(job.current)return
    const a=new AbortController();job.current=a;setRunning(true);setProgress(0);setMessage('');setResults({})
    const shown=new Set(initial.slice(0,100).map(b=>b.id))
    let next=0
    const worker=async()=>{while(!a.signal.aborted&&next<initial.length){
      const b=initial[next++],r=await checkLink(b.canonicalUrl,a.signal)
      a.signal.throwIfAborted();const saved=await saveCheck(b.id,b.canonicalUrl,r,b.revision,a.signal)
      if(!a.signal.aborted){if(shown.has(b.id))setResults(old=>({...old,[b.id]:saved?r:{...r,status:'unknown',reason:'记录已变化，本次结果未写入'}}));setProgress(n=>n+1)}
    }}
    try{await Promise.all(Array.from({length:Math.min(3,initial.length)},worker));if(!a.signal.aborted)setMessage('检查完成，没有自动删除任何收藏。')}
    catch(e){if(!a.signal.aborted){a.abort();setMessage((e as Error).message)}}
    finally{if(job.current===a){job.current=null;setRunning(false)}}
  }
  return <TransferModal title="检查收藏链接" close={()=>{job.current?.abort();onClose()}}><p>仅在你开始后才会联系所选网站，不发送凭据或来源页。跳过 IP、内网地址及带参数的网址；浏览器不能提前核实域名实际解析到哪个网络，请只检查你信任的站点。跨域限制不等于死链。</p>
    <p aria-live="polite">已检查 {progress} / {initial.length} 项</p>
    <ul className="bm-transfer-list">{initial.slice(0,100).map(b=>{const c=results[b.id]??b.check;return <li key={b.id}><strong>{b.title}</strong>：{c?checkLabels[c.status]:'未检查'}{c&&<small>{c.reason} · {new Date(c.checkedAt).toLocaleString()}</small>}</li>})}</ul>
    {initial.length>100&&<p>显示前 100 项；结果也可在各收藏中查看。</p>}
    {running?<button onClick={()=>{job.current?.abort();setMessage('已取消，未检查项目保持原样。')}}>取消检查</button>:<button disabled={!initial.length} onClick={()=>void start()}>开始检查 {initial.length} 项</button>}
    <p role="status">{message}</p></TransferModal>
}
