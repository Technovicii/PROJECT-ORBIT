import { useContext } from 'react'
import { PaletteContext } from './paletteContext'
import { CanvasPalette } from './CanvasPalette'
import { ChevronDown, ChevronUp, Eraser, Highlighter, PenLine, Pencil, RotateCcw, Undo2 } from 'lucide-react'
import { defaultInkSettings, type InkSettings } from './inkSettings'
import { inkPaths } from './inkGeometry'
import type { InkBrush, StrokeNode } from './nodes'
import './canvasInk.css'

const brushTypes=[['pen','钢笔',PenLine],['pencil','铅笔',Pencil],['highlighter','荧光笔',Highlighter]] as const
const swatches=[['墨黑','#253446'],['白色','#ffffff'],['蓝色','#386cb7'],['红色','#cc424b'],['青绿','#168c83'],['黄色','#f2ca45'],['紫色','#8156c6']] as const
const presets={pen:[2,5,9],pencil:[1,3,6],highlighter:[8,16,26]} as const
type BrushKey=InkSettings['brush']
interface ToolsProps{
  tool:'pen'|'eraser';settings:InkSettings;onChange:(next:InkSettings)=>void;onClose:()=>void;collapsed:boolean;onToggle:()=>void;onUndo:()=>void;canUndo:boolean
}
function previewBrush(settings:InkSettings,kind:BrushKey){
  const b=settings.brushes[kind],brush:InkBrush={kind,...b,seed:127,version:1}
  const s:StrokeNode={id:'preview',boardId:'local-preview',revision:'local-preview',kind:'stroke',z:0,x:0,y:0,width:88,height:34,
    paths:[[{x:12,y:23,p:.21},{x:22,y:17,p:.38},{x:35,y:20,p:.63},{x:49,y:12,p:.85},{x:66,y:15,p:.62},{x:76,y:11,p:.32}]],brush:{...brush,width:Math.min(18,b.width)}}
  return inkPaths(s)
}
export function CanvasInkTools({tool,settings,onChange,onClose,collapsed,onToggle,onUndo,canUndo}:ToolsProps){
  const palette=useContext(PaletteContext)
  const kind=settings.brush,b=settings.brushes[kind],current=brushTypes.find(v=>v[0]===kind)!
  const update=(patch:Partial<InkSettings>)=>onChange({...settings,...patch})
  function brush(patch:Partial<InkSettings['brushes'][BrushKey]>) {update({brushes:{...settings.brushes,[kind]:{...b,...patch}}})}
  function color(v:string){palette?.remember(v);onChange({...settings,brushes:{...settings.brushes,[kind]:{...b,color:v}},recent:[v,...settings.recent.filter(s=>s!==v)].slice(0,5)})}
  function reset(){brush(defaultInkSettings().brushes[kind])}
  function range(name:string,value:number,min:number,max:number,step:number,onValue:(v:number)=>void,suffix=''){
    return <label className="canvas-ink-slider"><span>{name}</span><input type="range" aria-label={name} min={min} max={max} step={step} value={value} onChange={e=>onValue(Number(e.target.value))}/><output>{suffix==='%'?Math.round(value*100):Math.round(value*100)/100}{suffix}</output></label>
  }
  const shown=previewBrush(settings,kind)
  const contrast=(()=>{
    const read=(s:string)=>/^#[0-9a-f]{6}$/i.test(s)?[1,3,5].map(i=>parseInt(s.slice(i,i+2),16)):null
    const ink=read(b.color),raw=typeof document!=='undefined'?getComputedStyle(document.documentElement).getPropertyValue('--background').trim():''
    const bg=read(raw)
    if(!ink||!bg)return false
    const luminance=(rgb:number[])=>rgb.map(v=>{const x=v/255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4}).reduce((acc,v,i)=>acc+v*[.2126,.7152,.0722][i],0)
    const composite=ink.map((v,i)=>v*b.opacity+bg[i]*(1-b.opacity))
    const l1=luminance(composite),l2=luminance(bg)
    return (Math.max(l1,l2)+.05)/(Math.min(l1,l2)+.05)<2
  })()
  return <aside className="canvas-ink-toolbox canvas-float" data-canvas-interactive data-ink-side={settings.side} data-ink-collapsed={collapsed} aria-label={tool==='pen'?'画笔设置面板':'橡皮擦设置面板'}>
    <header><button type="button" aria-label={tool==='pen'?'画笔设置':'橡皮擦设置'} aria-expanded={!collapsed} title="展开或收起设置" onClick={onToggle}>
      {tool==='pen'?<PenLine/>:<Eraser/>}<span>{tool==='pen'?current[1]:'橡皮擦'}</span>{collapsed?<ChevronDown/>:<ChevronUp/>}</button>
      {tool==='pen'&&<span className="canvas-ink-live-color" title="当前墨色与笔宽"><svg width="52" height="26" viewBox="0 0 88 34"><g opacity={b.opacity}><path d={shown.outline} fill={b.color}/>{shown.texture&&<path d={shown.texture} fill="#ffffff" fillOpacity=".32"/>}</g></svg><small>{b.width}</small></span>}
      <button type="button" aria-label="撤销笔迹" title="撤销" disabled={!canUndo} onClick={onUndo}><Undo2/></button>
    </header>
    {!collapsed&&<div className="canvas-ink-settings">
      {tool==='pen'?<>
        <div className="canvas-ink-brushes">
          {brushTypes.map(([k,label,Icon])=>{const p=previewBrush(settings,k),v=settings.brushes[k];return <button type="button" key={k} aria-label={label} aria-pressed={kind===k} onClick={()=>update({brush:k})}>
            <span><Icon/>{label}</span><svg viewBox="0 0 88 34" aria-hidden="true"><g opacity={v.opacity}><path d={p.outline} fill={v.color}/>{p.texture&&<path d={p.texture} fill="#ffffff" fillOpacity=".32"/>}</g></svg>
          </button>})}
        </div>
        <div className="canvas-ink-line"><span>常用粗细</span>{presets[kind].map((n,i)=><button type="button" key={n} aria-label={['细','中','粗'][i]} aria-pressed={b.width===n} title={n+' 世界单位'} onClick={()=>brush({width:n})}><span className="canvas-ink-dot" style={{width:Math.max(4,Math.min(18,n)),height:Math.max(4,Math.min(18,n)),backgroundColor:b.color}}/>{['细','中','粗'][i]}</button>)}</div>
        {range('笔宽',b.width,.25,128,.25,width=>brush({width}))}
        <div className="canvas-ink-color-row"><span>颜色</span><label><input aria-label="墨色" type="color" value={b.color} onChange={e=>color(e.target.value)}/></label>
          {swatches.map(([label,v])=><button type="button" key={v} className="canvas-ink-swatch" aria-label={label} aria-pressed={b.color===v} title={label} onClick={()=>color(v)}><span style={{backgroundColor:v}}/></button>)}
        </div>
        <CanvasPalette label="墨色" color={b.color} opacity={b.opacity} onChange={(color,opacity)=>{onChange({...settings,brushes:{...settings.brushes,[kind]:{...b,color,opacity}},recent:[color,...settings.recent.filter(s=>s!==color)].slice(0,5)})}}/>
        {!!settings.recent.length&&<div className="canvas-ink-color-row"><span>最近</span>{settings.recent.map(v=><button type="button" key={v} className="canvas-ink-swatch" aria-label={'最近色 '+v} aria-pressed={v===b.color} onClick={()=>color(v)}><span style={{backgroundColor:v}}/></button>)}</div>}
        {contrast&&<small className="canvas-ink-contrast">当前墨色在本主题背景上对比度较低，可手动更换；不会自动改变作品颜色。</small>}
        {range('透明度',b.opacity,0,1,.05,opacity=>brush({opacity}),'%')}
        {range('平滑度',b.smoothing,0,1,.05,smoothing=>brush({smoothing}),'%')}
        <label className="canvas-ink-check"><span>启用压感</span><input type="checkbox" aria-label="启用压感" checked={b.pressure} onChange={e=>brush({pressure:e.target.checked})}/></label>
        {b.pressure&&range('压感灵敏度',b.sensitivity,0,1,.05,sensitivity=>brush({sensitivity}),'%')}
        <label className="canvas-ink-check"><span>手绘规整提示</span><input type="checkbox" aria-label="手绘规整提示" checked={settings.recognition} onChange={e=>update({recognition:e.target.checked})}/></label>
      </>:<>
        <div className="canvas-ink-line" role="group" aria-label="橡皮模式"><button type="button" aria-pressed={settings.eraserMode==='whole'} onClick={()=>update({eraserMode:'whole'})}>整笔擦除</button><button type="button" aria-pressed={settings.eraserMode==='partial'} onClick={()=>update({eraserMode:'partial'})}>局部擦除</button></div>
        {range('橡皮大小',settings.eraserRadius,1,128,1,eraserRadius=>update({eraserRadius}))}
        <small>只擦除可编辑笔迹，普通对象、锁定及隐藏的内容不受影响。</small>
      </>}
      <div className="canvas-ink-line" role="group" aria-label="触屏书写"><button type="button" aria-pressed={!settings.fingerDraw} onClick={()=>update({fingerDraw:false})}>仅手写笔书写</button><button type="button" aria-pressed={settings.fingerDraw} onClick={()=>update({fingerDraw:true})}>允许手指绘制</button></div>
      <div className="canvas-ink-line" role="group" aria-label="工具侧"><span>笔盒位置</span><button type="button" aria-pressed={settings.side==='left'} onClick={()=>update({side:'left'})}>左手</button><button type="button" aria-pressed={settings.side==='right'} onClick={()=>update({side:'right'})}>右手</button></div>
      <footer><button type="button" onClick={tool==='pen'?reset:()=>update({eraserMode:defaultInkSettings().eraserMode,eraserRadius:defaultInkSettings().eraserRadius})}><RotateCcw/>恢复默认</button><button type="button" onClick={onClose}>收起设置</button></footer>
    </div>}
  </aside>
}
