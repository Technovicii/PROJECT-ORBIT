import { useRef, useState } from 'react'
import { formatFieldNames } from './formatLabels'
import { formatCompatibility, formatApply, formatSource } from './formatBrush'
import type { CanvasNode } from './nodes'
import type { CanvasEdge } from './edges'
import { hitNode } from './nodeGeometry'
import { hitEdge } from './edgeGeometry'
import type { SelectionIndex, SelectionKey } from './selectionGeometry'
import type { CanvasSceneController } from './useCanvasScene'
import type { Point } from './viewport'

type Source=NonNullable<ReturnType<typeof formatSource>>
type Options={index:SelectionIndex;nodes:CanvasNode[];edges:CanvasEdge[];keys:SelectionKey[];scene:CanvasSceneController;locked:()=>boolean;notice:(s:string)=>void;focus:()=>void}
export function useFormatBrush({index,nodes,edges,keys,scene,locked,notice,focus}:Options){
  const [source,setSource]=useState<Source|null>(null),[mode,setMode]=useState<'once'|'continuous'|'batch'|null>(null)
  const cursor=useRef<HTMLDivElement>(null),hoverLabel=useRef<HTMLSpanElement>(null)
  const active=mode==='once'||mode==='continuous'
  function sample(item:CanvasNode|CanvasEdge,continuous:boolean){
    if(locked())return
    const next=formatSource(item)
    if(!next){notice('这个对象没有可复制的样式。');return}
    setSource(next);setMode(continuous?'continuous':'once');notice('');focus()
  }
  function clear(){setMode(null);setSource(null)}
  function batch(){setMode('batch');focus()}
  function apply(nodeIds:string[],edgeIds:string[]){
    if(!source||locked())return
    const result=formatApply(index,source,nodeIds,edgeIds)
    if(result.reason){notice(result.reason);return}
    if(!result.mutation){notice('没有需要修改的兼容属性。');return}
    void scene.execute(result.mutation).then(ok=>{if(ok){notice('');if(mode!=='continuous')clear()}})
  }
  function selection(){
    if(!keys.length){notice('请先选择目标对象。');return}
    if(keys.length===1&&scene.selected){apply([scene.selected],[]);return}
    const ns=new Set<string>(),es=new Set<string>()
    for(const key of keys){
      const unit=index.units.get(key);if(!unit)continue
      if(key.startsWith('node:'))ns.add(key.slice(5))
      else {unit.nodeIds.forEach(id=>ns.add(id));unit.edgeIds.forEach(id=>es.add(id))}
    }
    apply([...ns],[...es])
  }
  function hover(p:Point|null,nodeId?:string,edgeId?:string){
    // DOM identity narrows hover without a whole-board hit pass per frame;
    // release always resolves the exact world-space hit independently.
    const el=cursor.current,hint=hoverLabel.current
    if(!el||!active||!source)return
    if(!p){el.hidden=true;if(hint)hint.textContent='';return}
    const target=edgeId?index.edgeMap.get(edgeId):nodeId?index.nodeMap.get(nodeId):undefined
    const denied=target&&('kind' in target?!index.editableNodeIds.has(target.id):!index.editableEdgeIds.has(target.id))
    const fields=target&&!denied?formatFieldNames(formatCompatibility(source,target)):''
    const desc=denied?'目标已锁定或不在当前编辑范围':target?fields?'可用：'+fields:'没有兼容属性':'点击目标'
    const label=(mode==='continuous'?'连续':'单次')+' · '+source.label+' · '+desc
    if(el.textContent!==label)el.textContent=label
    if(hint&&hint.textContent!==desc)hint.textContent=desc
    const right=p.x>(el.offsetParent?.clientWidth??Infinity)/2
    el.hidden=false;el.style.left=p.x+'px';el.style.top=p.y+'px';el.style.transform=right?'translate(calc(-100% - 12px), 12px)':'translate(12px, 12px)'
  }
  function target(p:Point,scale:number,touch:boolean,edgeId?:string){
    if(!active)return
    const edge=edgeId&&index.visibleEdgeIds.has(edgeId)?index.edgeMap.get(edgeId):undefined
    const n=!edge?hitNode(nodes,p,scale,touch):null
    const e=n?null:edge??hitEdge(edges,nodes,p,scale,touch)
    if(!n&&!e){notice('未命中目标。请点击可见对象或连线，Esc 退出格式刷。');return}
    apply(n?[n.id]:[],e?[e.id]:[])
  }
  return {source,mode,active,hover,cursor,hoverLabel,sample,clear,batch,selection,target,continuous:()=>{setMode(mode==='continuous'?'once':'continuous');focus()}}
}
