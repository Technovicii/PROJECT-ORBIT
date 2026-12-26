import {memo,useLayoutEffect,useRef,useState,type PointerEvent as ReactPointerEvent} from 'react'
import {ChevronDown,ChevronUp,CornerUpLeft,Map as MapIcon,Search,X} from 'lucide-react'
import {minimapPoint,minimapViewport,miniSize,type MinimapModel} from './canvasNavigation'
import type {CanvasNavigationController} from './useCanvasNavigation'
import type {CanvasView} from './model'
import type {Point,Size} from './viewport'
import {worldToScreen} from './viewport'
import './canvasNavigation.css'

export function NavigationButtons({nav,disabled}:{nav:CanvasNavigationController;disabled:boolean}){
  return <><button type="button" aria-label="小地图" title="小地图" aria-expanded={nav.miniOpen} disabled={disabled&&!nav.miniOpen} onClick={nav.toggleMini}><MapIcon/></button>
    <button type="button" aria-label="板内搜索" title="板内搜索 (Ctrl/⌘+F)" aria-expanded={nav.searchOpen} disabled={disabled&&!nav.searchOpen} onClick={nav.toggleSearch}><Search/></button></>
}
const MiniWorld=memo(function MiniWorld({model}:{model:MinimapModel}){
  return <g data-minimap-world="" transform={model.worldMatrix} aria-hidden="true">
    {model.marks.map(m=><path key={m.key} d={m.d} transform={m.matrix} fill={m.fill??'none'} stroke={m.stroke} vectorEffect="non-scaling-stroke" strokeWidth={m.width??.8} opacity={m.opacity??1} strokeLinecap="round" strokeLinejoin="round"/>)}
  </g>
})
type Drag={id:number;start:Point;offset:Point;moving:boolean;last:Point}
function svgPoint(svg:SVGSVGElement,client:Point):Point{
  const m=svg.getScreenCTM()
  if(m){const p=new DOMPoint(client.x,client.y).matrixTransform(m.inverse());return {x:p.x,y:p.y}}
  const r=svg.getBoundingClientRect();return {x:(client.x-r.left)/Math.max(1,r.width)*miniSize.width,y:(client.y-r.top)/Math.max(1,r.height)*miniSize.height}
}
const clampPoint=(p:Point)=>({x:Math.min(miniSize.width,Math.max(0,p.x)),y:Math.min(miniSize.height,Math.max(0,p.y))})
export function CanvasMinimap({nav,view,size,disabled}:{nav:CanvasNavigationController;view:CanvasView;size:Size;disabled:boolean}){
  const drag=useRef<Drag|null>(null),raf=useRef(0),latest=useRef(nav),[dragging,setDragging]=useState(false)
  useLayoutEffect(()=>{latest.current=nav})
  useLayoutEffect(()=>()=>{cancelAnimationFrame(raf.current);if(drag.current)latest.current.finish()},[])
  const model=nav.model
  if(!model)return null
  const area=minimapViewport(model,view,size)
  const move=(point:Point)=>latest.current.move(minimapPoint(model,clampPoint(point)))
  function schedule(point:Point){
    if(raf.current)cancelAnimationFrame(raf.current)
    raf.current=requestAnimationFrame(()=>{raf.current=0;move(point)})
  }
  function down(e:ReactPointerEvent<SVGSVGElement>){
    if(disabled||e.button!==0||drag.current||!nav.remember())return
    const p=clampPoint(svgPoint(e.currentTarget,{x:e.clientX,y:e.clientY}))
    const inside=area&&p.x>=area.x&&p.x<=area.x+area.width&&p.y>=area.y&&p.y<=area.y+area.height
    const center=area?{x:area.x+area.width/2,y:area.y+area.height/2}:p
    drag.current={id:e.pointerId,start:p,offset:inside?{x:p.x-center.x,y:p.y-center.y}:{x:0,y:0},moving:false,last:p}
    e.currentTarget.setPointerCapture(e.pointerId);e.preventDefault();setDragging(true)
  }
  function moving(e:ReactPointerEvent<SVGSVGElement>){
    const d=drag.current;if(!d||d.id!==e.pointerId)return
    const p=clampPoint(svgPoint(e.currentTarget,{x:e.clientX,y:e.clientY}))
    if(!d.moving&&Math.hypot(p.x-d.start.x,p.y-d.start.y)<3)return
    d.moving=true;d.last={x:p.x-d.offset.x,y:p.y-d.offset.y};schedule(d.last)
  }
  function release(e:ReactPointerEvent<SVGSVGElement>,cancel=false){
    const d=drag.current;if(!d||d.id!==e.pointerId)return
    cancelAnimationFrame(raf.current);raf.current=0;drag.current=null;setDragging(false)
    if(!cancel){const p=clampPoint(svgPoint(e.currentTarget,{x:e.clientX,y:e.clientY}));move(d.moving?{x:p.x-d.offset.x,y:p.y-d.offset.y}:p)}
    else if(d.moving)move(d.last)
    latest.current.finish()
    if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId)
  }
  const offscreen=area&&(area.x+area.width<0||area.y+area.height<0||area.x>miniSize.width||area.y>miniSize.height)
  return <section className="cn-minimap canvas-float" role="group" aria-label="画布小地图" data-canvas-interactive="">
    <header><strong><MapIcon size={14}/>小地图</strong><button type="button" aria-label="收起小地图" onClick={()=>nav.closeMini()}><X size={16}/></button></header>
    <svg className="cn-map" role="img" aria-label="画布缩略导航，点击跳转或拖动视框" tabIndex={disabled?-1:0} data-dragging={dragging||undefined} viewBox={'0 0 '+miniSize.width+' '+miniSize.height}
      onPointerDown={down} onPointerMove={moving} onPointerUp={e=>release(e)} onPointerCancel={e=>release(e,true)} onLostPointerCapture={e=>release(e,true)}
      onKeyDown={e=>{
        if(e.key==='Escape'){e.preventDefault();nav.closeMini();return}
        if(disabled)return
        const shifts:Record<string,Point>={ArrowLeft:{x:-10,y:0},ArrowRight:{x:10,y:0},ArrowUp:{x:0,y:-10},ArrowDown:{x:0,y:10}}
        const d=shifts[e.key];if(d&&area&&nav.remember()){e.preventDefault();move({x:area.x+area.width/2+d.x,y:area.y+area.height/2+d.y});nav.finish()}
      }}>
      <MiniWorld model={model}/>
      {area&&<rect data-minimap-viewport="" x={area.x} y={area.y} width={area.width} height={area.height} className="cn-view-rect" vectorEffect="non-scaling-stroke"/>}
      {offscreen&&<circle cx={Math.max(5,Math.min(miniSize.width-5,area!.x+area!.width/2))} cy={Math.max(5,Math.min(miniSize.height-5,area!.y+area!.height/2))} r={4} className="cn-offscreen"/>}
    </svg>
    <footer><small>{model.empty?'空画布 · 原点参考':offscreen?'当前视区在地图范围外':'点击跳转 · 拖动视框'}</small><button type="button" disabled={!nav.previous||disabled} onClick={nav.back} aria-label="返回上次视角" title="返回上次视角"><CornerUpLeft size={15}/><span>返回</span></button></footer>
  </section>
}
export function CanvasSearchPanel({nav,disabled}:{nav:CanvasNavigationController;disabled:boolean}){
  const input=useRef<HTMLInputElement>(null),activeRow=useRef<HTMLButtonElement>(null),composition=useRef(false),scrollRequested=useRef(false),collapseTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined),[limit,setLimit]=useState(80),[expanded,setExpanded]=useState(false)
  useLayoutEffect(()=>{input.current?.focus({preventScroll:true})},[])
  useLayoutEffect(()=>{
    if(scrollRequested.current){activeRow.current?.scrollIntoView({block:'nearest',inline:'nearest'});scrollRequested.current=false}
  },[nav.active?.key])
  useLayoutEffect(()=>()=>clearTimeout(collapseTimer.current),[])
  function collapse(){clearTimeout(collapseTimer.current);setExpanded(false)}
  function step(delta:number){collapse();scrollRequested.current=true;nav.step(delta)}
  function pointerLocate(hit:Parameters<typeof nav.locate>[0],detail:number){
    scrollRequested.current=false;clearTimeout(collapseTimer.current)
    // Keep the physical result stationary between the two clicks. On narrow
    // displays a single locate collapses the list after the click-pair window.
    if(detail===1){setExpanded(true);collapseTimer.current=setTimeout(()=>setExpanded(false),340)}
    else if(detail>1)setExpanded(true)
    nav.locate(hit)
  }
  const end=Math.min(nav.results.length,Math.max(limit,nav.position+20))
  return <section className="cn-search canvas-float" data-results-collapsed={!!nav.located&&!expanded||undefined} role="search" aria-label="板内搜索面板" data-canvas-interactive="" onKeyDown={e=>{
    if(composition.current||e.nativeEvent.isComposing||e.nativeEvent.keyCode===229)return
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();nav.closeSearch()}
  }}>
    <header><strong><Search size={16}/>板内搜索</strong><button type="button" aria-label="关闭板内搜索" onClick={()=>nav.closeSearch()}><X size={17}/></button></header>
    <div className="cn-query"><input type="search" ref={input} value={nav.query} aria-label="搜索当前画布" placeholder="搜索文字、便签、导图、连线…" onCompositionStart={()=>composition.current=true} onCompositionEnd={()=>composition.current=false}
      onChange={e=>{nav.changeQuery(e.target.value);setLimit(80);collapse()}} onKeyDown={e=>{
        if(composition.current||e.nativeEvent.isComposing||e.nativeEvent.keyCode===229)return
        if(e.key==='Enter'&&nav.active&&!disabled){e.preventDefault();e.stopPropagation();collapse();if(e.shiftKey)step(-1);else nav.locate(nav.active)}
        if((e.key==='ArrowDown'||e.key==='ArrowUp')&&nav.active&&!disabled){e.preventDefault();e.stopPropagation();step(e.key==='ArrowDown'?1:-1)}
      }}/></div>
    <div className="cn-search-nav"><span aria-live="polite">{nav.results.length?nav.position+' / '+nav.results.length:'0 / 0'}</span>
      {nav.located&&<button type="button" className="cn-reopen-results" aria-expanded={expanded} onClick={()=>{clearTimeout(collapseTimer.current);setExpanded(!expanded)}}>{expanded?'收起结果':'展开结果'}</button>}
      <button type="button" aria-label="上一条" disabled={disabled||!nav.results.length} onClick={()=>step(-1)}><ChevronUp size={18}/></button>
      <button type="button" aria-label="下一条" disabled={disabled||!nav.results.length} onClick={()=>step(1)}><ChevronDown size={18}/></button>
    </div>
    <div className="cn-results" role="list" aria-label="搜索结果">
      {!nav.results.length&&<p>{nav.query.trim()?'没有匹配结果':'输入关键字检索当前画布。'}</p>}
      {nav.results.slice(0,end).map(hit=><div role="listitem" key={hit.key}><button type="button" ref={hit.key===nav.active?.key?activeRow:undefined} aria-current={hit.key===nav.active?.key?'true':undefined} disabled={disabled} data-search-result={hit.key}
        onClick={e=>pointerLocate(hit,e.detail)} onDoubleClick={()=>{collapse();nav.locate(hit,true)}}><span><b>{hit.type}</b>{hit.hidden?<small>隐藏图层</small>:hit.folded?<small>折叠分支</small>:null}</span><span>{hit.summary}</span></button></div>)}
      {end<nav.results.length&&<button type="button" onClick={()=>setLimit(end+80)}>显示更多结果</button>}
    </div>
    {nav.located&&<small className="cn-current-result" title={nav.located.summary}>{nav.located.type} · {nav.located.summary}</small>}
    <div className="cn-status-slot" aria-live="polite">
      {nav.located?.hidden?<div className="cn-reveal-status" role="status">隐藏图层 · 仅定位，不自动显示。</div>:nav.temporary?<div className="cn-reveal-status" role="status">临时展开导图 · 仅浏览，关闭搜索恢复折叠。</div>:null}
    </div>
    <small className="cn-search-help">Enter 定位 · ↑↓ 切换 · 双击居中</small>
  </section>
}
export function SearchHighlight({nav,view,size}:{nav:CanvasNavigationController;view:CanvasView;size:Size}){
  const b=nav.highlight
  if(!b)return null
  const a=worldToScreen({x:b.left,y:b.top},view,size),c=worldToScreen({x:b.right,y:b.bottom},view,size)
  if(!a||!c||c.x<0||c.y<0||a.x>size.width||a.y>size.height)return null
  const left=Math.max(-8,a.x-5),top=Math.max(-8,a.y-5),right=Math.min(size.width+8,c.x+5),bottom=Math.min(size.height+8,c.y+5)
  return <div className="cn-highlight" data-canvas-search-highlight={nav.located?.key} style={{left,top,width:Math.max(10,right-left),height:Math.max(10,bottom-top)}} aria-hidden="true"/>
}
