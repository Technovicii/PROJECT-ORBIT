import { memo, useLayoutEffect, useRef, type CSSProperties } from 'react'
import { AlertCircle, Check, RotateCw, X } from 'lucide-react'
import type { CanvasNode, CanvasAsset } from './nodes'
import { useCanvasImage } from './useCanvasImage'
import { geometryPath } from './preciseGeometry'
import { geometryNames } from './usePrecisionEditor'
import { customMindAppearance, mindTextFrame, outlineDetails, outlinePath } from './outline'
import { nodeCssTransform } from './nodeTransform'
import type { WorldBounds } from './nodeGeometry'
import { strokeArtId } from './inkDom'
import { inkPaths } from './inkGeometry'
import './canvasInk.css'

function nodeLabel(node: CanvasNode) {
  if(node.kind==='geometry')return '几何：'+geometryNames[node.geometryKind]
  if(node.kind==='stroke')return '笔迹：'+(node.displayName??({pen:'钢笔',pencil:'铅笔',highlighter:'荧光笔'}[node.brush.kind]))
  const name = node.kind === 'text' ? '文字' : node.kind === 'note' ? '便签' : node.kind === 'shape' ? '图形' : node.kind === 'mind' ? '导图节点' : '图片'
  const text = node.kind === 'image' ? node.alt : node.text
  return name + (text ? '：' + text.slice(0, 100) : '')
}

function readableInk(fill: string) {
  const h = /^#[0-9a-f]{6}$/i.test(fill) ? fill.slice(1) : 'ffffff'
  const [r,g,b] = [0,2,4].map(i => { const x = parseInt(h.slice(i,i+2),16)/255; return x<=.04045?x/12.92:((x+.055)/1.055)**2.4 })
  return .2126*r+.7152*g+.0722*b > .179 ? '#182431' : '#ffffff'
}

export type TextEdit = { node: Exclude<CanvasNode, {kind:'image'|'stroke'|'geometry'}>; isNew: boolean; text: string; height: number; baseRevision: string | null; boardRevision?:string }

function PendingImage({asset,alt}:{asset:CanvasAsset;alt:string}) {
  const ref=useRef<HTMLImageElement>(null)
  useLayoutEffect(()=>{const el=ref.current;if(!el)return;const local=URL.createObjectURL(asset.preview);el.src=local;return()=>{el.removeAttribute('src');URL.revokeObjectURL(local)}},[asset])
  return <img ref={ref} alt={alt} draggable={false}/>
}
function ImageContent({node,scale,lifecycle}:{lifecycle:string|undefined;node:Extract<CanvasNode,{kind:'image'}>;scale:number}) {
  const {url,error,retry} = useCanvasImage(node.assetId, Math.max(node.width,node.height)*scale > 560 ? 'original' : 'preview', node.boardId,lifecycle)
  return url ? <img alt={node.alt} src={url} draggable={false} /> : <div className="canvas-image-state" aria-label={error ?? '正在读取图片'}>
    {error ? <><AlertCircle/><span>{error}</span><button data-canvas-interactive aria-label="重试读取图片" title="重试读取图片" onClick={retry}><RotateCw/></button></> : '读取图片…'}
  </div>
}

function shapeOutline(node:Extract<CanvasNode,{kind:'shape'}>) {
  const {width:w,height:h,stroke,strokeWidth,fill}=node
  const common = {stroke,strokeWidth,fill,fillOpacity:node.fillOpacity,strokeOpacity:node.strokeOpacity,strokeLinejoin:'round' as const}
  return <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
    <path d={outlinePath(node.shape,w,h)} {...common}/>
  </svg>
}

function MindArt({node}:{node:Extract<CanvasNode,{kind:'mind'}>}) {
  const {width:w,height:h}=node,shape=node.mindShape??'rounded',stroke=node.stroke??'#536e83',sw=node.strokeWidth??1,alpha=node.strokeOpacity??1
  return <svg className="ca-node-art" aria-hidden="true" width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
    <path data-mind-outline d={outlinePath(shape,w,h)} fill={node.fillEnabled===false?'none':node.fill} fillOpacity={node.fillOpacity??1} stroke={stroke} strokeOpacity={alpha} strokeWidth={sw} strokeLinejoin="round"/>
    <path d={outlineDetails(shape,w,h)} fill="none" stroke={stroke} strokeOpacity={alpha} strokeWidth={sw}/>
  </svg>
}
function TextArt({node}:{node:Extract<CanvasNode,{kind:'text'}>}) {
  if(!node.showBorder&&!node.showBackground)return null
  const {width:w,height:h}=node,sw=node.showBorder?Math.min(w,h,node.borderWidth??1):0
  return <svg data-text-box-artwork className="ca-node-art" aria-hidden="true" width={w} height={h}>
    {node.showBackground&&<rect width={w} height={h} fill={node.backgroundColor??'#ffffff'} fillOpacity={node.backgroundOpacity??1}/>}
    {sw>0&&<rect x={sw/2} y={sw/2} width={w-sw} height={h-sw} fill="none" stroke={node.borderColor??'#536e83'} strokeWidth={sw} strokeOpacity={node.borderOpacity??1}/>}
  </svg>
}

