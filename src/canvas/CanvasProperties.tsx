import { useContext, useState, type ReactNode } from 'react'
import { ChevronDown, Copy, Edit3, Ellipsis, Settings2, Trash2, X, ArrowUpToLine, ArrowDownToLine, Link2 } from 'lucide-react'
import { GeometryDimensions, TransformFields } from './CanvasPrecisionTools'
import { CanvasStrokeProperties } from './CanvasStrokeProperties'
import type { StrokeEditor } from './useStrokeEditor'
import { CanvasPalette } from './CanvasPalette'
import { PaletteContext } from './paletteContext'
import { validHex } from './palettePrefs'
import { TextAppearance } from './CanvasAppearance'
import { noteColors as palette, type CanvasNode } from './nodes'
import { useSelectionBarLayout } from './useSelectionBarLayout'
import type { Size, Point } from './viewport'
const noteColors=palette.map((color,i)=>[['黄色','薄荷','淡蓝','薰衣草','中性'][i],color])
const inks=[['深色','#243445'],['白色','#ffffff'],['青色','#147e78'],['蓝色','#3c6fbd'],['紫色','#7654cc'],['红色','#a43f44']]
const fills=[...noteColors,['白色','#ffffff'],['深色','#243445'],['透明','transparent']]
export type NodeAction='edit'|'copy'|'delete'|'front'|'back'|'ratio'|'connect'
function Option({label,values,value,onChange}:{label:string;values:string[][];value:string;onChange:(v:string)=>void}) {
  const palette=useContext(PaletteContext)
  const options=values.some(e=>e[1]===value)?values:[['当前',value],...values]
  return <label className="canvas-property-field"><span>{label}</span><select aria-label={label} value={value} onChange={e=>{const v=e.target.value;if(validHex(v))palette?.remember(v);onChange(v)}}>{options.map(([label,value])=><option key={value} value={value}>{label}</option>)}</select></label>
}
function NumberEntry({label,value,min=1,max=100000,onChange}:{label:string;value:number;min?:number;max?:number;onChange:(n:number)=>void}) {
  const shown=value
  return <label className="canvas-property-field"><span>{label}</span><input key={shown} aria-label={label} type="number" min={min} max={max} step="any" defaultValue={shown}
    onBlur={e=>{if(e.currentTarget.validity.valid&&e.currentTarget.value&&Number(e.currentTarget.value)!==shown)onChange(Number(e.currentTarget.value));else e.currentTarget.value=String(shown)}}
    onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();if(e.key==='Escape'){e.currentTarget.value=String(shown);e.currentTarget.blur()}}}/></label>
}
function Action({name,icon,run,disabled}:{name:string;icon:ReactNode;run:()=>void;disabled?:boolean}) {
  return <button aria-label={name} title={name} disabled={disabled} onClick={run}>{icon}<span>{name}</span></button>
}
export function CanvasProperties({node,enabled,onPatch,onAction,onClose,onTransform,strokeEditor}:{strokeEditor:StrokeEditor;onTransform:(op:{rotate?:number;flip?:'x'|'y';reset?:boolean})=>void;node:CanvasNode;enabled:boolean;onPatch:(node:CanvasNode)=>void;onAction:(action:NodeAction)=>void;onClose:()=>void}) {
  const [expanded,setExpanded]=useState(false)
  function patch(p:Record<string,unknown>){onPatch({...node,...p} as CanvasNode)}
  return <div className="canvas-property-panel canvas-float" data-canvas-interactive>
    <header><span><Settings2/>对象属性</span><button aria-label="收起属性面板" title="收起属性面板" onClick={onClose}><X/></button></header>
    <fieldset disabled={!enabled}>
      {(node.kind==='text'||node.kind==='note')&&<>
        <NumberEntry label="字号" value={node.fontSize} min={8} max={144} onChange={fontSize=>patch({fontSize})}/>
        {node.kind==='text'?<>
          <label className="canvas-property-field"><span>粗体</span><input aria-label="粗体" type="checkbox" checked={node.bold} onChange={e=>patch({bold:e.target.checked})}/></label>
          <TextAppearance node={node} patch={patch}/><Option label="文字颜色" value={node.color} values={inks} onChange={color=>patch({color})}/>
        </>:<><Option label="便签颜色" values={noteColors} value={node.fill} onChange={fill=>patch({fill})}/><CanvasPalette label="便签颜色" color={node.fill} opacity={node.fillOpacity??1} onChange={(fill,fillOpacity)=>patch({fill,fillOpacity})}/></>}
        <Option label="对齐方式" values={ [['左对齐','left'],['居中','center'],['右对齐','right']] } value={node.align} onChange={align=>patch({align})}/>
      </>}
      {node.kind==='shape'&&<>
        <Option label="填充颜色" values={fills} value={node.fill} onChange={fill=>patch({fill})}/>
        <CanvasPalette label="填充颜色" color={node.fill==='transparent'?'#ffffff':node.fill} opacity={node.fillOpacity??1} onChange={(fill,fillOpacity)=>patch({fill,fillOpacity})}/>
        <button aria-label="透明填充" title="透明填充" onClick={()=>patch({fill:'transparent'})}>透明填充</button>
        <Option label="描边颜色" value={node.stroke} values={[...inks,['透明','transparent']]} onChange={stroke=>patch({stroke})}/>
        <CanvasPalette label="描边颜色" color={node.stroke==='transparent'?'#536e83':node.stroke} opacity={node.strokeOpacity??1} onChange={(stroke,strokeOpacity)=>patch({stroke,strokeOpacity})}/><NumberEntry label="描边粗细" value={node.strokeWidth} min={0} max={32} onChange={strokeWidth=>patch({strokeWidth})}/>
      </>}
      {node.kind==='geometry'&&<><GeometryDimensions node={node} patch={onPatch}/><Option label="描边颜色" value={node.stroke} values={inks} onChange={stroke=>patch({stroke})}/><CanvasPalette label="几何线色" color={node.stroke} opacity={node.opacity} onChange={(stroke,opacity)=>patch({stroke,opacity})}/><NumberEntry label="描边粗细" value={node.strokeWidth} min={.25} max={32} onChange={strokeWidth=>patch({strokeWidth})}/></>}
      {node.kind==='image'&&<>
        <label className="canvas-property-field"><span>替代文字</span><textarea aria-label="替代文字" key={node.alt} defaultValue={node.alt}
          onBlur={e=>{if(e.currentTarget.value!==node.alt)patch({alt:e.currentTarget.value})}}/></label>
        <button aria-label="恢复原比例" onClick={()=>onAction('ratio')}>恢复原比例</button>
      </>}
      {node.kind==='stroke'?<CanvasStrokeProperties node={node} editor={strokeEditor}/>:node.kind==='geometry'?null:<><button aria-label="尺寸设置" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)} className="canvas-property-more"><ChevronDown/>尺寸设置</button>
      {expanded&&<>
        <NumberEntry label="宽度" value={node.width} min={24} onChange={width=>patch({width,...node.kind==='image'?{height:node.height*width/node.width}:{}})}/>
        {node.kind==='shape'||node.kind==='image'?<NumberEntry label="高度" value={node.height} min={24} onChange={height=>patch({height,...node.kind==='image'?{width:node.width*height/node.height}:{}})}/>:null}
      </>}</>}
      {node.kind!=='mind'&&<TransformFields rotation={node.rotation??0} run={onTransform}/>}
    </fieldset>
  </div>
}

