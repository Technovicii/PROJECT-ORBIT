import {useEffect,useRef,useState} from 'react'
import {Download,FileUp} from 'lucide-react'
import {useToolFeedback} from '../../runtime'
import {readTextFile} from './textModel'
export function DownloadText({text,name}:{text:string;name:string}){
  const feedback=useToolFeedback(), urls=useRef(new Map<string,number>())
  useEffect(()=>{const active=urls.current;return()=>{for(const [url,t] of active){clearTimeout(t);URL.revokeObjectURL(url)}active.clear()}},[])
  function save(){
    let url=''
    try{
      url=URL.createObjectURL(new Blob([text],{type:name.endsWith('.json')?'application/json;charset=utf-8':'text/plain;charset=utf-8'}))
      const a=document.createElement('a');a.href=url;a.download=name;a.click()
      const key=url
      urls.current.set(key,window.setTimeout(()=>{URL.revokeObjectURL(key);urls.current.delete(key)},1000))
      feedback('已发起本地下载。')
    }catch{if(url)URL.revokeObjectURL(url);feedback('下载未能启动，请复制结果并手动保存。')}
  }
  return <button onClick={save}><Download aria-hidden="true"/>下载 {name.endsWith('.json')?'JSON':'TXT'}</button>
}

export function ImportText({current,onChange,title='导入 UTF-8 文件'}:{current:string;onChange:(value:string)=>void;title?:string}){
  const [error,setError]=useState(''),input=useRef<HTMLInputElement>(null),generation=useRef(0),latest=useRef(current)
  const feedback=useToolFeedback()
  useEffect(()=>{latest.current=current;++generation.current},[current])
  useEffect(()=>()=>{++generation.current},[])
  async function load(file:File|undefined){
    if(!file)return
    setError('');const ticket=++generation.current, original=latest.current
    try{
      const value=await readTextFile(file)
      if(ticket!==generation.current||latest.current!==original)return
      if(original!==''&&!window.confirm('用此文件替换当前输入？'))return
      onChange(value);feedback('已在本地读取 UTF-8 文本。')
    }catch(e){if(ticket===generation.current)setError((e as Error).message)}
  }
  return <><input ref={input} hidden type="file" aria-label={title} accept=".txt,.json,text/plain,application/json" onChange={e=>{const f=e.target.files?.[0];e.target.value='';void load(f)}}/><button onClick={()=>input.current?.click()}><FileUp aria-hidden="true"/>{title}</button>{error&&<p className="lab-inline-error" role="alert">{error}</p>}</>
}
