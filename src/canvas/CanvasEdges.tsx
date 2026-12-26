import { useId, useLayoutEffect, useMemo } from 'react'
import type { CanvasNode } from './nodes'
import type { CanvasEdge } from './edges'
import { edgeGeometry, edgeVisible, sides, treeCurve } from './edgeGeometry'
import type { AnchorMemory, EdgeGeometry } from './edgeGeometry'
import type { EdgePreview } from './edgeInteraction'
import { nodePorts } from './nodeGeometry'
import type { CanvasTool } from './nodeGeometry'
import { visibleBounds, worldToScreen } from './viewport'
import type { CanvasView, Point, Size } from './viewport'
import './canvasEdges.css'

export type TreeVisualEdge={id:string;from:Point;to:Point;stroke:string;width:number}
type Props={nodes:readonly CanvasNode[];edges:readonly CanvasEdge[];view:CanvasView;size:Size;preview?:EdgePreview|null;selectedId?:string|null;treeLines?:readonly TreeVisualEdge[]}

type GeometryRecord={edge:CanvasEdge;from?:CanvasNode;to?:CanvasNode;ge:EdgeGeometry}
class GeometryCache {
  private committed=new Map<string,GeometryRecord>()
  compute({nodes,edges,view,preview}:Props){
    const map=new Map(nodes.map(n=>[n.id,n]))
    const nextCache=new Map<string,GeometryRecord>()
    const records=edges.flatMap(edge=>{
      const from=edge.from.kind==='node'?map.get(edge.from.nodeId):undefined,to=edge.to.kind==='node'?map.get(edge.to.nodeId):undefined
      const prior=this.committed.get(edge.id)
      // Endpoint records are stable across view-only movements. Resolve changed
      // edges only, keeping auto sides stable across geometry changes.
      const g=prior&&prior.edge===edge&&prior.from===from&&prior.to===to?prior.ge:edgeGeometry(edge,map,view.scale,prior?.ge as AnchorMemory|undefined)
      if(!g)return []
      nextCache.set(edge.id,{edge,from,to,ge:g});return [{edge,g}]
    })
    const provisional=preview?edgeGeometry({from:preview.from,to:preview.to,path:preview.edge?.path??'straight'},map,view.scale):null
    return {records,provisional,map,nextCache}
  }
  commit(next:Map<string,GeometryRecord>){this.committed=next}
}
function useGeometry(props:Props){
  const {nodes,edges,view,preview}=props
  const cache=useMemo(()=>new GeometryCache(),[])
  const result=useMemo(()=>cache.compute({nodes,edges,view,size:props.size,preview}),[cache,nodes,edges,view,props.size,preview])
  // Only promote anchor memory after React commits; abandoned renders cannot
  // alter the geometry of the next visible frame.
  useLayoutEffect(()=>cache.commit(result.nextCache),[cache,result.nextCache])
  return result
}

export function CanvasEdges(props:Props){
  const {view,size,preview,selectedId,treeLines=[]}=props
  const {records,provisional}=useGeometry(props)
  const marker='edge-head-'+useId().replace(/[^\w-]/g,'')
  const area=visibleBounds(view,size)
  const markerURL='url(#'+marker+')'
  function path(edge:CanvasEdge,g:EdgeGeometry){
    return <g key={edge.id}><path data-edge-id={edge.id} data-canvas-edge-id={edge.id} d={g.d} fill="none" opacity={edge.opacity??1} stroke={edge.stroke}
      strokeWidth={edge.strokeWidth} strokeDasharray={edge.dash?`${edge.strokeWidth*3} ${edge.strokeWidth*2}`:undefined}
      markerStart={edge.arrow==='start'||edge.arrow==='both'?markerURL:undefined}
      markerEnd={edge.arrow==='end'||edge.arrow==='both'?markerURL:undefined}
      strokeLinecap="round" strokeLinejoin="round" data-selected={selectedId===edge.id} />
      <path className="canvas-edge-hit" data-canvas-edge-hit-id={edge.id} data-edge-hit="" role="button" tabIndex={0}
        aria-label={'连线'+(edge.label?'：'+edge.label:'')} d={g.d} fill="none" stroke="transparent" strokeWidth={Math.max(edge.strokeWidth,15/view.scale)} />
    </g>
  }
  return <svg className="canvas-edge-world" aria-label="普通连线与导图树边" width="1" height="1">
    <defs><marker id={marker} viewBox="0 0 10 10" refX="10" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse" markerUnits="strokeWidth">
      <path d="M 0 0 L 10 5 L 0 10 z" fill="context-stroke"/></marker></defs>
    {area&&treeLines.filter(t=>Math.max(t.from.x,t.to.x)>=area.left-80&&Math.min(t.from.x,t.to.x)<=area.right+80&&Math.max(t.from.y,t.to.y)>=area.top-80&&Math.min(t.from.y,t.to.y)<=area.bottom+80).map(t=><g key={t.id}>
      <path data-canvas-tree-edge-id={t.id} d={treeCurve(t.from,t.to)} stroke={t.stroke} strokeWidth={t.width} fill="none" strokeLinecap="round"/>
      <path className="canvas-edge-hit" data-canvas-tree-hit-id={t.id} d={treeCurve(t.from,t.to)} stroke="transparent" strokeWidth={15/view.scale} fill="none"/>
    </g>)}
    {area&&records.filter(({edge,g})=>edge.id!==preview?.edge?.id&&edgeVisible(g,area,200/view.scale)).map(({edge,g})=>path(edge,g))}
    {provisional&&<path data-canvas-edge-preview="" d={provisional.d} stroke={preview?.edge?.stroke??'var(--accent)'} strokeWidth={preview?.edge?.strokeWidth??2}
      strokeDasharray="6 4" fill="none" markerEnd={markerURL}/>}
  </svg>
}

