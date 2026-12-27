import {useMemo,useRef,useState,useSyncExternalStore,type PointerEvent} from 'react'
import {dragCrop,editCrop,fitRatio,full,type Crop} from './model'
import type {Row} from './useQueue'
// Allocating a URL during render would leak on an abandoned React render.
function useBlobUrl(blob:Blob|null|undefined,mime?:string){
  const store=useMemo(()=>{
    let url=''
    return {read:()=>url,subscribe:(notify:()=>void)=>{
      if(!blob)return ()=>{}
      url=URL.createObjectURL(mime?blob.slice(0,blob.size,mime):blob);notify()
      return ()=>{URL.revokeObjectURL(url);url=''}
    }}
  },[blob,mime])
  return useSyncExternalStore(store.subscribe,store.read)
}
export function Thumbnail({blob}:{blob:Blob}){const url=useBlobUrl(blob);return url?<img alt="" src={url}/>:null}

export function Preview({row,edit}:{row:Row;edit:(c:Crop,ratio?:string)=>void}){
  const info=row.info!,crop=row.crop!,source=useBlobUrl(row.file,info.mime),result=useBlobUrl(row.output?.blob)
  const [zoom,setZoom]=useState(false),[slide,setSlide]=useState(50),region=useRef<HTMLDivElement>(null)
  const gesture=useRef<{key:string;id:number;startX:number;startY:number;crop:Crop;w:number;h:number}|null>(null)
  const ratioKey=row.ratio||'free',ratioValue=(v:string)=>v==='original'?info.width/info.height:v==='1:1'?1:v==='4:3'?4/3:v==='16:9'?16/9:0
  const busy=row.status==='queued',out=row.output||crop
  const start=(e:PointerEvent<HTMLDivElement>)=>{
    if(busy||e.button!==0||gesture.current)return
    const hit=(e.target as HTMLElement).closest<HTMLElement>('[data-grip]'),rect=region.current!.getBoundingClientRect()
    if(!hit||!rect.width||!rect.height)return
    e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId)
    gesture.current={key:hit.dataset.grip!,id:e.pointerId,startX:e.clientX,startY:e.clientY,crop:{...crop},w:rect.width,h:rect.height}
  }
  const move=(e:PointerEvent<HTMLDivElement>)=>{
    const g=gesture.current;if(!g||g.id!==e.pointerId)return
    edit(dragCrop(info,g.crop,g.key,(e.clientX-g.startX)*info.width/g.w,(e.clientY-g.startY)*info.height/g.h,ratioValue(ratioKey)))
  }
  return <section className="lim-preview" aria-label="图片预览和裁剪">
    <h3>裁剪原图</h3><p>{info.width} × {info.height} 像素 · 已按原件方向显示</p>
    <div className="lim-crop-pad"><div ref={region} className="lim-crop-image" style={{aspectRatio:info.width+'/'+info.height,maxWidth:'min(100%, '+(300*info.width/info.height)+'px)'}}
      onPointerDown={start} onPointerMove={move} onPointerUp={e=>{move(e);gesture.current=null}} onPointerCancel={()=>{gesture.current=null}} onLostPointerCapture={()=>{gesture.current=null}}>
      {source&&<img draggable={false} src={source} alt="定向后的原图"/>}
      <div className="lim-outline" data-grip="move" style={{left:crop.x/info.width*100+'%',top:crop.y/info.height*100+'%',width:crop.width/info.width*100+'%',height:crop.height/info.height*100+'%'}}>
        {['nw','ne','sw','se'].map(p=><i key={p} className={'lim-'+p} data-grip={p}/>)}</div>
    </div></div>
    <fieldset disabled={busy}><legend>裁剪区域（原图像素）</legend><label>裁剪比例<select value={ratioKey} onChange={e=>edit(fitRatio(info,ratioValue(e.target.value)),e.target.value)}>
      <option value="free">自由</option><option value="original">原比例</option>{['1:1','4:3','16:9'].map(v=><option key={v}>{v}</option>)}</select></label>
      <div className="lim-crop-numbers">{(['x','y','width','height'] as const).map((k,i)=><label key={k}>{['左','上','裁剪宽','裁剪高'][i]}
        <PixelInput value={crop[k]} min={i<2?0:1} max={i%2?info.height:info.width} onDone={n=>edit(editCrop(info,crop,k,n,ratioValue(ratioKey)))}/></label>)}</div>
      <button type="button" onClick={()=>edit(full(info),'free')}>重置裁剪</button></fieldset>
    {row.output&&source&&result&&<><h3>原图 / 结果对比</h3><p>裁剪区域与成品共用视口。拖动滑杆比较；100% 时可滚动平移。</p>
      <button type="button" aria-pressed={zoom} onClick={()=>setZoom(v=>!v)}>{zoom?'适应窗口':'100% 细节'}</button>
      <div className="lim-pan"><div className="lim-compare" style={{width:zoom?out.width+'px':'100%',aspectRatio:out.width+'/'+out.height}}>
        <img alt="实际编码结果" src={result}/>
        <div className="lim-before" style={{clipPath:'inset(0 '+(100-slide)+'% 0 0)'}}>
          <img alt="对应原图裁剪区域" src={source} style={{width:info.width/crop.width*100+'%',height:info.height/crop.height*100+'%',
            left:-crop.x/crop.width*100+'%',top:-crop.y/crop.height*100+'%'}}/></div>
        <span style={{left:slide+'%'}}/></div></div>
      <label>对比滑杆（左原图，右结果）<input aria-label="原图与结果对比滑杆" type="range" min={0} max={100} value={slide} onChange={e=>setSlide(+e.target.value)}/></label></>}
  </section>
}
function PixelInput({value,min,max,onDone}:{value:number;min:number;max:number;onDone:(n:number)=>void}){
  // Remount only when the committed pixel value changes; partial numeric strings remain editable until blur.
  return <input key={value} type="number" defaultValue={value} min={min} max={max} step={1}
    onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur()}} onBlur={e=>{const n=e.target.valueAsNumber
      e.target.value=String(value);if(Number.isFinite(n)&&n!==value)onDone(n)}}/>
}
