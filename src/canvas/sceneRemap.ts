import { CanvasError, uniqueKey } from './model.ts'
import type { CanvasNode } from './nodes.ts'
import type { CanvasEdge } from './edges.ts'
import type { CanvasGroup } from './groups.ts'

export interface SceneRows {nodes:CanvasNode[];edges:CanvasEdge[];groups:CanvasGroup[]}
export const referencedImages=(rows:SceneRows)=>Array.from(new Set(rows.nodes.flatMap(n=>n.kind==='image'?[n.assetId]:[])))
const sortIds=(a:string,b:string)=>a.localeCompare(b)
// Order ties within each paint layer stay stable, both across clipboard-style
// copies and in exported protocol IDs. Domain-local IDs never leak into files.
function mapIds(ids:string[],prefix:string,portable:boolean){
  const sorted=ids.slice().sort(sortIds)
  const fresh=portable?sorted.map((_,i)=>prefix+String(i+1).padStart(6,'0')):sorted.map(()=>uniqueKey()).sort(sortIds)
  return new Map(sorted.map((id,i)=>[id,fresh[i]]))
}
function link(map:ReadonlyMap<string,string>,id:string){
  const out=map.get(id)
  if(out===undefined)throw new CanvasError('画布中有缺失引用，未创建不完整的副本。')
  return out
}
export function remapScene(rows:SceneRows,boardId:string,portable=false){
  const ns=mapIds(rows.nodes.map(n=>n.id),'n',portable), es=mapIds(rows.edges.map(e=>e.id),'e',portable)
  const gs=mapIds(rows.groups.map(g=>g.id),'g',portable), assetIds=mapIds(referencedImages(rows),'a',portable)
  const revision=()=>portable?'v1':uniqueKey()
  const endpoint=(p:CanvasEdge['from'])=>p.kind==='node'?{...p,nodeId:link(ns,p.nodeId)}:{...p}
  return {assetIds,
    nodes:rows.nodes.map(n=>{
      const out={...n,boardId,id:link(ns,n.id),revision:revision()}
      if(out.groupId)out.groupId=link(gs,out.groupId)
      if(out.kind==='mind'&&out.parentId!==null)out.parentId=link(ns,out.parentId)
      if(out.kind==='image')out.assetId=link(assetIds,out.assetId)
      return out
    }),
    edges:rows.edges.map(e=>({...e,boardId,id:link(es,e.id),revision:revision(),
      ...(e.groupId?{groupId:link(gs,e.groupId)}:{}),from:endpoint(e.from),to:endpoint(e.to)})),
    groups:rows.groups.map(g=>({...g,boardId,id:link(gs,g.id),revision:revision()})),
  }
}
