import {useLayoutEffect,useRef,useState} from 'react'
import {AlignEndVertical,AlignStartVertical,CheckCheck,Clipboard,Copy,Crop,Expand,Group,Image,Layers,Lock,Paintbrush,Scissors,StickyNote,Trash2,Type,Ungroup} from 'lucide-react'
import type {Point,Size} from './viewport'
import './canvasContextMenu.css'
const icons={'粘贴到此处':Clipboard,'新建文本':Type,'新建便签':StickyNote,'插入图片':Image,'全选':CheckCheck,'适应全部':Expand,'剪切':Scissors,'复制':Copy,'粘贴':Clipboard,'格式刷':Paintbrush,'应用已取样格式':Paintbrush,'锁定':Lock,'组合':Group,'解组':Ungroup,'置顶':AlignStartVertical,'置底':AlignEndVertical,'删除':Trash2}
export type MenuAction=keyof typeof icons
export interface MenuEntry{label:MenuAction;disabled?:boolean;hint?:string}
export function CanvasContextMenu({entries,point,size,caption,close,run,hasClip,reason}:{reason?:string;entries:MenuEntry[];point:Point;size:Size;caption:string;close:(focus?:boolean)=>void;run:(action:MenuAction)=>void;hasClip:boolean}){
 const box=useRef<HTMLDivElement>(null),[dimensions,setDimensions]=useState({width:193,height:390})
 const left=Math.max(5,Math.min(size.width-dimensions.width-5,point.x+2)),top=Math.max(5,Math.min(size.height-dimensions.height-5,point.y+2))
 useLayoutEffect(()=>{
   const el=box.current;if(!el)return
   const measure=()=>{const {width,height}=el.getBoundingClientRect();setDimensions(v=>v.width===width&&v.height===height?v:{width,height})};measure()
   const observer=new ResizeObserver(measure);observer.observe(el)
   el.querySelector<HTMLElement>('button:not(:disabled)')?.focus({preventScroll:true})
   return ()=>observer.disconnect()
 },[])
 return <><div className="cx-menu-dismiss" aria-hidden="true" data-canvas-interactive onPointerDown={e=>{e.preventDefault();close()}} onContextMenu={e=>{e.preventDefault();close()}}/>
 <div ref={box} role="menu" aria-label="画布快捷菜单" className="cx-context canvas-float" data-canvas-interactive style={{left,top}}
 onContextMenu={e=>e.preventDefault()} onKeyDown={e=>{
   if(e.key==='Escape'||e.key==='Tab'){e.preventDefault();e.stopPropagation();close();return}
   const list=Array.from(box.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')??[])
   const i=list.indexOf(document.activeElement as HTMLButtonElement)
   const k=e.key==='Home'?0:e.key==='End'?list.length-1:e.key==='ArrowDown'?(i+1)%list.length:e.key==='ArrowUp'?(i-1+list.length)%list.length:-1
   if(k>=0){e.preventDefault();list[k]?.focus()}
 }}>
 <small className="cx-context-kind"><Layers size={13}/>{caption}</small>
 {entries.map(({label,disabled,hint})=>{const Icon=icons[label]??Crop;return <button type="button" role="menuitem" key={label} disabled={disabled} className={label==='删除'?'cx-menu-danger':undefined} title={hint??label} onClick={()=>run(label)}><Icon/>{label}</button>})}
 <small className="cx-context-foot">{reason&&<span className="cx-context-reason">{reason}</span>}{hasClip?'已复制对象，可粘贴到当前画布。':'当前画布剪贴板为空，请先复制对象。'}无需系统剪贴板权限；系统图片可用 Ctrl/⌘+V 或「插入图片」。</small>
 </div></>
}
export function CutConfirm({treeCount,crossingCount,close,run}:{treeCount:number;crossingCount:number;close:()=>void;run:()=>void}){
 const d=useRef<HTMLDialogElement>(null),safe=useRef<HTMLButtonElement>(null)
 useLayoutEffect(()=>{const el=d.current;if(!el)return;el.showModal();safe.current?.focus();return()=>el.close()},[])
 return <dialog ref={d} aria-label="确认剪切选区" className="canvas-delete-dialog canvas-float" onCancel={e=>{e.preventDefault();close()}}>
 <h3>剪切选区？</h3><p>含 {treeCount} 个导图节点，另有 {crossingCount} 条跨选区连线将随原件移除，不会粘贴到副本。复制成功后才移除原件，可撤销。</p>
 <div className="canvas-delete-options"><button ref={safe} onClick={close}>取消剪切</button><button onClick={run}>确认剪切</button></div></dialog>
}
