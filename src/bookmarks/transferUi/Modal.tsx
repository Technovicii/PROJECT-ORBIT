import {useEffect,useId,useRef,type ReactNode} from 'react'
import './transfer.css'

export function TransferModal({title,children,close}:{title:string;children:ReactNode;close:()=>void}) {
  const ref=useRef<HTMLDialogElement>(null),id=useId()
  useEffect(()=>{
    const dialog=ref.current,prior=document.activeElement
    dialog?.showModal()
    return ()=>{dialog?.close();if(prior instanceof HTMLElement&&prior.isConnected)prior.focus({preventScroll:true})}
  },[])
  return <dialog ref={ref} className="bm-transfer-modal" aria-labelledby={id} onCancel={e=>{e.preventDefault();close()}}>
    <div className="bm-transfer-head"><h2 id={id}>{title}</h2><button type="button" onClick={close} aria-label="关闭面板">关闭</button></div>
    {children}
  </dialog>
}
