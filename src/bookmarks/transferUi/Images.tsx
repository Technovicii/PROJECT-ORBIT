import {useEffect,useRef,useState,type ReactNode} from 'react'
import {readImage} from '../repository'
import {canvasPng,CENTER,drawCrop,openRaster} from '../siteResources/images'
export function BookmarkImage({imageId,fallback,className}:{imageId?:string;fallback:ReactNode;className?:string}){
  const ref=useRef<HTMLSpanElement>(null),[url,setUrl]=useState<{id:string;url:string}|null>(null)
  useEffect(()=>{
    if(!imageId||!ref.current)return
    let gone=false,objectUrl:string|undefined,token=0
    const clear=()=>{token++;if(objectUrl)URL.revokeObjectURL(objectUrl);objectUrl=undefined;if(!gone)setUrl(null)}
    const load=async()=>{const n=++token;try{
      const blob=await readImage(imageId)
      if(gone||n!==token||!blob||blob.type!=='image/png')return
      objectUrl=URL.createObjectURL(blob);setUrl({id:imageId,url:objectUrl})
    }catch{/* missing local bitmap => fallback */}}
    let observer:IntersectionObserver|undefined
    if(typeof IntersectionObserver==='function'){
      observer=new IntersectionObserver(es=>{if(es.some(e=>e.isIntersecting))void load();else clear()},{rootMargin:'150px'})
      observer.observe(ref.current)
    }else void load()
    return ()=>{gone=true;observer?.disconnect();clear()}
  },[imageId])
  return <span ref={ref} className={className}>{url&&url.id===imageId?<img src={url.url} alt="" loading="lazy"/>:fallback}</span>
}
export function ImageFields({kind,value,hasExisting,onChange,onPendingChange}:{kind:'icon'|'cover';value:Blob|null|undefined;hasExisting:boolean;onChange:(blob:Blob|null)=>void;onPendingChange?:(value:boolean)=>void}){
  const label=kind==='icon'?'图标':'封面',ref=useRef<HTMLCanvasElement>(null),seq=useRef(0),owned=useRef<ImageBitmap|null>(null)
  const [pic,setPic]=useState<ImageBitmap|null>(null),[crop,setCrop]=useState(CENTER),[error,setError]=useState(''),[saved,setSaved]=useState(false)
  useEffect(()=>()=>{seq.current++;owned.current?.close()},[])
  useEffect(()=>()=>onPendingChange?.(false),[onPendingChange])
  useEffect(()=>{if(pic&&ref.current)drawCrop(ref.current,pic,kind,crop)},[pic,crop,kind])
  const select=async(file?:File)=>{if(!file)return;const n=++seq.current;setError('');setSaved(false);owned.current?.close();owned.current=null;setPic(null);onPendingChange?.(true)
    try{const p=await openRaster(file);if(n!==seq.current){p.close();return}
      owned.current=p;setPic(p);setCrop(CENTER)
    }catch(e){if(n===seq.current){setError((e as Error).message);onPendingChange?.(false)}}}
  const apply=async()=>{if(!ref.current||!pic)return;const n=seq.current
    try{const b=await canvasPng(ref.current);if(n===seq.current){onChange(b);setSaved(true);onPendingChange?.(false)}}catch(e){setError((e as Error).message)}}
  return <fieldset className="bm-image-fields"><legend>{label}</legend><label>选择本地{label}<input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{void select(e.currentTarget.files?.[0]);e.currentTarget.value=''}}/></label>
    {pic&&<><canvas ref={ref} aria-label={label+'裁切预览'}/>{([['x','水平位置',0,1],['y','垂直位置',0,1],['zoom','缩放',1,3]] as const).map(([k,name,min,max])=><label key={k}>{name}<input type="range" min={min} max={max} step=".01" value={crop[k]} onChange={e=>{seq.current++;onPendingChange?.(true);setSaved(false);setCrop({...crop,[k]:Number(e.target.value)})}}/></label>)}<button type="button" onClick={()=>void apply()}>应用{label}裁切</button></>}
    {(hasExisting||value||pic)&&<button type="button" onClick={()=>{seq.current++;owned.current?.close();owned.current=null;setPic(null);setSaved(false);setError('');onChange(null);onPendingChange?.(false)}}>恢复默认{label}</button>}
    <small role="status">{error||((value===null)?'保存后恢复默认':saved?'裁切已应用，请保存收藏':pic?'调整后请先应用裁切':'PNG / JPEG / WebP，最多 4 MiB')}</small></fieldset>
}