function InkContent({node}:{node:Extract<CanvasNode,{kind:'stroke'}>}) {
  const paths=inkPaths(node)
  return <svg className="canvas-ink-stroke" width={node.width} height={node.height} viewBox={`0 0 ${node.width} ${node.height}`} aria-hidden="true" focusable="false">
    <g id={strokeArtId(node)} opacity={node.brush.opacity}>
      <path data-ink-outline="" d={paths.outline} fill={node.brush.color} fillRule="nonzero"/>
      {paths.texture&&<path data-ink-texture="" d={paths.texture} fill="#ffffff" fillOpacity=".32" fillRule="nonzero"/>}
    </g>
  </svg>
}
function nodeTextStyle(node:Exclude<CanvasNode,{kind:'image'|'stroke'|'geometry'}>):CSSProperties {
  switch(node.kind) {
    case 'text': return {fontSize:node.fontSize,fontWeight:node.bold?700:400,color:node.color,opacity:node.textOpacity??1,textAlign:node.align}
    case 'note': return {fontSize:node.fontSize,color:readableInk(node.fill),textAlign:node.align}
    case 'mind': return {fontSize:node.fontSize,color:node.color,opacity:node.textOpacity??1,textAlign:node.align,fontWeight:node.parentId===null?650:500}
    default: return {fontSize:18,color:node.fill==='transparent'?'var(--text)':readableInk(node.fill),textAlign:'center'}
  }
}

function TextInput({edit,frame,onChange,onCommit,onCancel,disabled}:{frame?:CSSProperties;edit:TextEdit;onChange:(text:string,height:number)=>void;onCommit:()=>void;onCancel:()=>void;disabled:boolean}) {
  const ref=useRef<HTMLTextAreaElement>(null)
  const composition=useRef(false)
  useLayoutEffect(()=>{const el=ref.current;if(el){el.focus({preventScroll:true});el.setSelectionRange(el.value.length,el.value.length)}},[])
  const resize=()=>{
    const el=ref.current
    if(!el)return
    const old=el.style.height
    el.style.height='0px'
    const height=el.scrollHeight+2
    el.style.height=old
    onChange(el.value,height)
  }
  return <textarea ref={ref} data-canvas-interactive aria-label="对象正文" value={edit.text} readOnly={disabled}
    className="canvas-object-editor" style={{...nodeTextStyle(edit.node),...frame}} spellCheck={false}
    onChange={resize} onCompositionStart={()=>{composition.current=true}} onCompositionEnd={()=>{composition.current=false;resize()}}
    onKeyDown={e=>{
      if(composition.current||e.nativeEvent.isComposing||e.nativeEvent.keyCode===229)return
      if(e.key==='Escape'){e.preventDefault();e.stopPropagation();onCancel()}
      if(e.key==='Enter'&&(e.ctrlKey||e.metaKey||(edit.node.kind==='mind'&&!e.shiftKey))){e.preventDefault();e.stopPropagation();onCommit()}
    }}/>
}

