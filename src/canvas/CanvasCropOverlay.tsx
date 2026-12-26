import { useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { screenToWorld, worldToScreen, type Point } from './viewport'
import type { CanvasView } from './model'
import type { WorldBounds } from './nodeGeometry'

type Corner='tl'|'tr'|'bl'|'br'
const corners:Corner[]=['tl','tr','bl','br']
const rect=(a:Point,b:Point):WorldBounds=>({left:Math.min(a.x,b.x),top:Math.min(a.y,b.y),right:Math.max(a.x,b.x),bottom:Math.max(a.y,b.y)})
export function CanvasCropOverlay({surface,view,initial,confirm,cancel}:{
  surface:HTMLElement;view:CanvasView;initial:WorldBounds|null;confirm(b:WorldBounds):void;cancel():void
}){
  const dialog=useRef<HTMLDialogElement>(null), area=useRef<HTMLDivElement>(null)
  const drag=useRef<{id:number;fixed:Point}|null>(null)
  const [frame,setFrame]=useState(()=>surface.getBoundingClientRect()),[box,setBox]=useState(initial)
  useLayoutEffect(()=>{
    const d=dialog.current;d?.showModal()
    const refresh=()=>setFrame(surface.getBoundingClientRect())
    const obs=new ResizeObserver(refresh);obs.observe(surface)
    window.addEventListener('resize',refresh);window.addEventListener('scroll',refresh,true)
    area.current?.focus()
    return()=>{d?.close();obs.disconnect();window.removeEventListener('resize',refresh);window.removeEventListener('scroll',refresh,true)}
  },[surface])
  const size={width:frame.width,height:frame.height}
  function pos(e:ReactPointerEvent){return screenToWorld({x:Math.max(0,Math.min(frame.width,e.clientX-frame.left)),y:Math.max(0,Math.min(frame.height,e.clientY-frame.top))},view,size)}
  const tl=box&&worldToScreen({x:box.left,y:box.top},view,size),br=box&&worldToScreen({x:box.right,y:box.bottom},view,size)
  const ok=!!tl&&!!br&&br.x-tl.x>=2&&br.y-tl.y>=2
  return <dialog ref={dialog} className="cx-crop-dialog" aria-label="框选导出区域" style={{left:frame.left,top:frame.top,width:frame.width,height:frame.height}}
    onCancel={e=>{e.preventDefault();cancel()}} onKeyDown={e=>{
      if(e.target===area.current&&['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)){
        e.preventDefault()
        const a=screenToWorld({x:size.width*.25,y:size.height*.25},view,size),b=screenToWorld({x:size.width*.75,y:size.height*.75},view,size)
        if(a&&b){const r=box??rect(a,b),d=(e.altKey?1:10)/view.scale
          const x=e.key==='ArrowLeft'?-d:e.key==='ArrowRight'?d:0,y=e.key==='ArrowUp'?-d:e.key==='ArrowDown'?d:0
          const next=e.shiftKey?{...r,right:Math.max(r.left+2/view.scale,r.right+x),bottom:Math.max(r.top+2/view.scale,r.bottom+y)}:
            {left:r.left+x,right:r.right+x,top:r.top+y,bottom:r.bottom+y}
          setBox(next)
        }
      }
      if(e.key==='Enter'&&!(e.target instanceof HTMLButtonElement)){e.preventDefault();if(box&&ok)confirm(box)}
    }}>
    <div ref={area} tabIndex={0} role="group" aria-label="拖动框选，可调整四角；方向键移动，Shift 加方向键调整边界" className="cx-crop-area"
      onPointerDown={e=>{
        if(drag.current||e.button!==0)return
        const p=pos(e);if(!p)return
        const corner=e.target instanceof Element?e.target.closest('[data-corner]')?.getAttribute('data-corner'):null
        const fixed=corner&&box?{x:corner.endsWith('l')?box.right:box.left,y:corner.startsWith('t')?box.bottom:box.top}:p
        drag.current={id:e.pointerId,fixed};e.currentTarget.setPointerCapture(e.pointerId);setBox(rect(fixed,p));e.preventDefault()
      }}
      onPointerMove={e=>{if(drag.current?.id===e.pointerId){const p=pos(e);if(p)setBox(rect(drag.current.fixed,p))}}}
      onPointerUp={e=>{if(drag.current?.id===e.pointerId){const p=pos(e);if(p)setBox(rect(drag.current.fixed,p));drag.current=null}}}
      onLostPointerCapture={()=>{drag.current=null}}>
      {tl&&br&&<div className="cx-crop-box" style={{left:tl.x,top:tl.y,width:br.x-tl.x,height:br.y-tl.y}}>
        {corners.map(c=><i key={c} data-corner={c}/>)}<span>{Math.round(box!.right-box!.left)} × {Math.round(box!.bottom-box!.top)}</span></div>}
    </div>
    <div className="cx-crop-tools"><strong>框选导出区域</strong><span>拖动四角微调；方向键移动，Shift + 方向键调整边界</span>
      <button onClick={cancel}>取消框选</button><button className="cx-primary" disabled={!ok} onClick={()=>box&&confirm(box)}>确认区域</button></div>
  </dialog>
}
