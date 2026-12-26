import { useCallback,useLayoutEffect,useRef,useState,type KeyboardEvent,type PointerEvent,type RefObject } from 'react'
import type { Point } from './viewport'
import { clampFloat } from './focusGeometry'
type Drag={id:number;point:Point;start:Point}
export function useCanvasFocus({rootRef,toolbarRef,surfaceRef,enter,leave}:{
  rootRef:RefObject<HTMLElement|null>;toolbarRef:RefObject<HTMLDivElement|null>;surfaceRef:RefObject<HTMLDivElement|null>;
  enter:()=>boolean;leave:()=>void
}){
  const [focused,setFocused]=useState(false),[native,setNative]=useState(false),[position,setPosition]=useState<Point|null>(null)
  const active=useRef(false),enteredNative=useRef(false),generation=useRef(0),drag=useRef<Drag|null>(null),previous=useRef<HTMLElement|null>(null)
  const callbacks=useRef({enter,leave})
  useLayoutEffect(()=>{callbacks.current={enter,leave}},[enter,leave])
  const exit=useCallback(()=>{
    if(!active.current)return
    active.current=false;enteredNative.current=false;generation.current++;drag.current=null;setFocused(false);setNative(false)
    const el=rootRef.current
    if(el&&document.fullscreenElement===el&&typeof document.exitFullscreen==='function')void document.exitFullscreen().catch(()=>{})
    callbacks.current.leave()
    requestAnimationFrame(()=>{const target=previous.current;previous.current=null
      if(target?.isConnected&&!target.closest('[inert]'))target.focus({preventScroll:true});else surfaceRef.current?.focus({preventScroll:true})})
  },[rootRef,surfaceRef])
  function start(){
    const el=rootRef.current
    if(!el||active.current||!callbacks.current.enter())return
    previous.current=document.activeElement instanceof HTMLElement?document.activeElement:null
    active.current=true;setFocused(true);setNative(false);enteredNative.current=false
    const token=++generation.current
    // Request from this exact trusted click. Never require fullscreen for
    // editing; unsupported/rejected requests simply keep page focus mode.
    if(typeof el.requestFullscreen==='function'){
      try{void el.requestFullscreen().then(()=>{
        if(generation.current!==token||!active.current){if(document.fullscreenElement===el)void document.exitFullscreen?.().catch(()=>{});return}
        if(document.fullscreenElement===el){enteredNative.current=true;setNative(true)}
      }).catch(()=>{/* page-only fallback */})}catch{/* page-only fallback */}
    }
    requestAnimationFrame(()=>surfaceRef.current?.focus({preventScroll:true}))
  }
  useLayoutEffect(()=>{
    const el=rootRef.current
    const changed=()=>{
      if(active.current&&el&&document.fullscreenElement===el){enteredNative.current=true;setNative(true)}
      else if(active.current&&enteredNative.current){exit()}
    }
    // The DOM element is fixed for this mounted editor; the controller's
    // flags are intentionally read at cleanup to invalidate pending requests.
    const release=()=>{if(active.current){active.current=false;generation.current++
      if(el&&document.fullscreenElement===el)void document.exitFullscreen?.().catch(()=>{})}}
    document.addEventListener('fullscreenchange',changed)
    return()=>{document.removeEventListener('fullscreenchange',changed);release()}
  },[rootRef,exit])
  const constrain=useCallback((p:Point)=>{
    const root=rootRef.current?.getBoundingClientRect(),bar=toolbarRef.current?.getBoundingClientRect()
    return root&&bar?clampFloat(p,root,bar):p
  },[rootRef,toolbarRef])
  useLayoutEffect(()=>{
    if(!focused)return
    const root=rootRef.current,bar=toolbarRef.current
    if(!root||!bar)return
    // A resize (e.g. mobile rotation or a newly opened shelf) must not
    // strand the handle offscreen. Avoid changing saved canvas world view.
    const sync=()=>setPosition(old=>{if(!old)return old;const p=constrain(old);return old.x===p.x&&old.y===p.y?old:p})
    const observer=new ResizeObserver(sync);observer.observe(root);observer.observe(bar);sync()
    window.visualViewport?.addEventListener('resize',sync)
    return()=>{observer.disconnect();window.visualViewport?.removeEventListener('resize',sync)}
  },[focused,rootRef,toolbarRef,constrain])
  function actual():Point{
    const root=rootRef.current?.getBoundingClientRect(),bar=toolbarRef.current?.getBoundingClientRect()
    return root&&bar?{x:bar.left-root.left,y:bar.top-root.top}:{x:8,y:8}
  }
  function down(e:PointerEvent<HTMLButtonElement>){
    if(!focused||e.button!==0||drag.current)return
    e.stopPropagation();e.preventDefault();e.currentTarget.focus({preventScroll:true})
    try{e.currentTarget.setPointerCapture(e.pointerId)}catch{return}
    drag.current={id:e.pointerId,start:actual(),point:{x:e.clientX,y:e.clientY}}
  }
  function move(e:PointerEvent<HTMLButtonElement>){
    const d=drag.current;if(!d||e.pointerId!==d.id)return
    e.stopPropagation();setPosition(constrain({x:d.start.x+e.clientX-d.point.x,y:d.start.y+e.clientY-d.point.y}))
  }
  function up(e:PointerEvent<HTMLButtonElement>){if(drag.current?.id!==e.pointerId)return;drag.current=null;e.stopPropagation()}
  function key(e:KeyboardEvent<HTMLButtonElement>){
    const direction:Record<string,Point>={ArrowLeft:{x:-1,y:0},ArrowRight:{x:1,y:0},ArrowUp:{x:0,y:-1},ArrowDown:{x:0,y:1}}
    const d=direction[e.key]
    if(e.key==='Escape'){e.stopPropagation();e.preventDefault();exit();return}
    if(!d&&e.key!=='Home')return
    e.preventDefault();e.stopPropagation()
    const p=actual(),step=e.shiftKey?32:12
    setPosition(constrain(d?{x:p.x+d.x*step,y:p.y+d.y*step}:{x:8,y:8}))
  }
  return {focused,native,position,start,exit,down,move,up,key}
}