export const CanvasElement=memo(function CanvasElement({node,lifecycle,layer,selected,scale,edit,onSelect,onEdit,onTextChange,onTextCommit,onTextCancel,disabled,pendingAsset,hiddenCount=0,onFold,dropTarget=false,dropPlacement,clip}: {
  clip?:WorldBounds;node:CanvasNode; lifecycle:string|undefined; layer:number; selected:boolean; scale:number; edit:TextEdit|null; onSelect:(id:string)=>void;onEdit:(id:string)=>void;
  onTextChange:(text:string,height:number)=>void;onTextCommit:()=>void;onTextCancel:()=>void;disabled:boolean;pendingAsset?:CanvasAsset;hiddenCount?:number;onFold?:(id:string)=>void;dropTarget?:boolean;dropPlacement?:'child'|'before'|'after'
}) {
  const editing=edit?.node.id===node.id ? edit : null
  const custom=node.kind==='mind'&&customMindAppearance(node),rect=custom?mindTextFrame(node):undefined
  const frame:CSSProperties|undefined=rect?{position:'absolute',left:rect.x,top:rect.y,width:rect.width,height:rect.height,padding:0,overflow:'hidden',minHeight:0}:undefined
  const radius=node.kind==='geometry'?node.strokeWidth/2:0
  // The surface performs the final clip; include strokes whose centerline is
  // only just outside the viewport, especially thick infinite lines.
  const lineClip=clip?{left:clip.left-radius,top:clip.top-radius,right:clip.right+radius,bottom:clip.bottom+radius}:undefined
  return <div data-canvas-node-id={node.id} data-kind={node.kind} data-custom-mind={custom||undefined} data-mind-shape={custom?(node.mindShape??'rounded'):undefined} data-plain-edit={!!editing&&node.kind==='text'&&!node.showBorder&&!node.showBackground||undefined} data-geometry-kind={node.kind==='geometry'?node.geometryKind:undefined} data-drop-target={dropTarget||undefined} data-drop-placement={dropPlacement} data-mind-collapsed={node.kind==='mind'?node.collapsed:undefined} data-mind-parent={node.kind==='mind'?node.parentId??'':undefined} className={'canvas-node canvas-node-'+node.kind}
    role="button" tabIndex={editing?-1:0} aria-label={nodeLabel(node)} aria-pressed={selected} onFocus={e=>{if(e.target===e.currentTarget)onSelect(node.id)}}
    onKeyDown={e=>{if(e.target===e.currentTarget&&e.key==='Enter'&&node.kind!=='image'&&node.kind!=='mind'&&node.kind!=='stroke'&&node.kind!=='geometry'){e.preventDefault();onEdit(node.id)}}}
    style={{left:node.x,top:node.y,width:node.width,height:node.height,zIndex:layer,transform:node.kind==='geometry'?undefined:nodeCssTransform(node),...(node.kind==='note'?{background:node.fillOpacity===undefined?node.fill:`color-mix(in srgb, ${node.fill} ${node.fillOpacity*100}%, transparent)`}:node.kind==='mind'&&!custom?{background:node.fill}:{})}}>
    {node.kind==='geometry'?<svg className="cp-geometry" width={1} height={1} aria-hidden="true"><g transform={`translate(${-node.x} ${-node.y})`}><path d={geometryPath(node,lineClip??{left:node.x-1,top:node.y-1,right:node.x+node.width+1,bottom:node.y+node.height+1})} fill="none" stroke={node.stroke} strokeWidth={node.strokeWidth} strokeOpacity={node.opacity} strokeLinecap="round" strokeLinejoin="round"/></g></svg>:node.kind==='stroke'?<InkContent node={node}/>:node.kind==='image'?(pendingAsset?<PendingImage asset={pendingAsset} alt={node.alt}/>:<ImageContent node={node} scale={scale} lifecycle={lifecycle}/>):<>
      {node.kind==='shape'&&shapeOutline(node)}{node.kind==='text'&&<TextArt node={node}/>} {custom&&<MindArt node={node}/>}
      {editing?<TextInput frame={frame} edit={editing} disabled={disabled} onChange={onTextChange} onCommit={onTextCommit} onCancel={onTextCancel}/>:
        <div className="canvas-object-text" style={{...nodeTextStyle(node),...frame}}>{node.text}</div>}
    </>}
    {node.kind==='mind'&&node.collapsed&&hiddenCount>0&&<button className="canvas-mind-count" data-canvas-interactive aria-label={'展开 '+hiddenCount+' 个隐藏后代'} title={'展开 '+hiddenCount+' 个隐藏后代'} onClick={()=>onFold?.(node.id)}>{hiddenCount}</button>}
  </div>
})

export function CanvasEditActions({onCommit,onCancel,busy}:{onCommit:()=>void;onCancel:()=>void;busy:boolean}) {
  return <div className="canvas-edit-actions canvas-float" data-canvas-interactive>
    <button onClick={onCommit} aria-label="提交正文" title="Ctrl + Enter" disabled={busy}><Check/>完成</button>
    <button onClick={onCancel} aria-label="取消正文" title="Esc" disabled={busy}><X/>取消</button>
  </div>
}
