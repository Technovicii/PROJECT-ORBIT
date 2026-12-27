import { useEffect, useMemo, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { CopyText } from '../../runtime'
import { structured } from './templates'
import { webLink } from './model'

export default function ReadDetails({value}:{value:string}){
  const details=useMemo(()=>structured(value),[value]),link=webLink(value)
  const [reveal,setReveal]=useState(false)
  useEffect(()=>{if(!reveal)return;const timer=setTimeout(()=>setReveal(false),15000);return ()=>clearTimeout(timer)},[reveal])
  const secret=details?.kind==='Wi-Fi'&&(details.password!==undefined || /(?:^|;)P:/i.test(value.slice(5)))
  return <>
    {details&&<><strong>{details.kind} · 结构化预览</strong><dl className="qr-details">
      {details.rows.filter(([,v])=>v!=='').map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
      {secret&&<div><dt>密码</dt><dd>{reveal?details.password:'••••••••'}</dd></div>}
    </dl></>}
    {secret&&<button type="button" aria-pressed={reveal} onClick={()=>setReveal(v=>!v)}>{reveal?'重新隐藏密码和原文':'临时显示密码和原文'}</button>}
    <label>原始结果<textarea aria-label="二维码原始结果" readOnly value={secret&&!reveal?'含 Wi-Fi 密码的原文已隐藏。':value} rows={6} spellCheck={false}/></label>
    {link&&<div className="qr-host">目标主机：<bdi>{link.host}</bdi></div>}
    <div className="qr-actions">{(!secret||reveal)&&<CopyText text={value} label="复制结果"/>}
      {link&&<a target="_blank" rel="noreferrer noopener" referrerPolicy="no-referrer" href={link.href}><ExternalLink/>打开网址</a>}</div>
  </>
}
