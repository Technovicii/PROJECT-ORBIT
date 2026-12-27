import { useMemo, useRef, useState, type ReactNode } from 'react'
import { AlignEndHorizontal, AlignEndVertical, AlignCenterHorizontal, AlignCenterVertical, AlignStartHorizontal, AlignStartVertical, ArrowDown, ArrowUp, ChevronDown, ChevronRight, Copy, Crosshair, Ellipsis, Eye, EyeOff, Folder, Group, Image, Layers, Link2, LockKeyhole, Network, PanelRightClose, PenLine, Shapes, StickyNote, Trash2, Type, Ungroup, UnlockKeyhole, X } from 'lucide-react'
import type { CanvasNode } from './nodes'
import { orderNodes } from './nodes'
import type { CanvasEdge } from './edges'
import { orderEdges } from './edges'
import type { CanvasGroup } from './groups'
import { sceneVisibility, type SelectionKey } from './selectionGeometry'
import { useSelectionBarLayout } from './useSelectionBarLayout'
import type { WorldBounds } from './nodeGeometry'
import type { Size } from './viewport'
import { layerName, type LayerAction } from './layerMutation'
import './canvasLayers.css'

type Item=CanvasNode|CanvasEdge|CanvasGroup
type Row={key:SelectionKey;item:Item;children:Row[];partition:'nodes'|'edges';depth:number;segment?:string}
const groupKey=(id:string)=>('group:'+id) as SelectionKey
function rowIcon(item:Item):ReactNode{
  if('name' in item)return <Folder/>
  if('from' in item)return <Link2/>
  switch(item.kind){case 'stroke':return <PenLine/>;case 'image':return <Image/>;case 'text':return <Type/>;case 'note':return <StickyNote/>;case 'mind':return <Network/>;default:return <Shapes/>}
}
interface LayerProps{
 nodes:readonly CanvasNode[];edges:readonly CanvasEdge[];groups:readonly CanvasGroup[];selected:readonly SelectionKey[];locked:boolean;
 onClose:()=>void;onSelect:(key:SelectionKey,add:boolean)=>void;onAction:(key:SelectionKey,action:LayerAction,value?:string)=>void
}
function buildRows(nodes:readonly CanvasNode[],edges:readonly CanvasEdge[],groups:readonly CanvasGroup[],partition:'nodes'|'edges'):Row[]{
 const records=partition==='nodes'?[...nodes].sort(orderNodes).reverse():[...edges].sort(orderEdges).reverse()
 const gm=new Map(groups.map(g=>[g.id,g])), nm=new Map(nodes.map(n=>[n.id,n]))
 const result:Row[]=[]
 function groupFor(item:CanvasNode|CanvasEdge){
  if(item.groupId)return gm.get(item.groupId)
  if('from' in item)return undefined
  let n:CanvasNode|undefined=item;const seen=new Set<string>()
  while(n?.kind==='mind'&&n.parentId&&!seen.has(n.id)){seen.add(n.id);n=nm.get(n.parentId);if(n?.groupId)return gm.get(n.groupId)}
 }
 for(const item of records){
  const row:Row={key:((partition==='nodes'?'node:':'edge:')+item.id) as SelectionKey,item,children:[],partition,depth:0}
  const g=groupFor(item)
  if(!g){result.push(row);continue}
  let group=result.at(-1)
  if(!group||group.key!==groupKey(g.id)){group={key:groupKey(g.id),item:g,children:[],partition,depth:0,segment:item.id};result.push(group)}
  group.children.push({...row,depth:1})
 }
 return result
}
export function CanvasLayerPanel({nodes,edges,groups,selected,locked,onClose,onSelect,onAction}:LayerProps){
 const [folded,setFolded]=useState<Set<string>>(new Set())
 const [menu,setMenu]=useState<string|null>(null)
 const composing=useRef(false)
 const [rename,setRename]=useState<{token:string,value:string}|null>(null)
 const [drag,setDrag]=useState<{row:Row}|null>(null)
 const [over,setOver]=useState<string|null>(null)
 const rows=useMemo(()=>[buildRows(nodes,edges,groups,'nodes'),buildRows(nodes,edges,groups,'edges')],[nodes,edges,groups])
 const visibility=useMemo(()=>sceneVisibility(nodes,edges,groups),[nodes,edges,groups])
 const selectedSet=new Set(selected)
 const groupRunCounts=new Map<string,number>();for(const section of rows)for(const r of section)if(r.key.startsWith('group:')){const k=r.partition+':'+r.key;groupRunCounts.set(k,(groupRunCounts.get(k)??0)+1)}
 const toggle=(key:string)=>setFolded(old=>{const next=new Set(old);if(next.has(key))next.delete(key);else next.add(key);return next})
 function renderRow(row:Row,parent?:Row):ReactNode{
  const {item,key,partition}=row, name=layerName(item)+((groupRunCounts.get(partition+':'+key)??0)>1?'（分层）':''), token=partition+':'+key+(row.segment?':'+row.segment:''), effectiveLocked='name' in item?!!item.locked:'from' in item?visibility.lockedEdgeIds.has(item.id):visibility.lockedNodeIds.has(item.id), inherited=!!parent?.item.locked||effectiveLocked&&!item.locked, hidden='name' in item?!!item.hidden:'from' in item?!visibility.visibleEdgeIds.has(item.id):!visibility.visibleNodeIds.has(item.id), itemLocked=effectiveLocked||inherited
  const open=!folded.has(token), active=selectedSet.has(key)||(parent&&selectedSet.has(parent.key))
  const editable=!locked&&!itemLocked
  const dragAllowed=editable
  const canDrop=!!drag&&drag.row.key!==key&&drag.row.partition===partition&&drag.row.depth===row.depth&&!locked
  function action(a:LayerAction,value?:string){setMenu(null);onAction(key,a,value??(['up','down','front','back'].includes(a)?partition:undefined))}
  const submitRename=(value:string)=>{if(value.trim()){action('rename',value.trim());setRename(null)}}
  return <div key={token} className="canvas-layer-entry">
   <div className="canvas-layer-row" data-layer-id={item.id} data-layer-key={key} data-layer-partition={partition} data-layer-selected={!!active} data-layer-hidden={hidden} data-layer-locked={itemLocked} data-layer-drop={over===token}
       style={{paddingInlineStart:row.depth?17:3}} draggable={dragAllowed}
       onDragStart={e=>{if(!dragAllowed){e.preventDefault();return}setDrag({row});e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',key)}}
       onDragOver={e=>{if(canDrop){e.preventDefault();e.dataTransfer.dropEffect='move';setOver(token)}}}
       onDragLeave={()=>setOver(old=>old===token?null:old)}
       onDrop={e=>{if(canDrop&&drag){e.preventDefault();onAction(drag.row.key,'insert',partition+'|'+key)}setDrag(null);setOver(null)}} onDragEnd={()=>{setDrag(null);setOver(null)}}>
     {row.children.length>0?<button type="button" className="canvas-layer-fold" aria-label={open?'折叠组图层':'展开组图层'} aria-expanded={open} onClick={()=>toggle(token)}>{open?<ChevronDown/>:<ChevronRight/>}</button>:<span className="canvas-layer-fold-space"/>}
     {rename?.token===token ? <form className="canvas-layer-rename" onSubmit={e=>{e.preventDefault();if(!composing.current)submitRename(rename.value)}}><input autoFocus value={rename.value} maxLength={240} aria-label="图层名称" onCompositionStart={()=>{composing.current=true}} onCompositionEnd={()=>{composing.current=false}} onChange={e=>setRename({token,value:e.target.value})} onKeyDown={e=>{if(e.nativeEvent.isComposing||e.nativeEvent.keyCode===229){e.stopPropagation();if(e.key==='Enter')e.preventDefault();return}if(e.key==='Escape'){e.stopPropagation();composing.current=false;setRename(null)}}}/><button type="submit" disabled={!rename.value.trim()}>保存</button></form>
       :<button type="button" className="canvas-layer-name" title={name} aria-pressed={!!active} onClick={e=>{onSelect(key,e.shiftKey||e.ctrlKey||e.metaKey)}}>{rowIcon(item)}<span>{name}</span></button>}
     <button type="button" title="定位图层" aria-label="定位图层" disabled={locked||hidden} onClick={()=>action('locate')}><Crosshair/></button>
     <button type="button" title={item.hidden?'显示图层':'隐藏图层'} aria-label={item.hidden?'显示图层':'隐藏图层'} disabled={!editable} onClick={()=>action('hide')}>{item.hidden?<EyeOff/>:<Eye/>}</button>
     <button type="button" title={item.locked?'解锁图层':'锁定图层'} aria-label={item.locked?'解锁图层':'锁定图层'} disabled={locked||inherited} onClick={()=>action('lock')}>{itemLocked?<LockKeyhole/>:<UnlockKeyhole/>}</button>
     <button type="button" title="图层操作" aria-label="图层操作" aria-expanded={menu===token} disabled={!editable} onClick={()=>setMenu(menu===token?null:token)}><Ellipsis/></button>
   </div>
   {menu===token&&<div className="canvas-layer-menu" onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();setMenu(null)}}}>
     <button onClick={()=>{composing.current=false;setRename({token,value:layerName(item)});setMenu(null)}}>重命名图层</button>
     <button onClick={()=>action('up')}><ArrowUp/>上移一层</button><button onClick={()=>action('down')}><ArrowDown/>下移一层</button>
     <button onClick={()=>action('front')}>置顶</button><button onClick={()=>action('back')}>置底</button>
   </div>}
   {open&&row.children.map(child=>renderRow(child,row))}
  </div>
 }
 return <aside className="canvas-layer-panel canvas-float" aria-label="图层面板" data-canvas-layer-panel="">
  <header><span><Layers/>图层 <small>{nodes.length+edges.length}</small></span><button title="收起图层面板" aria-label="收起图层面板" onClick={onClose}><PanelRightClose/></button></header>
  <p className="canvas-layer-caption">按实际渲染层排序；连线在节点下方。</p>
  <div className="canvas-layer-scroll">
    {rows.map((section,i)=><section key={i}><h3>{i===0?'节点层':'连线层'}</h3>{section.length?section.map(row=>renderRow(row)):<p className="canvas-layer-empty">暂无图层</p>}</section>)}
  </div>
 </aside>
}
interface BatchProps{count:number;group:boolean;mindCount?:number;enabled:boolean;canGroup:boolean;canUngroup:boolean;bounds:WorldBounds;size:Size;reasons:Partial<Record<string,string>>;onAction:(action:string)=>void}
const aligns:[string,string,ReactNode][]=[
 ['left','左对齐',<AlignStartVertical key="AlignStartVertical"/>],['centerX','水平居中',<AlignCenterVertical key="AlignCenterVertical"/>],['right','右对齐',<AlignEndVertical key="AlignEndVertical"/>],
 ['top','顶端对齐',<AlignStartHorizontal key="AlignStartHorizontal"/>],['centerY','垂直居中',<AlignCenterHorizontal key="AlignCenterHorizontal"/>],['bottom','底端对齐',<AlignEndHorizontal key="AlignEndHorizontal"/>],
 ['distributeX','水平等距',<span key="horizontal" aria-hidden="true">↔</span>],['distributeY','垂直等距',<span key="vertical" aria-hidden="true">↕</span>]]
