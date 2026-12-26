import { useCallback,useContext,useEffect,useRef,useState,type ReactNode,type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Pipette,Star,X } from 'lucide-react'
import { PaletteContext } from './paletteContext'
import { parseHex,parseRgb,rgbOf,validHex,readPalettePrefs,writePalettePrefs,rememberColor,toggleFavorite } from './palettePrefs'
import type { Point } from './viewport'
import './canvasPalette.css'

type Picker={controller:AbortController;resolve:(color:string|null)=>void;target:HTMLElement;surface:HTMLElement;savedFocus:HTMLElement|null;reading:boolean}
type EyeDropperConstructor=new()=>{open:(options:{signal:AbortSignal})=>Promise<{sRGBHex:string}>}
export function CanvasPaletteProvider({children,surfaceRef,sample}:{
  children:ReactNode;surfaceRef:RefObject<HTMLDivElement|null>;sample:(client:Point,signal:AbortSignal)=>Promise<string>
}){
  const [prefs,setPrefs]=useState(readPalettePrefs),[picker,setPicker]=useState<Picker|null>(null)
  const active=useRef<Picker|null>(null),overlay=useRef<HTMLDivElement>(null)
  const native=useRef<AbortController|null>(null)
  const [error,setError]=useState('')
  const finish=useCallback((p:Picker,color:string|null)=>{
    if(active.current!==p)return
    active.current=null;p.controller.abort();setPicker(null);p.resolve(color)
    requestAnimationFrame(()=>{if(p.savedFocus?.isConnected)p.savedFocus.focus({preventScroll:true})})
  },[])
  const update=useCallback((fn:(old:typeof prefs)=>typeof prefs)=>setPrefs(fn),[])
  useEffect(()=>{writePalettePrefs(prefs)},[prefs])
  useEffect(()=>()=>{native.current?.abort();const p=active.current;if(p){active.current=null;p.controller.abort();p.resolve(null)}},[])
  useEffect(()=>{
    if(!picker)return
    picker.surface.classList.add('canvas-color-picking');overlay.current?.focus({preventScroll:true})
    const esc=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();finish(picker,null)}}
    window.addEventListener('keydown',esc,true)
    return()=>{window.removeEventListener('keydown',esc,true);picker.surface.classList.remove('canvas-color-picking')}
  },[picker,finish])
  async function pick(target:HTMLElement):Promise<string|null>{
    if(active.current||native.current)return null
    const ctor=(window as unknown as {EyeDropper?:EyeDropperConstructor}).EyeDropper
    if(ctor){
      const c=new AbortController();native.current=c
      try{const result=await new ctor().open({signal:c.signal});return parseHex(result.sRGBHex)}
      catch(e){if(c.signal.aborted||e instanceof DOMException&&e.name==='AbortError')return null
        // A native picker can be unavailable in a restricted browser.
        if(!(e instanceof DOMException)||!['NotAllowedError','NotSupportedError','InvalidStateError','SecurityError'].includes(e.name))return null}
      finally{if(native.current===c)native.current=null}
    }
    const surface=surfaceRef.current;if(!surface||!target.isConnected)return null
    setError('')
    return new Promise(resolve=>{const p:Picker={controller:new AbortController(),resolve,target,surface,savedFocus:document.activeElement instanceof HTMLElement?document.activeElement:null,reading:false};active.current=p;setPicker(p)})
  }
  async function choose(p:Picker,client:Point){
    if(active.current!==p||p.reading)return
    p.reading=true;setError('正在读取画布颜色…')
    try{const color=await sample(client,p.controller.signal);if(p.controller.signal.aborted)return;if(!p.target.isConnected){finish(p,null);return}
      if(!validHex(color))throw new Error('未能读取有效颜色。');finish(p,color.toLowerCase())
    }catch(e){if(!p.controller.signal.aborted){p.reading=false;setError(e instanceof Error?e.message:'读取颜色失败，请重试或取消。')}}
  }
  return <PaletteContext.Provider value={{prefs,pick,remember:color=>update(old=>rememberColor(old,color)),favorite:color=>update(old=>toggleFavorite(old,color))}}>
    {children}
    {picker&&createPortal(<div ref={overlay} className="canvas-color-picker-overlay" tabIndex={0} data-canvas-interactive role="group" aria-label="画布吸管取色"
      onPointerDown={e=>{e.preventDefault();e.stopPropagation()}} onPointerUp={e=>{e.preventDefault();e.stopPropagation();if(e.button===0)void choose(picker,{x:e.clientX,y:e.clientY})}}
      onClick={e=>{e.preventDefault();e.stopPropagation()}} onContextMenu={e=>{e.preventDefault();e.stopPropagation();finish(picker,null)}}>
      <div className="canvas-float canvas-picker-message" onPointerDown={e=>e.stopPropagation()} onPointerUp={e=>e.stopPropagation()} onClick={e=>e.stopPropagation()}>
        <span role="status">{error||'点击作品上的颜色，Esc 取消（忽略工具栏与参考线）'}</span><button aria-label="取消吸管取色" type="button" onClick={()=>finish(picker,null)}><X/>取消</button>
      </div></div>,picker.surface)}
  </PaletteContext.Provider>
}
const swatches=['#243445','#ffffff','#4b85db','#147e78','#7654cc','#a43f44','#f2ca45','#fff1b5','#c9efde','#d6e7ff','#e5d9f8','#ebedf1']
export function CanvasPalette({label,color,opacity,onChange,disabled=false}:{
  label:string;color:string;opacity?:number;onChange:(color:string,opacity:number)=>void;disabled?:boolean
}){
  const ctx=useContext(PaletteContext)
  const initial=validHex(color)?color.toLowerCase():'#334155'
  const [draft,setDraft]=useState({key:initial+':'+opacity,hex:initial,rgb:rgbOf(initial).map(String),alpha:String(opacity??1),mode:'hex' as 'hex'|'rgb'})
  const key=initial+':'+opacity
  const current=draft.key===key?draft:{key,hex:initial,rgb:rgbOf(initial).map(String),alpha:String(opacity??1),mode:'hex' as const}
  const [notice,setNotice]=useState(''),[picking,setPicking]=useState(false)
  const trigger=useRef<HTMLButtonElement>(null),mounted=useRef(true),live=useRef({key,disabled,onChange})
  useEffect(()=>{live.current={key,disabled,onChange}},[key,disabled,onChange])
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[])
  const apply=(value:string,alpha:number)=>{
    if(!validHex(value)||!Number.isFinite(alpha)||alpha<0||alpha>1){setNotice('请输入有效 HEX、RGB 或 0–1 的透明度。');return}
    setNotice('');ctx?.remember(value);onChange(value,alpha)
  }
  const alpha=()=>{const a=current.alpha.trim();return a===''?NaN:Number(a)}
  function submit(){const v=current.mode==='hex'?parseHex(current.hex):parseRgb(current.rgb);if(!v){setNotice('无效颜色：HEX 需六位，RGB 各为 0–255 的整数。');return}apply(v,opacity===undefined?1:alpha())}
  async function eye(){
    if(!ctx||!trigger.current||picking)return
    setPicking(true);setNotice('')
    const target=trigger.current,saved=key,value=await ctx.pick(target)
    if(!mounted.current)return
    setPicking(false)
    if(!value||live.current.key!==saved||live.current.disabled)return
    ctx.remember(value);live.current.onChange(value,opacity??1)
  }
  const keys=(e:React.KeyboardEvent)=>{if(e.nativeEvent.isComposing||e.keyCode===229)return
    if(e.key==='Enter'){e.preventDefault();e.stopPropagation();submit()}
    else if(e.key==='Escape'){e.preventDefault();e.stopPropagation();setDraft({key,hex:initial,rgb:rgbOf(initial).map(String),alpha:String(opacity??1),mode:'hex'});setNotice('')}}
  const pickSwatch=(value:string)=>apply(value,opacity??1)
  const group=(name:string,colors:readonly string[])=><div className="canvas-palette-swatches" role="group" aria-label={label+name}>{colors.map(v=><button key={v} type="button" disabled={disabled} aria-label={name+' '+v} aria-pressed={initial===v} title={v} onClick={()=>pickSwatch(v)} style={{'--swatch':v} as React.CSSProperties}/>)}</div>
  return <details className="canvas-palette" data-canvas-interactive>
    <summary aria-label={'自定义'+label}><span className="canvas-palette-preview" style={{background:initial,opacity:opacity??1}}/>自定义{label}<small>{initial.toUpperCase()}</small></summary>
    <fieldset disabled={disabled||picking}>
      {group('色板',swatches)}
      <div className="canvas-palette-fields">
        <label><span>HEX</span><input aria-label={label+' HEX'} value={current.hex} maxLength={7} onKeyDown={keys} onChange={e=>{const hex=e.target.value,parsed=parseHex(hex);setDraft({...current,mode:'hex',hex,...parsed?{rgb:rgbOf(parsed).map(String)}:{}})}}/></label>
        <div className="canvas-palette-rgb">{['R','G','B'].map((c,i)=><label key={c}><span>{c}</span><input inputMode="numeric" aria-label={label+' '+c} value={current.rgb[i]} maxLength={3} onKeyDown={keys} onChange={e=>{const rgb=current.rgb.map((v,j)=>i===j?e.target.value:v),parsed=parseRgb(rgb);setDraft({...current,mode:'rgb',rgb,...parsed?{hex:parsed}:{}})}}/></label>)}</div>
        {opacity!==undefined&&<label><span>不透明度（0–1）</span><input aria-label={label+' 不透明度'} inputMode="decimal" value={current.alpha} onKeyDown={keys} onChange={e=>setDraft({...current,alpha:e.target.value})}/></label>}
      </div>
      <div className="canvas-palette-actions"><button type="button" aria-label={'应用'+label} onClick={submit}>应用</button><button type="button" ref={trigger} aria-label={label+' 吸管'} disabled={!ctx} onClick={()=>void eye()}><Pipette/>吸管</button><button type="button" aria-label={label+' 收藏色'} aria-pressed={ctx?.prefs.favorites.includes(initial)??false} disabled={!ctx} onClick={()=>ctx?.favorite(initial)}><Star/>收藏</button></div>
      {ctx&&ctx.prefs.recent.length>0&&<><small>最近色</small>{group('最近色',ctx.prefs.recent)}</>}
      {ctx&&ctx.prefs.favorites.length>0&&<><small>收藏色</small>{group('收藏色',ctx.prefs.favorites)}</>}
    </fieldset>
    {picking&&<small role="status">正在取色，Esc 取消。</small>}{notice&&<small role="alert">{notice}</small>}
  </details>
}
