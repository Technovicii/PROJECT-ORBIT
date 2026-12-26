import { checkedNode, nodeEqual, type Align, type CanvasNode, type MindNode, type NodeChange, type InkBrush } from './nodes.ts'
import { checkedEdge, edgeEqual, validateGraph, type CanvasEdge, type EdgeChange, type EdgePath, type EdgeArrow } from './edges.ts'
import { defaultMindAppearances, mindStyleChanges } from './mindmap.ts'
import { textStyleDefaults, mindStyleDefaults, customMindAppearance } from './outline.ts'
import { checkLayerLocks } from './layerProtection.ts'
import { frameInk } from './inkGeometry.ts'
import { reframeLocal } from './nodeTransform.ts'
import type { SelectionIndex } from './selectionGeometry.ts'
import type { SceneMutation } from './storage.ts'
import { CanvasError } from './model.ts'

export type MindAppearancePatch=Partial<Pick<MindNode,'mindShape'|'fill'|'fillEnabled'|'fillOpacity'|'stroke'|'strokeWidth'|'strokeOpacity'|'color'|'textOpacity'|'fontSize'|'align'>>
type Attrs={
  fontSize?:number; bold?:boolean; align?:Align; textColor?:string; textOpacity?:number;
  fill?:string; fillEnabled?:boolean; fillOpacity?:number; stroke?:string; strokeEnabled?:boolean; strokeWidth?:number;strokeOpacity?:number;
  brushKind?:InkBrush['kind']; path?:EdgePath; arrow?:EdgeArrow; dash?:boolean
}
export type FormatSource={label:string;attrs:Readonly<Attrs>}
type StyleResult={mutation:SceneMutation|null;reason?:string;applied?:number}
const labels:Record<CanvasNode['kind'],string>={text:'文本',note:'便签',shape:'图形',image:'图片',mind:'导图节点',stroke:'笔迹',geometry:'几何图形'}
const named=(name:string)=>name.trim().slice(0,32)
const fallback=(e:unknown)=>({mutation:null,reason:e instanceof CanvasError?e.message:'样式或布局超出允许范围，未修改任何对象。'})
const reject=(reason:string):StyleResult=>({mutation:null,reason})
const validWidth=(w:number|undefined,min:number,max:number)=>w!==undefined&&w>=min&&w<=max
/** Snapshot only appearance primitives. Identity/content/layer, relation,
 * original sampled points and brush seed are not captured by the brush. */
export function formatSource(n:CanvasNode|CanvasEdge):FormatSource|null{
  let attrs:Attrs,label:string
  if(!('kind' in n)){
    label=n.displayName||n.label||'连线';attrs={stroke:n.stroke,strokeWidth:n.strokeWidth,strokeOpacity:n.opacity??1,strokeEnabled:true,path:n.path,arrow:n.arrow,dash:n.dash}
  }else{
    if(n.kind==='image')return null
    label=n.displayName||('text' in n&&n.text)||labels[n.kind]
    switch(n.kind){
      case 'text':
        attrs={fontSize:n.fontSize,bold:n.bold,align:n.align,textColor:n.color,textOpacity:n.textOpacity??1,
          fill:n.backgroundColor??textStyleDefaults.backgroundColor,fillEnabled:!!n.showBackground,fillOpacity:n.backgroundOpacity??1,
          stroke:n.borderColor??textStyleDefaults.borderColor,strokeEnabled:!!n.showBorder,strokeWidth:n.borderWidth??1,strokeOpacity:n.borderOpacity??1};break
      case 'mind':
        attrs={fontSize:n.fontSize,align:n.align,textColor:n.color,textOpacity:n.textOpacity??1,
          fill:n.fill,fillEnabled:n.fillEnabled!==false,fillOpacity:n.fillOpacity??1,
          stroke:n.stroke??mindStyleDefaults.stroke,strokeEnabled:customMindAppearance(n)||n.parentId===null,strokeWidth:n.strokeWidth??1,strokeOpacity:n.strokeOpacity??1};break
      case 'note':attrs={fontSize:n.fontSize,align:n.align,fill:n.fill,fillEnabled:true,fillOpacity:n.fillOpacity??1};break
      case 'shape':
        attrs={fillEnabled:n.fill!=='transparent',fillOpacity:n.fillOpacity??1,strokeEnabled:n.stroke!=='transparent',strokeWidth:n.strokeWidth,strokeOpacity:n.strokeOpacity??1}
        if(n.fill!=='transparent')attrs.fill=n.fill
        if(n.stroke!=='transparent')attrs.stroke=n.stroke
        break
      case 'geometry':attrs={stroke:n.stroke,strokeEnabled:true,strokeWidth:n.strokeWidth,strokeOpacity:n.opacity};break
      case 'stroke':attrs={stroke:n.brush.color,strokeEnabled:true,strokeWidth:n.brush.width,strokeOpacity:n.brush.opacity,brushKind:n.brush.kind};break
    }
  }
  return {label:named(label)||'对象',attrs:Object.freeze(attrs)}
}
/** Match by role (fill/text/stroke), not by raw property spelling. A property
 * outside the target's domain is not copied or clamped to another value. */