export function CanvasSelectionBar({anchor,bottom,size,node,menu,setMenu,panel,setPanel,enabled,run,brush}:{brush?:ReactNode;anchor:Point;bottom?:Point;size:Size;node:CanvasNode;menu:boolean;setMenu:(v:boolean)=>void;panel:boolean;setPanel:(v:boolean)=>void;enabled:boolean;run:(action:NodeAction)=>void}) {
  const layout=useSelectionBarLayout({bounds:{left:anchor.x,top:anchor.y,right:bottom?.x??anchor.x,bottom:bottom?.y??anchor.y},size,menuOpen:menu})
  return <div ref={layout.barRef} className="canvas-selection-bar canvas-float" style={{left:layout.left,top:layout.top}} data-placement={layout.placement} data-compact={layout.compact||undefined} data-canvas-interactive>
    {node.kind!=='image'&&node.kind!=='stroke'&&node.kind!=='geometry'&&<button title="编辑正文" aria-label="编辑正文" disabled={!enabled} onClick={()=>run('edit')}><Edit3/></button>}
    <button aria-label="对象属性" title="对象属性" aria-expanded={panel} onClick={()=>setPanel(!panel)}><Settings2/></button>
    {brush}<button aria-label="更多操作" title="更多操作" aria-expanded={menu} onClick={()=>setMenu(!menu)}><Ellipsis/></button>
    {menu&&<div className="canvas-node-menu canvas-float" data-open-up={layout.menuAbove}>

      {node.kind!=='stroke'&&<Action name="从当前项连接" icon={<Link2/>} run={()=>{setMenu(false);run('connect')}} disabled={!enabled}/>}
      <Action name="置顶" icon={<ArrowUpToLine/>} run={()=>{setMenu(false);run('front')}} disabled={!enabled}/>
      <Action name="置底" icon={<ArrowDownToLine/>} run={()=>{setMenu(false);run('back')}} disabled={!enabled}/>
      <Action name="复制对象" icon={<Copy/>} run={()=>{setMenu(false);run('copy')}} disabled={!enabled}/>
      <Action name="删除对象" icon={<Trash2/>} run={()=>{setMenu(false);run('delete')}} disabled={!enabled}/>
    </div>}
  </div>
}
