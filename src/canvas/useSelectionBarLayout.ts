import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { Size } from './viewport'
import { positionSelectionBar, type OverlayRect } from './selectionBarPosition'

const bars='.canvas-selection-bar,.canvas-batch-bar'
const handles='.cp-knob,.canvas-handle,.canvas-edge-anchor,.canvas-edge-endpoint'
const floats='.canvas-float'
function rect(element:Element,origin:DOMRect):OverlayRect|null {
  const r=element.getBoundingClientRect()
  if(!r.width || !r.height || r.right<=origin.left || r.left>=origin.right ||
     r.bottom<=origin.top || r.top>=origin.bottom || element.closest('[inert],[hidden]'))return null
  const style=getComputedStyle(element)
  if(style.visibility!=='visible' || style.display==='none')return null
  return {left:r.left-origin.left,top:r.top-origin.top,right:r.right-origin.left,bottom:r.bottom-origin.top}
}

type Metrics={panels:OverlayRect[];handles:OverlayRect[];rotation?:OverlayRect;rotationObstacles:OverlayRect[]}
type Subscriber=(metrics:Metrics)=>void
type Monitor={subscribe:(fn:Subscriber)=>()=>void; refresh:()=>void}
const monitors=new WeakMap<Element,Monitor>()
function monitor(root:Element):Monitor {
  const existing=monitors.get(root)
  if(existing)return existing
  const subscribers=new Set<Subscriber>(),surface=root.querySelector('.canvas-surface')!
  let frame=0,observed=new Set<Element>()
  const refresh=()=>{if(!frame)frame=requestAnimationFrame(read)}
  const ro=new ResizeObserver(refresh)
  function read(){
    frame=0
    if(!root.isConnected)return
    const origin=surface.getBoundingClientRect()
    // Ignore the moving bar and its descendants when choosing a rotation
    // slot. The rotation grip never chases a bar that itself avoids the grip.
    const floatsHere=Array.from(root.querySelectorAll(floats))
    const panels=floatsHere.filter(el=>!el.closest(bars)).map(el=>rect(el,origin)).filter(r=>r!==null)
    const selected=surface.querySelector<HTMLElement>('.canvas-selection-outline')?.dataset.selectionId
    const controls=Array.from(surface.querySelectorAll<HTMLElement>(handles))
      .filter(el=>!el.matches('.canvas-edge-anchor')||el.dataset.canvasNodeId===selected)
    const targets=new Set<Element>([root,surface,...floatsHere,...controls])
    for(const el of targets)if(!observed.has(el))ro.observe(el)
    for(const el of observed)if(!targets.has(el))ro.unobserve(el)
    observed=targets
    const measured:Metrics={panels,handles:[],rotationObstacles:[...panels]}
    for(const el of controls){
      const hit=rect(el,origin)
      if(!hit)continue
      measured.handles.push(hit)
      if(el.matches('.cp-rotate'))measured.rotation=hit
      // Geometry coordinates already drive the grip's geometry-specific
      // control exclusions. Never feed thousands of duplicate knobs back
      // into its panel-edge candidate generator.
      else if(!el.matches('[data-geo-point]'))measured.rotationObstacles.push(hit)
    }
    for(const fn of subscribers)fn(measured)
  }
  const mo=new MutationObserver(changes=>{
    // Scene text and drawing mutations do not affect the screen-layer controls.
    if(changes.some(c=>c.target instanceof Element && !c.target.closest('.canvas-world')
      && (c.type==='childList' || !c.target.matches(bars))))refresh()
  })
  mo.observe(root,{subtree:true,childList:true,attributes:true,
    attributeFilter:['style','class','hidden','inert','open','data-focus-mode','data-navigation-preview','data-open-up']})
  window.addEventListener('resize',refresh)
  root.addEventListener('transitionend',refresh)
  const instance:Monitor={refresh,subscribe(fn){
    subscribers.add(fn);refresh()
    return ()=>{
      subscribers.delete(fn)
      if(subscribers.size)return
      cancelAnimationFrame(frame);frame=0;ro.disconnect();mo.disconnect()
      window.removeEventListener('resize',refresh);root.removeEventListener('transitionend',refresh);monitors.delete(root)
    }
  }}
  monitors.set(root,instance)
  return instance
}
const same=(a:OverlayRect[],b:OverlayRect[])=>a.length===b.length && a.every((r,i)=>
  r.left===b[i].left && r.top===b[i].top && r.right===b[i].right && r.bottom===b[i].bottom)
export function useRotationObstacles(ref:RefObject<Element|null>){
  const [panels,setPanels]=useState<OverlayRect[]>([])
  useLayoutEffect(()=>{
    let off:(()=>void)|undefined
    const attach=()=>{
      const root=ref.current?.closest('.canvas-editor')
      if(root)off=monitor(root).subscribe(m=>setPanels(old=>same(old,m.rotationObstacles)?old:m.rotationObstacles))
    }
    attach()
    // A child layout effect can precede attachment of the parent's surface ref.
    const frame=off?0:requestAnimationFrame(attach)
    return ()=>{cancelAnimationFrame(frame);off?.()}
  },[ref])
  return panels
}

type LayoutInput={bounds:OverlayRect;size:Size;menuOpen?:boolean}
export function useSelectionBarLayout({bounds,size,menuOpen=false}:LayoutInput){
  const barRef=useRef<HTMLDivElement>(null)
  const [layout,setLayout]=useState({left:8,top:8,placement:'dock',menuAbove:false,compact:size.width<=420})
  const args=useRef({bounds,size,menuOpen})
  const {left,top,right,bottom}=bounds,{width,height}=size
  // Update the input atomically before the next scheduled DOM read; no
  // listeners are reinstalled when the selection or viewport moves.
  useLayoutEffect(()=>{
    args.current={bounds:{left,top,right,bottom},size:{width,height},menuOpen}
    const root=barRef.current?.closest('.canvas-editor')
    if(root)monitors.get(root)?.refresh()
  },[left,top,right,bottom,width,height,menuOpen])
  useLayoutEffect(()=>{
    const el=barRef.current,root=el?.closest('.canvas-editor')
    if(!el||!root)return
    return monitor(root).subscribe(metrics=>{
      const {bounds,size,menuOpen}=args.current
      const bar=el.getBoundingClientRect()
      if(!bar.width||!bar.height)return
      const menu=menuOpen?el.querySelector('.canvas-node-menu,.canvas-batch-popover')?.getBoundingClientRect():undefined
      const next=positionSelectionBar({bounds,size,menu,bar,...metrics})
      setLayout(old=>old.left===next.left && old.top===next.top && old.placement===next.placement &&
        old.menuAbove===next.menuAbove && old.compact===next.compact?old:next)
    })
  },[])
  return {...layout,barRef}
}
