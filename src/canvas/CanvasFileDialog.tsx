import { useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'
import './canvasExport.css'

/** Native modal keeps the editor and shell shortcuts out of the tab order. */
export function CanvasFileDialog({title,eyebrow,close,children,wide=false,step=0}:{
  title:string;eyebrow:string;close():void;children:ReactNode;wide?:boolean;step?:number
}){
  const ref=useRef<HTMLDialogElement>(null), id=useId()
  useLayoutEffect(()=>{const d=ref.current;d?.showModal();return()=>d?.close()},[])
  return <dialog className={'cx-dialog'+(wide?' cx-wide':'')} data-step={step} ref={ref} aria-labelledby={id}
    onCancel={e=>{e.preventDefault();close()}}>
    <header className="cx-heading"><div><small>{eyebrow}</small><h2 id={id}>{title}</h2></div>
      <button type="button" className="cx-close" aria-label="关闭面板" onClick={close}><X aria-hidden="true"/></button></header>
    {children}
  </dialog>
}