export function formatCompatibility(source:FormatSource,n:CanvasNode|CanvasEdge):(keyof Attrs)[]{
  const a=source.attrs
  const commonStroke:(keyof Attrs)[]=['stroke','strokeOpacity','strokeEnabled','strokeWidth']
  const optionalFill:(keyof Attrs)[]=['fill','fillEnabled','fillOpacity']
  const text:(keyof Attrs)[]=['fontSize','align','textColor','textOpacity']
  let fields:(keyof Attrs)[]
  if(!('kind'in n))fields=['stroke','strokeOpacity',...(validWidth(a.strokeWidth,.5,32)?['strokeWidth' as const]:[]),'path','arrow','dash']
  else switch(n.kind){
    case 'image':fields=[];break
    case 'text':fields=[...text,'bold',...optionalFill,...commonStroke];break
    case 'note':fields=['fontSize','align',...(a.fillEnabled!==false?['fill','fillOpacity'] as const:[])];break
    case 'mind':fields=[...text,...optionalFill,...commonStroke];break
    case 'shape':fields=[...optionalFill,...commonStroke];break
    case 'geometry':fields=['stroke','strokeOpacity',...(validWidth(a.strokeWidth,.25,32)?['strokeWidth' as const]:[])];break
    case 'stroke':fields=['stroke','strokeOpacity','brushKind',...(validWidth(a.strokeWidth,.25,128)?['strokeWidth' as const]:[])];break
  }
  return fields.filter(k=>a[k]!==undefined&&(k!=='strokeWidth'||validWidth(a.strokeWidth,0,n && 'kind'in n&&n.kind==='stroke'?128:32))&&
    (a.fillEnabled!==false||n && 'kind'in n&&['text','mind'].includes(n.kind)||k!=='fill')&&
    (a.strokeEnabled!==false||n && 'kind'in n&&['text','mind','shape'].includes(n.kind)||!['stroke','strokeOpacity','strokeWidth'].includes(k)))
}
const copyIf=<T,K extends keyof T>(r:T,k:K,v:T[K]|undefined)=>{if(v!==undefined)r[k]=v}
/** Translate normalized attributes into target-specific schema. Returning the
 * original object on no-op prevents style-only history churn. Ink reframes
 * only for real brush envelope changes and keeps material point positions. */
function styledNode(n:CanvasNode,a:Attrs):CanvasNode{
  const out={...n}
  switch(out.kind){
    case 'image':return n
    case 'text':
      copyIf(out,'fontSize',a.fontSize);copyIf(out,'align',a.align);copyIf(out,'bold',a.bold);copyIf(out,'color',a.textColor);copyIf(out,'textOpacity',a.textOpacity)
      copyIf(out,'showBackground',a.fillEnabled);copyIf(out,'backgroundColor',a.fill);copyIf(out,'backgroundOpacity',a.fillOpacity)
      copyIf(out,'showBorder',a.strokeEnabled);copyIf(out,'borderColor',a.stroke);copyIf(out,'borderWidth',a.strokeWidth);copyIf(out,'borderOpacity',a.strokeOpacity)
      return out
    case 'note':
      copyIf(out,'fontSize',a.fontSize);copyIf(out,'align',a.align)
      if(a.fillEnabled!==false){copyIf(out,'fill',a.fill);copyIf(out,'fillOpacity',a.fillOpacity)}
      return out
    case 'mind':
      copyIf(out,'fontSize',a.fontSize);copyIf(out,'align',a.align);copyIf(out,'color',a.textColor);copyIf(out,'textOpacity',a.textOpacity)
      copyIf(out,'fillEnabled',a.fillEnabled);copyIf(out,'fill',a.fill);copyIf(out,'fillOpacity',a.fillOpacity)
      copyIf(out,'stroke',a.stroke);copyIf(out,'strokeWidth',a.strokeEnabled===false?0:a.strokeWidth);copyIf(out,'strokeOpacity',a.strokeOpacity)
      return out
    case 'shape':
      if(a.fillEnabled===false)out.fill='transparent'
      else if(a.fill!==undefined)out.fill=a.fill
      copyIf(out,'fillOpacity',a.fillOpacity)
      if(a.strokeEnabled===false)out.stroke='transparent'
      else if(a.stroke!==undefined)out.stroke=a.stroke
      copyIf(out,'strokeWidth',a.strokeWidth);copyIf(out,'strokeOpacity',a.strokeOpacity)
      return out
    case 'geometry':
      copyIf(out,'stroke',a.stroke);copyIf(out,'strokeWidth',a.strokeWidth);copyIf(out,'opacity',a.strokeOpacity);return out
    case 'stroke':{
      const brush={...out.brush}
      copyIf(brush,'kind',a.brushKind);copyIf(brush,'color',a.stroke);copyIf(brush,'width',a.strokeWidth);copyIf(brush,'opacity',a.strokeOpacity)
      // Pressure settings, smoothing, version and PRNG seed are per-stroke
      // and stay owned by the target, not its source.
      const styled={...out,brush}
      // A wider/narrower style should not resize an existing frame when its
      // original margins already contain the new outline.
      try{checkedNode(styled,styled.boardId);return styled}catch{/* expand only as needed */}
      const framed=frameInk(out.paths,brush)
      if(!framed)throw new CanvasError('调整笔宽后的笔迹超出允许范围，未修改任何对象。')
      const x=Math.min(0,framed.x),y=Math.min(0,framed.y),width=Math.max(out.width,framed.x+framed.width)-x,height=Math.max(out.height,framed.y+framed.height)-y
      const box={x,y,width,height},paths=out.paths.map(part=>part.map(q=>({...q,x:q.x-x,y:q.y-y})))
      return {...out,...reframeLocal(out,box),paths,brush}
    }
  }
}
function styledEdge(e:CanvasEdge,a:Attrs){
  const out={...e}
  copyIf(out,'stroke',a.stroke);copyIf(out,'strokeWidth',a.strokeWidth);copyIf(out,'opacity',a.strokeOpacity)
  copyIf(out,'path',a.path);copyIf(out,'arrow',a.arrow);copyIf(out,'dash',a.dash)
  return out
}
function subset(a:Readonly<Attrs>,keys:(keyof Attrs)[]):Attrs{
  return Object.fromEntries(keys.map(k=>[k,a[k]]))
}
function preflight(index:SelectionIndex,nc:NodeChange[],ec:EdgeChange[],applied:number):StyleResult{
  if(!nc.length&&!ec.length)return {mutation:null,applied:0}
  checkLayerLocks(index.nodeMap,index.edgeMap,index.groupMap,nc,ec,[])
  const ns=new Map(index.nodeMap),es=new Map(index.edgeMap)
  for(const c of nc){const n=c.after!;checkedNode(n,n.boardId);ns.set(n.id,n)}
  for(const c of ec){const e=c.after!;checkedEdge(e,e.boardId);es.set(e.id,e)}
  const first=nc[0]?.after??ec[0]?.after
  if(!first)return reject('样式变更记录无效。')
  validateGraph(ns,es.values(),first.boardId)
  return {mutation:{changes:nc,edgeChanges:ec},applied}
}
/** Defaults to direct selected IDs. Existing tree and group selection units
 * are not expanded automatically; caller deliberately supplies batch targets. */
