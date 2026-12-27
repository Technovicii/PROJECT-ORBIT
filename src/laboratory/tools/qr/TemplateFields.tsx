import { useEffect, useState } from 'react'
import type {Fields,Template} from './templates'

export default function TemplateFields({mode,f,change}:{mode:Template;f:Fields;change:<K extends keyof Fields>(k:K,v:Fields[K])=>void}){
  const [reveal,setReveal]=useState(false)
  useEffect(()=>{if(!reveal)return; const timer=setTimeout(()=>setReveal(false),15000); return ()=>clearTimeout(timer)},[reveal])
  const entry=(k:'name'|'phone'|'contactEmail'|'org'|'address'|'subject'|'ssid',label:string,multi=false)=><label>{label}{multi
    ? <textarea aria-label={label} value={f[k]} onChange={e=>change(k,e.target.value)} rows={2} autoComplete="off" spellCheck={false}/>
    : <input aria-label={label} value={f[k]} onChange={e=>change(k,e.target.value)} autoComplete="off" spellCheck={false}/>}</label>
  if(mode==='text'||mode==='url'){
    const label=mode==='url'?'需要编码的网址':'需要编码的文本'
    return <label>{label}<textarea aria-label={label} value={f[mode]} rows={5} onChange={e=>change(mode,e.target.value)} placeholder={mode==='url'?'https://example.org/registration':'粘贴报名说明、链接或任意文字…'} spellCheck={false}/></label>
  }
  if(mode==='wifi')return <>
    {entry('ssid','网络名称（必填）',true)}
    <label>安全类型<select value={f.security} onChange={e=>{change('security',e.target.value as Fields['security']);setReveal(false)}}><option value="WPA">WPA / WPA2 / WPA3 个人</option><option value="WEP">WEP</option><option value="nopass">开放网络（无密码）</option></select></label>
    {f.security!=='nopass'&&<><label>Wi-Fi 密码（必填）<input type={reveal?'text':'password'} value={f.password} onChange={e=>change('password',e.target.value)} autoComplete="off" spellCheck={false}/></label><button type="button" aria-pressed={reveal} onClick={()=>setReveal(v=>!v)}>{reveal?'隐藏密码':'临时显示密码'}</button></>}
    <label className="qr-check"><input type="checkbox" checked={f.hidden} onChange={e=>change('hidden',e.target.checked)}/>隐藏网络</label>
    <small>任何拿到此二维码的人都可读取网络信息，包括密码。请只交给可信的人。</small>
  </>
  if(mode==='contact')return <>{entry('name','联系人姓名（必填）')}{entry('phone','电话')}{entry('contactEmail','联系人邮箱')}{entry('org','单位',true)}<small>联系人信息仅用于本次生成，不写入访问历史。</small></>
  return <>{entry('address','收件人邮箱（必填）')}{entry('subject','邮件主题')}<label>邮件正文<textarea value={f.body} onChange={e=>change('body',e.target.value)} rows={4}/></label></>
}
