import { useLayoutEffect, useRef } from 'react'
import type { WorldBounds } from './nodeGeometry'
import type { SnapGuide } from './selectionGeometry'
import { worldToScreen, type CanvasView, type Size } from './viewport'
import './canvasSelection.css'

export function CanvasSelectionOverlay({view,size,marquee,selection,guides}:{view:CanvasView;size:Size;marquee:WorldBounds|null;selection:WorldBounds|null;guides:SnapGuide[]}) {
  const box=(b:WorldBounds)=>{const p=worldToScreen({x:b.left,y:b.top},view,size);return p?{left:p.x,top:p.y,width:(b.right-b.left)*view.scale,height:(b.bottom-b.top)*view.scale}:undefined}
  return <div className="canvas-selection-glass" aria-hidden="true">
    {selection&&<div className="canvas-multi-outline" style={box(selection)}/>}
    {marquee&&<div data-canvas-marquee="" className="canvas-marquee" style={box(marquee)}/>}
    {guides.map(g=>{
      const x=g.axis==='x',p=worldToScreen({x:x?g.value:g.from,y:x?g.from:g.value},view,size)
      if(!p)return null
      const d=(g.to-g.from)*view.scale
      return <div key={g.axis} data-canvas-snap-axis={g.axis} className="canvas-ranking-guide" style={{left:p.x,top:p.y,width:x?1:Math.max(1,d),height:x?Math.max(1,d):1}}>
        {g.gap!==undefined&&<span>{Math.round(g.gap*10)/10}</span>}</div>
    })}
  </div>
}
export function BatchDeleteDialog({count,onConfirm,onCancel}:{count:number;onConfirm:()=>void;onCancel:()=>void}){
  const d=useRef<HTMLDialogElement>(null),cancel=useRef<HTMLButtonElement>(null)
  useLayoutEffect(()=>{const el=d.current;if(el&&!el.open){el.showModal();cancel.current?.focus()}},[])
  return <dialog ref={d} aria-label="确认批量删除" className="canvas-delete-dialog canvas-float" onCancel={e=>{e.preventDefault();onCancel()}}>
    <h3>删除所选内容？</h3><p>选区包含整棵思维导图，将一并移除 {count} 个导图节点及相关连线。删除后可撤销。</p>
    <div className="canvas-delete-options"><button ref={cancel} onClick={onCancel}>取消</button><button onClick={onConfirm}>确认批量删除</button></div>
  </dialog>
}
