import { validMember, type LayerMember } from './groups.ts'
import { CanvasError, uniqueKey } from './model.ts'
import { maxNodeCoordinate, type CanvasNode, type MindNode } from './nodes.ts'

export type Anchor = 'top' | 'right' | 'bottom' | 'left' | 'auto'
export type Endpoint = { kind: 'node'; nodeId: string; anchor: Anchor } | { kind: 'point'; x: number; y: number }
export type EdgeEndpoint = Endpoint
export type EdgePath = 'straight' | 'elbow' | 'curve'
export type EdgeArrow = 'none' | 'start' | 'end' | 'both'
export interface CanvasEdge extends LayerMember {
  z?: number
  id: string
  boardId: string
  revision: string
  from: Endpoint
  to: Endpoint
  path: EdgePath
  arrow: EdgeArrow
  dash: boolean
  stroke: string
  strokeWidth: number
  opacity?:number
  label: string
}
export interface EdgeChange { before: CanvasEdge | null; after: CanvasEdge | null }

export function createEdge(boardId: string, from: Endpoint, to: Endpoint): CanvasEdge {
  return { id: uniqueKey(), boardId, revision: uniqueKey(), from: { ...from }, to: { ...to },
    path: 'straight', arrow: 'end', dash: false, stroke: '#6884b8', strokeWidth: 2, label: '' }
}
const idValid = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 128
const coordValid = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= maxNodeCoordinate
function endpointValid(e: Endpoint): boolean {
  return !!e && (e.kind === 'node' ? idValid(e.nodeId) && ['top','right','bottom','left','auto'].includes(e.anchor)
    : e.kind === 'point' && coordValid(e.x) && coordValid(e.y))
}
const endpointKey = (e: Endpoint): string => e.kind === 'node' ? JSON.stringify(['n',e.nodeId,e.anchor]) : JSON.stringify(['p',e.x,e.y])
export function edgeNodeIds(e: CanvasEdge): string[] {
  return [e.from,e.to].flatMap(p=>p.kind === 'node' ? [p.nodeId] : [])
}
export function checkedEdge(edge: CanvasEdge, boardId: string): CanvasEdge {
  if (!edge || !validMember(edge) || (edge.z !== undefined && !Number.isSafeInteger(edge.z)) || edge.boardId !== boardId || !idValid(edge.id) || !idValid(edge.revision) ||
      !endpointValid(edge.from) || !endpointValid(edge.to) ||
      !['straight','elbow','curve'].includes(edge.path) || !['none','start','end','both'].includes(edge.arrow) ||
      typeof edge.dash !== 'boolean' || typeof edge.stroke !== 'string' || !/^#[\da-f]{6}$/i.test(edge.stroke) ||
      !Number.isFinite(edge.strokeWidth) || edge.strokeWidth < 0.5 || edge.strokeWidth > 32 ||
      edge.opacity!==undefined&&(!Number.isFinite(edge.opacity)||edge.opacity<0||edge.opacity>1)||
      typeof edge.label !== 'string' || [...edge.label].length > 2000)
    throw new CanvasError('连线记录异常或超出允许范围，未修改原数据。')
  if ((edge.from.kind === 'node' && edge.to.kind === 'node' && edge.from.nodeId === edge.to.nodeId) ||
      (edge.from.kind === 'point' && edge.to.kind === 'point' && endpointKey(edge.from) === endpointKey(edge.to)))
    throw new CanvasError('不允许自连或零长度连线。')
  return edge
}
export function orderEdges(a:CanvasEdge,b:CanvasEdge):number { return (a.z??0)-(b.z??0) || a.id.localeCompare(b.id) }
export function edgeEqual(a: CanvasEdge, b: CanvasEdge): boolean {
  return a.id===b.id&&a.boardId===b.boardId&&a.revision===b.revision&&
    endpointKey(a.from)===endpointKey(b.from)&&endpointKey(a.to)===endpointKey(b.to)&&
    a.z===b.z&&a.groupId===b.groupId&&a.displayName===b.displayName&&a.hidden===b.hidden&&a.locked===b.locked&&
    a.path===b.path&&a.arrow===b.arrow&&a.dash===b.dash&&a.stroke===b.stroke&&a.strokeWidth===b.strokeWidth&&a.opacity===b.opacity&&a.label===b.label
}
export function checkedEdgeChanges(boardId: string, changes: EdgeChange[]): EdgeChange[] {
  const ids = new Set<string>()
  for (const {before,after} of changes) {
    if (before) checkedEdge(before, boardId)
    if (after) checkedEdge(after, boardId)
    const id = (before ?? after)?.id
    if (!id || before && after && before.id !== after.id || ids.has(id))
      throw new CanvasError('连线变更不一致，未修改原数据。')
    ids.add(id)
  }
  return changes
}
export function edgeKey(edge: CanvasEdge): string {
  let a=endpointKey(edge.from), b=endpointKey(edge.to), arrow=edge.arrow
  // Reverse orientation when canonicalizing endpoints, preserving arrow meaning.
  if(a>b){[a,b]=[b,a];arrow=arrow==='start'?'end':arrow==='end'?'start':arrow}
  return JSON.stringify([a,b,edge.path,arrow,edge.dash,edge.stroke.toLowerCase(),edge.strokeWidth,edge.opacity??1])
}
const graphError = () => new CanvasError('导图层级异常（循环、缺失父项或同级顺序冲突），未修改原数据。')
// Iterative path visitation: deeply nested valid/invalid persisted trees cannot
// overflow the stack; each node is visited a bounded number of times.
export function validateMindForest(nodes: ReadonlyMap<string,CanvasNode>): Map<string,string> {
  const mind = new Map<string,MindNode>()
  const siblings = new Map<string,Set<number>>()
  for(const n of nodes.values()) {
    if(n.kind!=='mind')continue
    mind.set(n.id,n)
    if(n.parentId!==null){
      let order=siblings.get(n.parentId)
      if(!order){order=new Set();siblings.set(n.parentId,order)}
      if(order.has(n.order))throw graphError()
      order.add(n.order)
    }
  }
  const roots = new Map<string,string>()
  for(const start of mind.values()){
    if(roots.has(start.id))continue
    const path = new Set<string>()
    let n:MindNode=start
    let root:string
    for(;;){
      const known=roots.get(n.id)
      if(known!==undefined){root=known;break}
      if(path.has(n.id))throw graphError()
      path.add(n.id)
      if(n.parentId===null){root=n.id;break}
      const parent:MindNode|undefined=mind.get(n.parentId)
      if(!parent||parent.boardId!==n.boardId)throw graphError()
      n=parent
    }
    for(const id of path)roots.set(id,root)
  }
  return roots
}
/** Derived edge adjacency is persisted only as an index in V3, not as a
 * second graph source. This prospective graph validation covers both ends.
 */
export function validateGraph(nodes: ReadonlyMap<string,CanvasNode>, edges: Iterable<CanvasEdge>, boardId:string): Map<string,string> {
  const roots=validateMindForest(nodes)
  const seen=new Set<string>()
  for(const edge of edges){
    checkedEdge(edge,boardId)
    for(const id of edgeNodeIds(edge)) {
      const target=nodes.get(id)
      if(target?.kind==='stroke')throw new CanvasError('笔迹不能作为连线锚点，未修改原数据。')
      if(target?.boardId!==boardId)throw new CanvasError('连线目标已不存在或不属于此画布，未修改原数据。')
    }
    const key=edgeKey(edge)
    if(seen.has(key))throw new CanvasError('已存在相同端点、方向和样式的连线。')
    seen.add(key)
  }
  return roots
}