export function CanvasBatchBar({count,group,mindCount,enabled,canGroup,canUngroup,bounds,size,reasons,onAction}:BatchProps){
 const [expanded,setExpanded]=useState<'align'|'more'|null>(null)
 const layout=useSelectionBarLayout({bounds,size,menuOpen:!!expanded})
 const maxWidth=Math.min(272,Math.max(0,size.width-18))
 const run=(key:string)=>{onAction(key);setExpanded(null)}
 function button(key:string,label:string,icon:ReactNode,allowed=true){const disabled=!enabled||!allowed||!!reasons[key];return <button type="button" title={reasons[key]||label} aria-label={label} disabled={disabled} onClick={()=>run(key)}>{icon}</button>}
 return <div ref={layout.barRef} className="canvas-batch-bar canvas-float" style={{left:layout.left,top:layout.top,maxWidth}} data-placement={layout.placement} data-compact={layout.compact||undefined} data-open-up={layout.menuAbove} data-canvas-batch-bar="" aria-label="选区操作" onKeyDown={e=>{if(e.key==='Escape'&&expanded){e.stopPropagation();setExpanded(null)}}}>
  <span className="canvas-batch-count">{group?'编组':count+' 项'}{mindCount?<span title={'受影响导图节点 '+mindCount}> · 导图 {mindCount}</span>:null}</span>
  <button type="button" disabled={!enabled||count<2} aria-expanded={expanded==='align'} aria-label="对齐与分布" title="对齐与分布" onClick={()=>setExpanded(expanded==='align'?null:'align')}><AlignCenterHorizontal/></button>
  {button('group','编组',<Group/>,canGroup)}
  {button('ungroup','解组',<Ungroup/>,canUngroup)}
  {button('copy','复制选区',<Copy/>)}
  <button type="button" title="更多选区操作" aria-label="更多选区操作" aria-expanded={expanded==='more'} onClick={()=>setExpanded(expanded==='more'?null:'more')}><Ellipsis/></button>
  {expanded==='align'&&<div className="canvas-batch-popover canvas-float"><header>对齐与分布<button title="关闭" aria-label="关闭" onClick={()=>setExpanded(null)}><X/></button></header><div className="canvas-batch-actions">{aligns.map(([key,label,icon])=><button type="button" key={key} title={reasons[key]||label} aria-label={label} disabled={!enabled||!!reasons[key]||((key==='distributeX'||key==='distributeY')?count<3:count<2)} onClick={()=>run(key)}>{icon}<span>{label}</span></button>)}</div>{Object.entries(reasons).filter(([key])=>aligns.some(x=>x[0]===key)).map(([key,why])=><small key={key}>{why}</small>)}</div>}
  {expanded==='more'&&<div className="canvas-batch-popover canvas-float">{group&&<button type="button" disabled={!enabled} aria-label="进入组内" onClick={()=>run('enter')}>进入组内</button>}<button type="button" disabled={!enabled||!!reasons.delete} title={reasons.delete} aria-label="删除选区" onClick={()=>run('delete')}><Trash2/>删除选区</button>{['copy','delete','group','ungroup'].map(key=>reasons[key]&&<small key={key} role="status">{({copy:'复制',delete:'删除',group:'编组',ungroup:'解组'} as Record<string,string>)[key]}：{reasons[key]}</small>)}</div>}
 </div>
}
