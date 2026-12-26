import { CanvasPalette } from './CanvasPalette'
import { useContext, useLayoutEffect, useRef, useState } from 'react'
import { PaletteContext } from './paletteContext'
import { Settings2, ArrowDown, ArrowUp, ChevronDown, ChevronRight, Edit3, Ellipsis, GitBranch, GitFork, LocateFixed, Plus, Target, Trash2, X } from 'lucide-react'
import type { CanvasEdge } from './edges'
import type { CanvasNode, MindNode } from './nodes'
import type { Point, Size } from './viewport'
import { positionEdgeBar } from './edgeBarPosition'

export type MindAction='child'|'sibling'|'up'|'down'|'fold'|'move'|'delete'|'organize'|'focus'|'edit'|'connect'
const menuActions:{action:MindAction;label:string;icon:React.ReactNode}[]=[
  {action:'sibling',label:'新增同级节点',icon:<GitFork/>},
  {action:'up',label:'上移同级',icon:<ArrowUp/>},
  {action:'down',label:'下移同级',icon:<ArrowDown/>},
  {action:'move',label:'移动到…',icon:<GitBranch/>},
  {action:'organize',label:'整理此导图',icon:<GitFork/>},
  {action:'focus',label:'聚焦此分支',icon:<LocateFixed/>},
  {action:'connect',label:'从当前项连接',icon:<Target/>},
  {action:'delete',label:'删除节点',icon:<Trash2/>}
]
export function MindControls({node,anchor,bottom,size,menu,onMenu,hiddenCount,hasChildren,enabled,action,properties,onProperties,brush}:{
  properties:boolean;onProperties:()=>void;brush?:React.ReactNode;node:MindNode;anchor:Point;bottom?:Point;size:Size;menu:boolean;onMenu:(open:boolean)=>void;hiddenCount:number;hasChildren:boolean;enabled:boolean;action:(a:MindAction)=>void
}) {
  const left=Math.max(8,Math.min(size.width-(hasChildren?277:235),anchor.x-56)),top=anchor.y>=146?Math.min(size.height-96,anchor.y-76):Math.max(70,Math.min(size.height-96,(bottom?.y??anchor.y)+28))
  return <div data-canvas-interactive className="canvas-selection-bar canvas-mind-bar canvas-float" style={{left,top}}>
    <button aria-label="新增子节点" title="新增子节点 (Tab)" disabled={!enabled} onClick={()=>action('child')}><Plus/><span>子节点</span></button>
    <button aria-label="编辑正文" title="编辑正文 (F2)" disabled={!enabled} onClick={()=>action('edit')}><Edit3/></button>
    {hasChildren&&<button disabled={!enabled} aria-label={node.collapsed?'展开分支':'折叠分支'} title={node.collapsed?'展开分支':'折叠分支'} onClick={()=>action('fold')}>
      {node.collapsed?<ChevronRight/>:<ChevronDown/>}{node.collapsed&&<span>{hiddenCount}</span>}</button>}
    <button aria-label="导图节点属性" title="导图节点属性" aria-expanded={properties} onClick={onProperties}><Settings2/></button>{brush}<button aria-label="更多操作" title="更多操作" aria-expanded={menu} onClick={()=>onMenu(!menu)}><Ellipsis/></button>
    {menu&&<div className="canvas-node-menu canvas-float" data-open-up={size.height-top<270} role="group" aria-label="导图节点操作">
      <small className="cp-mind-lock">导图采用自动布局，不支持旋转与翻转。</small>
      {menuActions.filter(a=>node.parentId!==null||!['sibling','up','down','move'].includes(a.action)).map(a=><button key={a.action} disabled={!enabled} onClick={()=>{onMenu(false);action(a.action)}}>{a.icon}{a.label}</button>)}
    </div>}
  </div>
}
export function CanvasTargetPanel({kind,targets,onClose,onConfirm,enabled}:{kind:'move'|'connect';targets:CanvasNode[];onClose:()=>void;onConfirm:(id:string,placement:'child'|'before'|'after')=>void;enabled:boolean}) {
  const [target,setTarget]=useState('')
  const [place,setPlace]=useState<'child'|'before'|'after'>('child')
  const selected=targets.find(n=>n.id===target)
  return <section className="canvas-property-panel canvas-target-panel canvas-float" data-canvas-interactive aria-label={kind==='move'?'移动导图节点':'从当前项连接'}>
    <header><span>{kind==='move'?'移动到…':'从当前项连接'}</span><button aria-label="取消目标选择" onClick={onClose}><X/></button></header>
    <label className="canvas-property-field"><span>{kind==='move'?'移动目标':'连接目标'}</span><select autoFocus aria-label={kind==='move'?'移动目标':'连接目标'} value={target} onChange={e=>{setTarget(e.target.value);setPlace('child')}}>
      <option value="">请选择</option>{targets.map(n=><option key={n.id} value={n.id}>{n.kind==='image'?n.alt||'图片':n.kind==='stroke'?'笔迹':n.kind==='geometry'?'几何图元':n.text||n.kind} · {n.id.slice(-6)}</option>)}
    </select></label>
    {kind==='move'&&selected&&<label className="canvas-property-field"><span>放置方式</span><select aria-label="放置方式" value={place} onChange={e=>setPlace(e.target.value as typeof place)}>
      <option value="child">成为子节点</option>{selected.kind==='mind'&&selected.parentId!==null&&<><option value="before">排在此节点前</option><option value="after">排在此节点后</option></>}
    </select></label>}
    <button disabled={!enabled||!selected} onClick={()=>onConfirm(target,place)}>{kind==='move'?'确认移动':'完成连接'}</button>
  </section>
}
export type DeletePrompt={node:MindNode;descendants:number;branchEdges:number;promoteEdges:number;boardRevision:string}
export function MindDeleteDialog({prompt,onClose,onConfirm,busy}:{prompt:DeletePrompt;onClose:()=>void;onConfirm:(strategy:'promote'|'branch')=>void;busy:boolean}) {
  const ref=useRef<HTMLDialogElement>(null)
  useLayoutEffect(()=>{const el=ref.current;if(el&&!el.open)el.showModal()},[])
  return <dialog ref={ref} className="canvas-delete-dialog canvas-float" aria-label="确认删除导图节点" onCancel={e=>{e.preventDefault();if(!busy)onClose()}}>
    <h3>{prompt.node.parentId===null?'删除整棵导图？':'删除导图节点？'}</h3>
    <p>「{prompt.node.text}」含 {prompt.descendants} 个后代。此操作可以撤销。</p>
    <div className="canvas-delete-options">
      {prompt.node.parentId!==null&&<button aria-label="仅删除此节点，子节点上移" disabled={busy} onClick={()=>onConfirm('promote')}>仅删除此节点，子节点上移<span>移除 {prompt.promoteEdges} 条普通连线</span></button>}
      <button aria-label={prompt.node.parentId===null?'删除整棵树':'删除整个分支'} disabled={busy} onClick={()=>onConfirm('branch')}>{prompt.node.parentId===null?'删除整棵树':'删除整个分支'}<span>删除 {prompt.descendants+1} 个节点、{prompt.branchEdges} 条普通连线</span></button>
      <button disabled={busy} onClick={onClose}>取消</button>
    </div>
  </dialog>
}
const lineColors=[['青灰','#536e83'],['蓝色','#487fda'],['绿色','#168f88'],['红色','#ad4d53'],['紫色','#8360be'],['深色','#263445'],['白色','#ffffff']]
function EdgeOption({label,value,options,onChange}:{label:string;value:string;options:string[][];onChange:(v:string)=>void}) {
  return <label className="canvas-property-field"><span>{label}</span><select aria-label={label} value={value} onChange={e=>onChange(e.target.value)}>{(options.some(x=>x[1]===value)?options:[['当前',value],...options]).map(([name,val])=><option key={val} value={val}>{name}</option>)}</select></label>
}
export function EdgeControls({edge,anchor,endpoints,size,enabled,onStyle,onEdit,onDelete,editing,onLabel,onSubmit,onCancel,editingBusy,editingReadOnly,brush}:{
  brush?:React.ReactNode;
  edge:CanvasEdge;anchor:Point;endpoints:readonly Point[];size:Size;enabled:boolean;onStyle:(edge:CanvasEdge)=>void;onEdit:()=>void;onDelete:()=>void;
  editing:string|null;onLabel:(text:string)=>void;onSubmit:()=>void;onCancel:()=>void;editingBusy:boolean;editingReadOnly:boolean
}) {
  const palette=useContext(PaletteContext)
  const [more,setMore]=useState(false)
  const composing=useRef(false),labelBox=useRef<HTMLDivElement>(null)
  const editingOpen=editing!==null
  const actionBar=useRef<HTMLDivElement>(null),[barSize,setBarSize]=useState<Size>({width:245,height:44})
  useLayoutEffect(()=>{
    const el=actionBar.current;if(!el)return
    const measure=()=>{const width=el.offsetWidth,height=el.offsetHeight;setBarSize(old=>old.width===width&&old.height===height?old:{width,height})}
    measure();const ro=new ResizeObserver(measure);ro.observe(el);return ()=>ro.disconnect()
  },[])
  useLayoutEffect(()=>{
    if(!editingOpen)return
    const el=labelBox.current,root=el?.closest<HTMLElement>('.canvas-editor')
    if(!el||!root)return
    const inset=()=>{const v=window.visualViewport;el.style.setProperty('--edge-keyboard-inset',Math.max(0,root.getBoundingClientRect().bottom-((v?.offsetTop??0)+(v?.height??innerHeight)))+'px')}
    inset();window.visualViewport?.addEventListener('resize',inset);window.visualViewport?.addEventListener('scroll',inset)
    return()=>{window.visualViewport?.removeEventListener('resize',inset);window.visualViewport?.removeEventListener('scroll',inset)}
  },[editingOpen])
  const {left,top}=positionEdgeBar(anchor,endpoints,size,barSize)
  const patch=(p:Partial<CanvasEdge>)=>onStyle({...edge,...p})
  return <>
    <div ref={actionBar} className="canvas-selection-bar canvas-edge-bar canvas-float" data-canvas-interactive style={{left,top}}>{brush}
      <button aria-label="编辑连线标签" title="编辑连线标签" disabled={!enabled} onClick={onEdit}><Edit3/></button>
      <label><span className="canvas-visually-hidden">线型</span><select aria-label="线型" disabled={!enabled} value={edge.path} onChange={e=>patch({path:e.target.value as CanvasEdge['path']})}><option value="straight">直线</option><option value="elbow">折线</option><option value="curve">曲线</option></select></label>
      <button aria-label="更多连线样式" aria-expanded={more} title="更多连线样式" onClick={()=>setMore(!more)}><Ellipsis/></button>
      <button aria-label="删除连线" title="删除连线" disabled={!enabled} onClick={onDelete}><Trash2/></button>
    </div>
    {more&&<section className="canvas-property-panel canvas-float" aria-label="连线样式" data-canvas-interactive>
      <header><span>连线样式</span><button aria-label="关闭连线样式" onClick={()=>setMore(false)}><X/></button></header>
      <fieldset disabled={!enabled}>
        <EdgeOption label="箭头方向" options={ [['无箭头','none'],['起点','start'],['终点','end'],['双向','both']] } value={edge.arrow} onChange={arrow=>patch({arrow:arrow as CanvasEdge['arrow']})}/>
        <label className="canvas-property-field"><span>虚线</span><input type="checkbox" aria-label="虚线" checked={edge.dash} onChange={e=>patch({dash:e.target.checked})}/></label>
        <EdgeOption label="线条颜色" options={lineColors} value={edge.stroke} onChange={stroke=>{palette?.remember(stroke);patch({stroke})}}/>
        <CanvasPalette label="线条颜色" color={edge.stroke} opacity={edge.opacity??1} onChange={(stroke,opacity)=>patch({stroke,opacity})}/>
        <label className="canvas-property-field"><span>线条粗细</span><input key={edge.strokeWidth} type="number" min="1" max="16" aria-label="线条粗细" defaultValue={edge.strokeWidth} onBlur={e=>{const n=Number(e.target.value);if(e.target.validity.valid&&n!==edge.strokeWidth)patch({strokeWidth:n})}} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur()}}/></label>
      </fieldset>
    </section>}
    {editing!==null&&<div ref={labelBox} className="canvas-edge-label-edit canvas-float" data-canvas-interactive>
      <textarea autoFocus aria-label="连线标签" value={editing} readOnly={editingReadOnly} onChange={e=>onLabel(e.target.value)}
        onCompositionStart={()=>{composing.current=true}} onCompositionEnd={()=>{composing.current=false}}
        onKeyDown={e=>{if(composing.current||e.nativeEvent.isComposing||e.nativeEvent.keyCode===229)return
          if(e.key==='Escape'){e.preventDefault();onCancel()}
          if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();onSubmit()}
        }}/>
      <button disabled={editingReadOnly} onClick={onSubmit}>提交标签</button><button disabled={editingBusy} onClick={onCancel}>取消标签</button>
    </div>}
  </>
}
