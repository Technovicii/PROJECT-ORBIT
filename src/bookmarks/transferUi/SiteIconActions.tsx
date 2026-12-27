import {useEffect,useRef,useState} from 'react'
import type {Bookmark} from '../model'
import {saveBookmark} from '../repository'
import {obtainSiteIcon} from '../siteResources/icons'
import {networkTarget} from '../siteResources/network'
import {errorText} from '../ui/shared'

export function SiteIconActions({record,enabled,notify}:{record:Bookmark;enabled:boolean;notify:(m:string)=>void}){
  const job=useRef<AbortController|null>(null),[busy,B]=useState(false),[msg,M]=useState('')
  useEffect(()=>()=>job.current?.abort(),[])
  const fetchIcon=async()=>{
    if(job.current||record.iconSource==='custom')return
    let site:URL;try{site=networkTarget(record.canonicalUrl)}catch(e){M(errorText(e));return}
    if(!confirm('只从 '+site.origin+' 直接读取图标，可能向对方透露你的 IP 地址。不会发送凭据，也不经过代理。'+(enabled?'':'这次授权不会开启自动获取。')+'继续？'))return
    const a=new AbortController();job.current=a;B(true);M('')
    try{const ok=await obtainSiteIcon(record.id,record.canonicalUrl,record.revision,a.signal)
      if(!a.signal.aborted){const m=ok?'站点图标已更新，封面不变。':'收藏已变更，未覆盖现有图标。';M(m);notify(m)}}
    catch(e){if(!a.signal.aborted)M('未获取图标，保留现有图标或首字母。'+errorText(e))}
    finally{if(job.current===a){job.current=null;B(false)}}
  }
  return <section aria-label="站点图标" className="bm-work-row"><small>图标：{record.iconSource==='custom'?'自定义':record.iconId?'站点缓存':'本机首字母'}。自定义图片可在「编辑收藏」中选择。</small>
    <div className="bm-work-actions"><button className="bm-btn" disabled={busy||record.iconSource==='custom'} onClick={()=>void fetchIcon()}>重试获取站点图标</button>
      {record.iconId&&<button className="bm-btn" disabled={busy} onClick={async()=>{if(job.current||!confirm('恢复默认首字母图标？封面不变。'))return;const a=new AbortController();job.current=a;B(true)
        try{await saveBookmark({url:record.url,icon:null},record.id,record.revision);M('已恢复默认图标。')}catch(e){M(errorText(e))}finally{job.current=null;B(false)}}}>恢复默认图标</button>}</div>
    {msg&&<p role="status">{msg}</p>}</section>
}
