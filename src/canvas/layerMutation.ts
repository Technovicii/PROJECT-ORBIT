import type { CanvasNode, NodeChange } from './nodes.ts'
import { orderNodes } from './nodes.ts'
import type { CanvasEdge, EdgeChange } from './edges.ts'
import { orderEdges } from './edges.ts'
import type { CanvasGroup, GroupChange } from './groups.ts'
import type { SelectionKey } from './selectionGeometry.ts'

export type LayerAction = 'rename'|'locate'|'hide'|'lock'|'up'|'down'|'front'|'back'|'insert'
type RecordType = CanvasNode | CanvasEdge
type LayerResult = { changes: NodeChange[]; edgeChanges: EdgeChange[]; groupChanges: GroupChange[] }
const fail = (message:string): never => { throw new Error(message) }
export function layerName(item:CanvasNode|CanvasEdge|CanvasGroup):string {
  if ('name' in item) return item.name
  if (item.displayName) return item.displayName
  if ('kind' in item && item.kind==='stroke')return ({pen:'钢笔',pencil:'铅笔',highlighter:'荧光笔'}[item.brush.kind])+'笔迹'
  if ('kind' in item && item.kind==='geometry')return ({segment:'线段',line:'直线',ray:'射线',circle:'正圆',ellipse:'椭圆',arc:'圆弧',polyline:'折线',bezier:'贝塞尔曲线'}[item.geometryKind])
  if ('from' in item) return item.label.trim().slice(0,60)||'连线'
  const name = item.kind==='text'?'文字':item.kind==='note'?'便签':item.kind==='shape'?'形状':item.kind==='image'?'图片':'思维导图'
  return ('text' in item && item.text.trim().slice(0,60)) || (item.kind==='image'&&item.alt.trim().slice(0,60)) || name
}
export function layerTitleKey(key:SelectionKey) { return key.slice(key.indexOf(':')+1) }
export function layerMutation(nodes:readonly CanvasNode[], edges:readonly CanvasEdge[], groups:readonly CanvasGroup[], key:SelectionKey, action:LayerAction, value?:string):LayerResult {
  const directionPartition=action==='insert'&&value?.includes('|')?value.split('|',1)[0]:['up','down','front','back'].includes(action)?value:undefined
  if(action==='insert'&&value?.includes('|'))value=value.slice(value.indexOf('|')+1)
  const result:LayerResult={changes:[],edgeChanges:[],groupChanges:[]}
  const nm=new Map(nodes.map(n=>[n.id,n])), em=new Map(edges.map(e=>[e.id,e])), gm=new Map(groups.map(g=>[g.id,g]))
  const type=key.split(':',1)[0],id=layerTitleKey(key)
  const item=type==='group'?gm.get(id):type==='node'?nm.get(id):em.get(id)
  if(!item)return fail('该图层已不存在，请刷新。')
  const parentOf=(n:CanvasNode)=>n.kind==='mind'&&n.parentId?nm.get(n.parentId):undefined
  function ancestorLocked(n:CanvasNode):boolean {
    let parent=parentOf(n),seen=new Set<string>()
    while(parent&&!seen.has(parent.id)){if(parent.locked||parent.groupId&&gm.get(parent.groupId)?.locked)return true;seen.add(parent.id);parent=parentOf(parent)}
    return false
  }
  const inherited=(r:RecordType)=>!!(r.groupId&&gm.get(r.groupId)?.locked)||(!('from' in r)&&ancestorLocked(r))
  const locked=(r:RecordType)=>!!r.locked||inherited(r)
  function patch(r:CanvasNode|CanvasEdge|CanvasGroup, update:Record<string,unknown>) {
    if('name' in r) result.groupChanges.push({before:r,after:{...r,...update}})
    else if('from' in r)result.edgeChanges.push({before:r,after:{...r,...update}})
    else result.changes.push({before:r,after:{...r,...update}})
  }
  if(action==='locate')return result
  if(action==='lock'||action==='hide'||action==='rename'){
    if(!('name' in item)&&inherited(item))return fail('上级图层已锁定，请先解除上级锁定。')
    if(action!=='lock'&&item.locked)return fail('图层已锁定，请先解锁。')
    if(action==='lock')patch(item,{locked:!item.locked})
    else if(action==='hide')patch(item,{hidden:!item.hidden})
    else {const name=value?.trim()??'';if(!name||[...name].length>120)return fail('图层名称应为 1–120 个字符。');patch(item,'name' in item?{name}:{displayName:name})}
    return result
  }
  if(item.locked)return fail('图层已锁定，请先解锁。')
  if(!('name' in item)&&inherited(item))return fail('上级图层已锁定，请先解锁。')
  const allN=[...nodes].sort(orderNodes), allE=[...edges].sort(orderEdges)
  // Moving a group or whole mind tree preserves each member's existing relative z.
  function belongs(r:RecordType,k:SelectionKey):boolean {
    const rid=layerTitleKey(k)
    if(k.startsWith('edge:'))return 'from' in r&&r.id===rid
    if(k.startsWith('node:'))return !('from' in r)&&r.id===rid
    if(r.groupId===rid)return true
    if('from' in r)return false
    let p=parentOf(r),seen=new Set<string>()
    while(p&&!seen.has(p.id)){if(p.groupId===rid)return true;seen.add(p.id);p=parentOf(p)}
    return false
  }
  function reorder<T extends RecordType>(list:T[]){
    const moving=list.filter(r=>belongs(r,key));if(!moving.length)return false
    if(moving.some(locked))return fail('操作涉及锁定成员，未改变任何图层。')
    const rest=list.filter(r=>!belongs(r,key))
    const last=list.findLastIndex(r=>belongs(r,key)),first=list.findIndex(r=>belongs(r,key))
    let insert=0
    if(action==='front')insert=rest.length
    else if(action==='back')insert=0
    else if(action==='insert'){
      if(!value||! /^(node|edge|group):/.test(value)||value===key)return fail('请选择同一渲染层的其他图层。')
      const target=value as SelectionKey
      if(!rest.some(r=>belongs(r,target)))return fail('不能跨节点层与连线层拖放。')
      // UI is top-to-bottom, insert above target.
      insert=rest.findLastIndex(r=>belongs(r,target))+1
    }else if(action==='up'){
      const next=list[last+1];if(!next)return true
      const siblingGroup=next.groupId
      insert=siblingGroup?rest.findLastIndex(r=>belongs(r,('group:'+siblingGroup) as SelectionKey))+1:rest.indexOf(next)+1
    }else if(action==='down'){
      const prev=list[first-1];if(!prev)return true
      const siblingGroup=prev.groupId
      insert=siblingGroup?rest.findIndex(r=>belongs(r,('group:'+siblingGroup) as SelectionKey)):rest.indexOf(prev)
    }else return fail('未知图层操作。')
    const after=[...rest.slice(0,insert),...moving,...rest.slice(insert)]
    if(after.every((r,i)=>r.id===list[i].id))return true
    // First try assigning only the moving block into a numerical gap, so a
    // locked neighbouring layer never needs a synthetic change to its z.
    const left=insert?rest[insert-1].z??0:undefined,right=insert<rest.length?rest[insert].z??0:undefined
    const start=left===undefined?(right??0)-moving.length-1:left+1
    const mayFit=Number.isSafeInteger(start)&&Number.isSafeInteger(start+moving.length-1)&&(right===undefined||start+moving.length-1<right)
    if(mayFit){for(let i=0;i<moving.length;i++){const r=moving[i],z=start+i;if((r.z??0)!==z)patch(r,{z})};return true}
    // Equal legacy z values may have no gap. Renumber only when all affected
    // layers are editable; otherwise reject rather than rewrite a locked row.
    if(after.some((r,i)=>locked(r)&&(r.z??0)!==i*1024))return fail('相邻层序没有空隙且涉及锁定图层，请解锁后再调整。')
    for(let i=0;i<after.length;i++){const r=after[i],z=i*1024;if((r.z??0)!==z)patch(r,{z})}
    return true
  }
  if(directionPartition!=='edges')reorder(allN);if(directionPartition!=='nodes')reorder(allE)
  // Bound edges may remain visible but an explicit lock prevents deletion or
  // editing by another layer action; reorder never changes endpoints.
  return result
}