export function formatApply(index:SelectionIndex,source:FormatSource,directNodeIds:Iterable<string>,edgeIds:Iterable<string>):StyleResult{
  const nodes=[...new Set(directNodeIds)],edges=[...new Set(edgeIds)]
  if(!nodes.length&&!edges.length)return reject('请先选择格式刷的目标。')
  const nc:NodeChange[]=[],ec:EdgeChange[]=[],mind:MindNode[]=[]
  let applied=0
  try{
    for(const id of nodes){
      const n=index.nodeMap.get(id)
      if(!n||!index.editableNodeIds.has(id))return reject('目标包含锁定、隐藏或范围外对象，未应用任何样式。')
      const keys=formatCompatibility(source,n)
      if(!keys.length)return reject('目标对象没有兼容样式，未应用任何样式。')
      const after=styledNode(n,subset(source.attrs,keys))
      if(after.kind==='mind')mind.push(after)
      else if(!nodeEqual(n,after))nc.push({before:n,after})
      applied++
    }
    for(const id of edges){
      const e=index.edgeMap.get(id)
      if(!e||!index.editableEdgeIds.has(id))return reject('目标包含锁定、隐藏或范围外连线，未应用任何样式。')
      const keys=formatCompatibility(source,e)
      if(!keys.length)return reject('目标连线没有兼容样式，未应用任何样式。')
      const after=styledEdge(e,subset(source.attrs,keys))
      if(!edgeEqual(e,after))ec.push({before:e,after})
      applied++
    }
    if(mind.length)nc.push(...mindStyleChanges([...index.nodeMap.values()],mind))
    return preflight(index,nc,ec,applied)
  }catch(e){return fallback(e)}
}
const appearanceKeys=new Set(['mindShape','fill','fillEnabled','fillOpacity','stroke','strokeWidth','strokeOpacity','color','textOpacity','fontSize','align'])
export function applyMindAppearance(index:SelectionIndex,targetIds:Iterable<string>,patch:MindAppearancePatch,restore=false):StyleResult{
  const ids=[...new Set(targetIds)],nodes=[...index.nodeMap.values()],targets:MindNode[]=[]
  if(!ids.length)return reject('请先选择要修改的导图节点。')
  if(Object.entries(patch).some(([k,v])=>!appearanceKeys.has(k)||v===undefined))return reject('导图样式字段无效，未修改任何节点。')
  for(const id of ids){
    const n=index.nodeMap.get(id)
    if(!n||n.kind!=='mind'||!index.editableNodeIds.has(id))return reject('目标包含锁定、隐藏或不可编辑节点，未修改任何节点。')
    targets.push(n)
  }
  try{
    const values=restore?defaultMindAppearances(nodes,targets):targets.map(n=>({...n,...patch}))
    return preflight(index,mindStyleChanges(nodes,values),[],targets.length)
  }catch(e){return fallback(e)}
}