type ControlsProps=Props & {hoverNodeId?:string|null;selectedNodeId?:string|null;tool:CanvasTool;onSelectEdge?:(id:string)=>void}
export function CanvasEdgeControls(props:ControlsProps){
  const {view,size,selectedId,selectedNodeId,hoverNodeId,tool,onSelectEdge,preview}=props
  const {records,provisional,map}=useGeometry(props)
  const inside=(p:Point|null)=>!!p&&p.x>=-30&&p.x<=size.width+30&&p.y>=-30&&p.y<=size.height+30
  const screen=(p:Point)=>worldToScreen(p,view,size)
  const nodeIds=new Set([selectedNodeId,hoverNodeId,preview?.snapNodeId].filter((id):id is string=>!!id))
  const active=tool==='select'||tool==='line'
  const selection=records.find(x=>x.edge.id===selectedId)
  const selectedGeometry=preview?.edge?.id===selectedId?provisional:selection?.g
  return <div className="canvas-edge-controls" aria-label="连线交互层">
    {records.filter(x=>!!x.edge.label||x.edge.id===selectedId).map(({edge,g})=>{
      const p=screen(g.label)
      if(!p||!inside(p))return null
      return <span key={edge.id} className="canvas-edge-label" data-canvas-edge-label="" data-canvas-edge-id={edge.id}
        role="button" tabIndex={0} aria-label={'连线：'+(edge.label||'未命名')} title={edge.label||'连线（双击编辑标签）'}
        onFocus={()=>onSelectEdge?.(edge.id)} style={{left:p.x,top:p.y,opacity:edge.opacity??1}}>{edge.label}</span>
    })}
    {active&&Array.from(nodeIds).flatMap(id=>{
      const n=map.get(id);if(!n||n.kind==='stroke')return []
      const ports=nodePorts(n)
      return sides.map(side=>{
        const p=screen(ports[side])
        // Selected node resize handles take the exact side center in selection mode.
        if(p&&tool==='select'&&id===selectedNodeId){
          if(side==='left')p.x-=15;if(side==='right')p.x+=15
          if(side==='top')p.y-=15;if(side==='bottom')p.y+=15
        }
        return p&&inside(p)?<span key={id+side} data-canvas-anchor={side} data-canvas-node-id={id}
          className={'canvas-edge-anchor'+(tool==='line'?' line-tool':'')} title={'连接点：'+({top:'上',right:'右',bottom:'下',left:'左'}[side])}
          style={{left:p.x,top:p.y}} />:null
      })
    })}
    {preview?.snapNodeId&&(()=>{
      const n=map.get(preview.snapNodeId);if(!n||n.kind==='stroke')return null
      const p=screen({x:n.x,y:n.y});return p?<span className="canvas-edge-snap-target" data-canvas-snap-target={n.id} style={{left:p.x,top:p.y,width:n.width*view.scale,height:n.height*view.scale}}/>:null
    })()}
    {tool==='select'&&selectedId&&selectedGeometry&&(['from','to'] as const).map(side=>{
      const p=screen(selectedGeometry[side])
      return p&&inside(p)?<span key={side} data-canvas-edge-endpoint={side} data-canvas-edge-end={side} data-canvas-edge-id={selectedId}
        className="canvas-edge-endpoint" title={side==='from'?'拖动改接起点':'拖动改接终点'} style={{left:p.x,top:p.y}}/>:null
    })}
  </div>
}
