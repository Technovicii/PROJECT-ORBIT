import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { byteGuard, displayMime, previewKind } from './previewPolicy'
import { checkImage } from './imageHeader'
import { markdownBlocks } from './Markdown'
import './renderer.css'
const PdfPreview = lazy(() => import('./PdfPreview'))
type Props = { blob: Blob; name: string; mime?: string }
const fail = (err:unknown)=> err instanceof Error ? err.message : '无法解析内容，请下载原件查看。'
function Message({text}:{text:string}) {return <p role="status">{text}</p>}

function TextView({blob,kind}:{blob:Blob;kind:'text'|'json'|'markdown'}) {
  const [content,setContent]=useState<{raw:string;formatted?:string;blocks?:ReturnType<typeof markdownBlocks>;note?:string}>()
  const [error,setError]=useState(''),[showRaw,setShowRaw]=useState(false)
  useEffect(()=>{let active=true
    async function load(){const bytes=new Uint8Array(await blob.arrayBuffer())
      let raw:string
      try {const enc=bytes[0]===0xff&&bytes[1]===0xfe?'utf-16le':bytes[0]===0xfe&&bytes[1]===0xff?'utf-16be':'utf-8';raw=new TextDecoder(enc,{fatal:true}).decode(bytes)}catch{throw Error('文本编码无法识别。支持 UTF-8 或带 BOM 的 UTF-16，请下载原件查看。')}
      if(raw.includes('\0'))throw Error('文件含二进制内容，无法按纯文本预览。')
      if(!active)return
      let note:string|undefined, formatted:string|undefined, blocks:ReturnType<typeof markdownBlocks>|undefined
      if(kind==='json'){try{const value=JSON.parse(raw); // Bound pretty-print expansion (deep indent can be quadratic).
        if(raw.length<=128*1024 && safeFormat(value))formatted=JSON.stringify(value,null,2)
        else note='结构较大，显示原始 JSON。'
      }catch{note='JSON 解析失败，已显示原始文本。'}}
      if(kind==='markdown'){try{blocks=markdownBlocks(raw)}catch(err){note=fail(err)}}
      setContent({raw,note,formatted,blocks})
    }void load().catch(e=>{if(active)setError(fail(e))});return()=>{active=false}
  },[blob,kind])
  if(error)return <Message text={error}/>
  if(!content)return <Message text="正在读取文本…"/>
  return <div className="orb-preview-text">{content.note&&<Message text={content.note}/>}
    {content.formatted!==undefined && <button type="button" onClick={()=>setShowRaw(x=>!x)}>{showRaw?'格式化 JSON':'查看原始 JSON'}</button>}
    {content.blocks?<article aria-label="Markdown 内容">{content.blocks}</article>:<pre tabIndex={0} aria-label="文本内容">{(!showRaw && content.formatted!==undefined)?content.formatted:content.raw}</pre>}</div>
}
function safeFormat(value: unknown){let count=0
  function visit(v:unknown,d:number):boolean {if(++count>8192||d>24)return false
    if(v&&typeof v==='object')for(const x of Object.values(v))if(!visit(x,d+1))return false
    return true}return visit(value,0)
}

async function checkMedia(blob:Blob,type:string) {
  const b=new Uint8Array(await blob.slice(0,16).arrayBuffer())
  const chars=(p:number,n:number)=>String.fromCharCode(...b.subarray(p,p+n))
  const ok=type==='audio/wav'?chars(0,4)==='RIFF'&&chars(8,4)==='WAVE':
    type==='audio/mpeg'?chars(0,3)==='ID3'||(b[0]===255&&(b[1]&224)===224):
    type==='video/mp4'?chars(4,4)==='ftyp':chars(0,4)==='\x1aE\xdf\xa3'
  if(!ok)throw Error('媒体文件头与声明格式不一致，无法预览。')
}
// Removing the DOM node or revoking the URL alone does not stop an already-open decoder.
function MediaPlayer({kind,name,url,onFailure}:{kind:'audio'|'video';name:string;url:string;onFailure:()=>void}){
  const media=useRef<HTMLMediaElement|null>(null)
  const attach=useCallback((element:HTMLMediaElement|null)=>{media.current=element},[])
  useLayoutEffect(()=>{
    const element=media.current
    if(!element)return
    let open=true
    function stop(){
      if(!open)return
      open=false
      element!.removeEventListener('error',failed)
      element!.pause()
      element!.removeAttribute('src')
      element!.load()
    }
    function failed(){if(open){stop();onFailure()}}
    element.addEventListener('error',failed)
    element.src=url
    return stop
  },[url,onFailure])
  return kind==='video'?<video ref={attach} className="orb-preview-media" aria-label={name} controls playsInline preload="metadata"/>:<audio ref={attach} className="orb-preview-media" aria-label={name} controls preload="metadata"/>
}
function NativeView({blob,name,kind}:{blob:Blob;name:string;kind:'image'|'audio'|'video'}){
  const [url,setUrl]=useState(''),[error,setError]=useState(''),[zoom,setZoom]=useState(0)
  const ownedUrl=useRef<string|undefined>(undefined)
  const releaseUrl=useCallback(()=>{const value=ownedUrl.current;if(value){ownedUrl.current=undefined;URL.revokeObjectURL(value)}},[])
  useEffect(()=>{let active=true
    const type=displayMime(name)
    async function start(){
      if(kind==='image')await checkImage(blob,type);else await checkMedia(blob,type)
      if(!active)return
      const objectUrl=URL.createObjectURL(blob.slice(0,blob.size,type));ownedUrl.current=objectUrl;setUrl(objectUrl)
    }void start().catch(e=>{if(active)setError(fail(e))})
    return()=>{active=false;releaseUrl()}
  },[blob,name,kind,releaseUrl])
  const failed=useCallback(()=>{releaseUrl();setError(kind==='image'?'图片无法解码，可能已损坏，请下载原件查看。':'媒体无法播放：编码不受此浏览器支持，或文件已损坏。可下载原件。')},[kind,releaseUrl])
  if(error)return <Message text={error}/>
  if(!url)return <Message text="正在读取预览…"/>
  if(kind==='image')return <div><div className="orb-preview-controls"><button type="button" onClick={()=>setZoom(0)}>适应窗口</button>
    <button type="button" aria-label="缩小图片" disabled={zoom===50} onClick={()=>setZoom(Math.max(50,(zoom||100)-25))}>缩小</button>
    <button type="button" aria-label="放大图片" disabled={zoom===200} onClick={()=>setZoom(Math.min(200,(zoom||100)+25))}>放大</button><span>{zoom?zoom+'%':'适应'}</span></div>
    <div className="orb-preview-image"><img alt={name} src={url} onError={failed} style={zoom?{width:zoom+'%',maxWidth:'none',maxHeight:'none'}:undefined}/></div></div>
  return <MediaPlayer kind={kind} name={name} url={url} onFailure={failed}/>
}

/** Caller keys the entire component by verified original/member identity on navigation. */
export default function FileRenderer({blob,name,mime}:Props){
  const kind=previewKind(name,mime??blob.type)
  if(kind==='unknown'||kind==='zip')return <Message text="此文件格式不支持内容预览，可下载原件查看。"/>
  try{byteGuard(blob,kind)}catch(e){return <Message text={fail(e)}/>}
  if(kind==='pdf')return <Suspense fallback={<Message text="正在载入 PDF 阅读器…"/>}><PdfPreview blob={blob}/></Suspense>
  if(kind==='text'||kind==='json'||kind==='markdown')return <TextView blob={blob} kind={kind}/>
  return <NativeView blob={blob} name={name} kind={kind}/>
}
