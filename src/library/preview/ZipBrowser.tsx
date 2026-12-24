import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { formatSize as size } from '../filePolicy'
import { openZipPreview, type ZipIndex, type ZipMember } from './zipPreviewService'
import { previewByteLimit, previewKind } from './previewPolicy'
import './zipBrowser.css'

type Props = { file: File; renderMember: (file: File) => ReactNode }
type Current = { item: ZipMember; file?: File; message?: string }
const directoryOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')))
const errorText = (error: unknown) => error instanceof Error ? error.message : 'ZIP 无法读取，请下载原始 ZIP。'
const nestedInfo = '内部压缩包仅显示信息，不递归展开；可单独提取下载。'
function previewMessage(item: ZipMember) {
  if (item.blocked) return item.blocked
  if (/\.(?:zip|7z|rar|gz|tgz|bz2|tbz2|xz|txz|tar|cab|zst)$/iu.test(item.name)) return nestedInfo
  const kind = previewKind(item.name)
  if (kind === 'unknown') return '不支持此类型的内部预览；可单独提取下载。'
  if ((item.size ?? 0) > previewByteLimit(kind)) return '超过此格式的预览上限；可单独提取下载。'
  return undefined
}
async function archiveMagic(file: File) {
  const bytes = new Uint8Array(await file.slice(0, 265).arrayBuffer())
  const starts = (...values: number[]) => values.every((v, i) => bytes[i] === v)
  return starts(0x50,0x4b,3,4) || starts(0x50,0x4b,5,6) || starts(0x50,0x4b,7,8)
    || starts(0x52,0x61,0x72,0x21) || starts(0x37,0x7a,0xbc,0xaf,0x27,0x1c)
    || starts(0x1f,0x8b) || starts(0x42,0x5a,0x68) || starts(0xfd,0x37,0x7a,0x58,0x5a,0)
    || starts(0x28,0xb5,0x2f,0xfd) || new TextDecoder().decode(bytes.subarray(257,262)) === 'ustar'
}

export default function ZipBrowser(props: Props) {
  const [source, setSource] = useState({ file: props.file, generation: 0 })
  if (source.file !== props.file) setSource({ file: props.file, generation: source.generation + 1 })
  return <ZipSession key={source.generation} {...props} />
}

