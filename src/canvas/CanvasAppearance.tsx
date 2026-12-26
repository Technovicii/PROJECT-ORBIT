import { formatFieldNames } from './formatLabels'
import type { RefObject } from 'react'
import { useState, useSyncExternalStore } from 'react'
import { Check, ChevronDown, Paintbrush, Settings2, X } from 'lucide-react'
import type { MindNode, TextNode } from './nodes'
import { outlineDetails, outlineNames, outlinePath, type MindShapeKind } from './outline'
import type { MindAppearancePatch } from './formatBrush'
import { CanvasPalette } from './CanvasPalette'
import { PreciseNumber } from './CanvasPrecisionTools'
import './canvasAppearance.css'

const theme = () => getComputedStyle(document.documentElement).getPropertyValue('--background').trim() || '#ffffff'
function themeChanges(fn:()=>void){const observer=new MutationObserver(fn);observer.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme','style']});return ()=>observer.disconnect()}
const rgb=(c:string)=>[1,3,5].map(i=>parseInt(c.slice(i,i+2),16)/255)
const blend=(a:number[],b:number[],opacity:number)=>a.map((x,i)=>x*opacity+b[i]*(1-opacity))
const light=(rgb:number[])=>rgb.reduce((v,c,i)=>v+[.2126,.7152,.0722][i]*(c<=.04045?c/12.92:((c+.055)/1.055)**2.4),0)
function Contrast({node}:{node:TextNode}){
  const paper=useSyncExternalStore(themeChanges,theme)
  const base=blend(rgb(node.backgroundColor??'#ffffff'),rgb(paper),node.showBackground?(node.backgroundOpacity??1):0)
  const a=light(blend(rgb(node.color),base,node.textOpacity??1)),b=light(base)
  return (Math.max(a,b)+.05)/(Math.min(a,b)+.05)<(node.fontSize>=24||node.bold&&node.fontSize>=19?3:4.5)?<small role="status" className="ca-warning">文字与当前底色对比偏低。可调整字色或背景，已保留你的颜色。</small>:null
}
export function TextAppearance({node,patch}:{node:TextNode;patch:(p:Partial<TextNode>)=>void}){
  return <><div className="ca-title">文本框外观</div><div className="ca-toggles">
    <label><input type="checkbox" checked={!!node.showBorder} onChange={e=>patch({showBorder:e.target.checked})}/>显示边框</label>
    <label><input type="checkbox" checked={!!node.showBackground} onChange={e=>patch({showBackground:e.target.checked})}/>显示背景</label>
    <button type="button" onClick={()=>patch({showBorder:false,showBackground:false})}>纯文字</button></div>
    {node.showBorder&&<><CanvasPalette label="文本边框颜色" color={node.borderColor??'#536e83'} opacity={node.borderOpacity??1} onChange={(borderColor,borderOpacity)=>patch({borderColor,borderOpacity})}/><PreciseNumber label="边框粗细" value={node.borderWidth??1} min={0} max={32} apply={borderWidth=>patch({borderWidth})}/></>}
    {node.showBackground&&<CanvasPalette label="文本背景颜色" color={node.backgroundColor??'#ffffff'} opacity={node.backgroundOpacity??1} onChange={(backgroundColor,backgroundOpacity)=>patch({backgroundColor,backgroundOpacity})}/>}
    <CanvasPalette label="文字颜色" color={node.color} opacity={node.textOpacity??1} onChange={(color,textOpacity)=>patch({color,textOpacity})}/><Contrast node={node}/></>
}
export function MindAppearance({node,others,enabled,apply,close}:{node:MindNode;others:MindNode[];enabled:boolean;apply:(ids:string[],patch:MindAppearancePatch,restore?:boolean)=>void;close:()=>void}){
  const [more,setMore]=useState(false),[extra,setExtra]=useState<string[]>([]),[filter,setFilter]=useState(''),[limit,setLimit]=useState(24)
  const ids=[node.id,...extra],current=node.mindShape??'rounded',matching=more?others.filter(n=>n.id!==node.id&&n.text.toLocaleLowerCase().includes(filter.toLocaleLowerCase())):[]
  const patch=(p:MindAppearancePatch)=>apply(ids,p)
  return <section className="canvas-property-panel canvas-float ca-mind" aria-label="导图外观设置" data-canvas-interactive>
    <header><span><Settings2/>导图节点属性</span><button aria-label="收起属性面板" onClick={close}><X/></button></header><fieldset disabled={!enabled}>
    <small>默认仅修改当前节点，父子关系保持不变。</small><button type="button" aria-expanded={more} onClick={()=>setMore(!more)}><ChevronDown size={14}/> 批量目标（{ids.length}）</button>
    {more&&<div className="ca-targets"><label><span>筛选节点</span><input type="search" value={filter} onChange={e=>{setFilter(e.target.value);setLimit(24)}}/></label>
      {matching.slice(0,limit).map(n=><label key={n.id}><input type="checkbox" checked={extra.includes(n.id)} onChange={e=>setExtra(e.target.checked?[...extra,n.id]:extra.filter(id=>id!==n.id))}/>{n.text.slice(0,32)||'无标题节点'} · {n.id.slice(-5)}</label>)}
      {matching.length>limit&&<button onClick={()=>setLimit(limit+24)}>显示更多目标</button>}</div>}
    <div className="ca-title">节点形状</div><div className="ca-shapes" role="group" aria-label="导图节点形状">{(Object.keys(outlineNames) as MindShapeKind[]).map(kind=><button type="button" key={kind} title={outlineNames[kind]} aria-label={outlineNames[kind]} aria-pressed={current===kind} onClick={()=>patch({mindShape:kind})}>
      <svg aria-hidden="true" viewBox={kind==='circle'?'-2 -2 28 28':'-2 -2 36 28'}><path d={outlinePath(kind,kind==='circle'?24:32,24)} fill="none" stroke="currentColor" strokeWidth="1.4"/><path d={outlineDetails(kind,32,24)} fill="none" stroke="currentColor" strokeWidth="1.4"/></svg><span>{outlineNames[kind]}</span>{current===kind&&<Check size={10}/>}</button>)}</div>
    <div className="ca-toggles" role="group" aria-label="节点填充"><button aria-pressed={node.fillEnabled!==false} onClick={()=>patch({fillEnabled:true})}>填充</button><button aria-pressed={node.fillEnabled===false} onClick={()=>patch({fillEnabled:false})}>无填充</button></div>
    {node.fillEnabled!==false&&<CanvasPalette label="导图填充颜色" color={node.fill} opacity={node.fillOpacity??1} onChange={(fill,fillOpacity)=>patch({fill,fillOpacity})}/>}
    <CanvasPalette label="导图描边颜色" color={node.stroke??'#536e83'} opacity={node.strokeOpacity??1} onChange={(stroke,strokeOpacity)=>patch({stroke,strokeOpacity})}/>
    <PreciseNumber label="导图描边粗细" value={node.strokeWidth??1} min={0} max={32} apply={strokeWidth=>patch({strokeWidth})}/>
    <CanvasPalette label="导图文字颜色" color={node.color} opacity={node.textOpacity??1} onChange={(color,textOpacity)=>patch({color,textOpacity})}/>
    <button type="button" onClick={()=>apply(ids,{},true)}>恢复分支默认</button></fieldset></section>
}
export function BrushSwitch({onClick,continuous,active}:{onClick:(continuous:boolean)=>void;continuous:boolean;active:boolean}){
  return <button className="ca-brush-switch" aria-label="格式刷" title="格式刷 · 单击应用一次，双击连续刷" aria-pressed={active} data-continuous={continuous||undefined} onClick={e=>onClick(e.detail>=2)}><Paintbrush size={16}/></button>
}
export function BrushInfo({source,mode,continuous,batch,apply,clear,hoverLabel}:{hoverLabel:RefObject<HTMLSpanElement|null>;source:{label:string;attrs:object};mode:'once'|'continuous'|'batch';continuous:()=>void;batch:()=>void;apply:()=>void;clear:()=>void}){
  const fields=formatFieldNames(Object.keys(source.attrs))
  return <div className="ca-brush-info canvas-float" role="group" aria-label="格式刷状态" data-canvas-interactive><span><strong>{mode==='batch'?'批量目标':mode==='continuous'?'连续格式刷':'单次格式刷'} · {source.label}</strong><span title={fields} className="ca-brush-fields">{fields||'可兼容的外观属性'}</span><span ref={hoverLabel} className="ca-brush-hover"/></span>
    <button aria-label="连续应用" title="切换单次或连续应用" aria-pressed={mode==='continuous'} onClick={continuous}>连续</button>
    {mode==='batch'?<button onClick={apply}>应用到选区</button>:<button onClick={batch}>选择一批</button>}<button aria-label="退出格式刷" title="退出格式刷 (Esc)" onClick={clear}><X/></button></div>
}