function ZipSession({file, renderMember}: Props) {
  const [index,setIndex]=useState<ZipIndex>()
  const [folder,setFolder]=useState('')
  const [expanded,setExpanded]=useState<Set<string>>(new Set())
  const [current,setCurrent]=useState<Current>()
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [notice,setNotice]=useState('')
  const region=useRef<HTMLElement>(null)
  const directory = useRef<HTMLDivElement>(null)
  const scroll = useRef(0)
  useLayoutEffect(() => {
    if (directory.current) directory.current.scrollTop = scroll.current
  }, [current, folder, index])
  const focusNext=useRef<{kind:string; path?:string} | null>(null)
  useEffect(()=>{
    const target=focusNext.current
    if (!target) return
    const button=[...(region.current?.querySelectorAll<HTMLButtonElement>('[data-zip-focus]')??[])]
      .find(b=>b.dataset.zipFocus===target.kind && (target.path===undefined||b.dataset.zipPath===target.path))
    if (button){button.focus({preventScroll:true});focusNext.current=null}
  },[current,folder])
  const active=useRef<AbortController | null>(null)
  const urls=useRef(new Map<string,ReturnType<typeof setTimeout>>())
  useEffect(()=>{
    let opened: ZipIndex | undefined
    const owner=new AbortController(), pending=urls.current
    void openZipPreview(file,owner.signal).then(result=>{
      if(owner.signal.aborted) {void result.close();return}
      opened=result;setIndex(result)
    }).catch(err=>{if (!owner.signal.aborted) setError(errorText(err))})
    return ()=>{
      owner.abort(); active.current?.abort(); void opened?.close()
      for(const [url,id] of pending){clearTimeout(id);URL.revokeObjectURL(url)}
      pending.clear()
    }
  },[file])
  const clear=()=>{
    active.current?.abort(); active.current=null
    setCurrent(undefined);setError('');setBusy(false);setNotice('')
  }
  function download(data:File) {
    // The archive path never leaves the directory view. No navigation or tab is opened.
    const url=URL.createObjectURL(data), anchor=document.createElement('a')
    anchor.href=url;anchor.download=data.name;document.body.append(anchor)
    try { anchor.click() } finally {
      anchor.remove()
      const id=setTimeout(()=>{URL.revokeObjectURL(url);urls.current.delete(url)},1000)
      urls.current.set(url,id)
    }
    setNotice('已发起单文件下载。')
  }
  async function act(item:ZipMember,mode:'preview'|'download') {
    if (!index || busy || item.directory || item.blocked) return
    if (directory.current) scroll.current = directory.current.scrollTop
    const cached=current?.item===item ? current.file : undefined
    clear()
    if (mode==='preview') {
      const message=previewMessage(item)
      if(message){focusNext.current={kind:'back'};setCurrent({item,message});return}
    }
    const job=new AbortController()
    active.current=job;setBusy(true)
    try {
      const data=cached??await index.extract(item.path,job.signal)
      job.signal.throwIfAborted()
      if (mode==='download') {
        download(data)
        if(current?.item===item) setCurrent({...current,file:data})
      } else {
        const nested=await archiveMagic(data)
        job.signal.throwIfAborted()
        focusNext.current={kind:'back'};setCurrent({item,file:data,message:nested?nestedInfo:undefined})
      }
    } catch(err){if(!job.signal.aborted)setError(errorText(err))}
    finally{if(active.current===job){active.current=null;setBusy(false)}}
  }
  const tree=(dir:string):ReactNode=>{
    const entries=index?.children.get(dir)??[]
    if(!entries.length)return <p className="zip-empty">{dir?'此目录为空。':'这是一个空 ZIP。'}</p>
    return <ul className="zip-entries">{entries.map(item=><li key={item.path}>
      {item.directory ? <>
        <div className="zip-row">
          <button type="button" aria-expanded={expanded.has(item.path)} aria-label={(expanded.has(item.path)?'折叠目录 ':'展开目录 ')+item.name}
            onClick={()=>setExpanded(last=>{const next=new Set(last);if(next.has(item.path))next.delete(item.path);else next.add(item.path);return next})}>
            {expanded.has(item.path)?'−':'＋'}</button>
          <button type="button" className="zip-name" data-zip-focus="open" data-zip-path={item.path} aria-label={'打开目录 '+item.name} onClick={()=>{clear();focusNext.current={kind:'up'};scroll.current=0;setFolder(item.path);setExpanded(new Set())}}>{item.name}/</button>
        </div>
        {expanded.has(item.path)&&tree(item.path)}
      </> : <div className="zip-row">
        <span className="zip-name">{item.name}</span><small>原始 {size(item.size??0)} · 压缩 {size(item.compressed??0)}</small>
        {item.blocked ? <span>{item.blocked}，请下载原始 ZIP。</span> : <>
          <button type="button" disabled={busy} data-zip-focus="preview" data-zip-path={item.path} aria-label={'预览 '+item.name} onClick={()=>void act(item,'preview')}>预览</button>
          <button type="button" disabled={busy} aria-label={'提取下载 '+item.name} onClick={()=>void act(item,'download')}>提取下载</button>
        </>}
      </div>}
    </li>)}</ul>
  }
  return <section ref={region} className="zip-browser" aria-label="ZIP 目录浏览">
    {!current && <h4>ZIP 目录</h4>}
    {error&&<p role="alert">{error}</p>}
    {busy&&<p role="status">正在校验和提取所选条目… <button type="button" onClick={clear}>取消提取</button></p>}
    {notice&&<p role="status">{notice}</p>}
    {!index ? (!error&&<p role="status">正在读取 ZIP 目录…</p>) : current ? <>
      <div className="zip-member-tools">
      <span className="zip-name" title={current.item.path}>{current.item.path} · {size(current.item.size??0)}</span>
      <button type="button" data-zip-focus="back" onClick={()=>{focusNext.current={kind:'preview',path:current.item.path};clear()}}>返回 ZIP 目录</button>{' '}
      <button type="button" disabled={busy} aria-label={'提取下载 '+current.item.name} onClick={()=>void act(current.item,'download')}>提取下载</button>
      </div>
      <div className="zip-content">
        {current.message?<p>{current.message}</p>:current.file&&renderMember(current.file)}
      </div>
    </>:<>
      <div className="zip-row"><span className="zip-name">位置：/{folder}</span>
        {folder&&<button type="button" data-zip-focus="up" onClick={()=>{clear();focusNext.current={kind:'open',path:folder};scroll.current=0;setFolder(directoryOf(folder));setExpanded(new Set())}}>上一级目录</button>}
      </div>
      <div className="zip-directory" ref={directory}>{tree(folder)}</div>
    </>}
  </section>
}
