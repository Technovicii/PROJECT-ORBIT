import type {CanvasNode, MindNode} from './nodes.ts'
import type {CanvasEdge} from './edges.ts'
import {edgeNodeIds} from './edges.ts'
import type {CanvasGroup} from './groups.ts'
import {edgeGeometry, treeCurve} from './edgeGeometry.ts'
import {sceneVisibility} from './selectionGeometry.ts'
import {mindTreeLines, mindPreviewReveal} from './mindmap.ts'
import {localToWorld,nodeMatrix,worldBox} from './nodeTransform.ts'
import {customMindAppearance,outlinePath,outlineShape} from './outline.ts'
import {inkRadius} from './inkGeometry.ts'
import {geometryPath} from './preciseGeometry.ts'
import type {WorldBounds} from './nodeGeometry.ts'
import type {CanvasView, Point, Size} from './viewport.ts'
import {visibleBounds} from './viewport.ts'

export type NavigationScene={nodes:readonly CanvasNode[];edges:readonly CanvasEdge[];groups:readonly CanvasGroup[]}
type FoldLink={id:string;parent?:FoldLink}
type Visibility={hidden:boolean;fold?:FoldLink}
export type SearchRow={key:string;id:string;kind:'text'|'note'|'mind'|'edge';type:string;text:string;normalized:string;hidden:boolean;folded:boolean}
export type SearchHit=SearchRow & {summary:string}
type CachedText={text:string;normalized:string}
export type SearchCache=Map<string,CachedText>
const labels={text:'文本',note:'便签',mind:'导图节点',edge:'连线标签'}
const normal=(s:string)=>s.normalize('NFKC').toLocaleLowerCase()
const sort=(a:{z?:number;id:string},b:{z?:number;id:string})=>(a.z??0)-(b.z??0)||a.id.localeCompare(b.id)
/** Resolve independently hidden layers and collapsed ancestors. Linked fold
 * ancestry avoids quadratic copied ancestor arrays on a deep mind chain. */
export function navigationVisibility(scene:NavigationScene){
  const groupMap=new Map(scene.groups.map(g=>[g.id,g])),children=new Map<string,MindNode[]>()
  for(const n of scene.nodes)if(n.kind==='mind'&&n.parentId!==null){const kids=children.get(n.parentId)??[];kids.push(n);children.set(n.parentId,kids)}
  const states=new Map<string,Visibility>()
  const todo=scene.nodes.filter(n=>n.kind!=='mind'||n.parentId===null).map(n=>({n,hidden:false,fold:undefined as FoldLink|undefined,group:n.groupId}))
  while(todo.length){
    const {n,hidden,fold,group}=todo.pop()!,h=hidden||!!n.hidden||!!groupMap.get(group??'')?.hidden
    states.set(n.id,{hidden:h,fold})
    const link=n.kind==='mind'&&n.collapsed?{id:n.id,parent:fold}:fold
    for(const kid of children.get(n.id)??[])todo.push({n:kid,hidden:h,fold:link,group})
  }
  return {states,groupMap}
}
export function buildBoardSearchIndex(scene:NavigationScene,cache:SearchCache=new Map()){
  const {states,groupMap}=navigationVisibility(scene),rows:SearchRow[]=[],seen=new Set<string>()
  let normalizedCount=0
  const add=(kind:SearchRow['kind'],id:string,text:string,state:Visibility)=>{
    if(!text.trim())return
    const key=(kind==='edge'?'edge:':'node:')+id
    seen.add(key)
    let value=cache.get(key)
    if(!value||value.text!==text){value={text,normalized:normal(text)};cache.set(key,value);normalizedCount++}
    rows.push({key,id,kind,type:labels[kind],text,normalized:value.normalized,hidden:state.hidden,folded:!!state.fold})
  }
  for(const n of [...scene.nodes].sort(sort))if(n.kind==='text'||n.kind==='note'||n.kind==='mind')add(n.kind,n.id,n.text,states.get(n.id)??{hidden:true})
  for(const e of [...scene.edges].sort(sort)){
    const endpoints=edgeNodeIds(e).map(id=>states.get(id))
    add('edge',e.id,e.label,{hidden:!!e.hidden||!!groupMap.get(e.groupId??'')?.hidden||endpoints.some(s=>!s||s.hidden),fold:endpoints.find(s=>s?.fold)?.fold})
  }
  for(const key of cache.keys())if(!seen.has(key))cache.delete(key)
  return {rows,states,normalizedCount}
}
export type SearchIndex=ReturnType<typeof buildBoardSearchIndex>
export function searchBoard(index:SearchIndex,query:string):SearchHit[]{
  const needle=normal(query.trim());if(!needle)return []
  const out:SearchHit[]=[]
  for(const row of index.rows){
    const at=row.normalized.indexOf(needle)
    if(at<0)continue
    // Normalization may change source code-unit offsets; use a short original
    // context rather than rendering normalized text as the user's actual note.
    const from=Math.max(0,Math.min(row.text.length,at)-24),to=Math.min(row.text.length,Math.max(at+needle.length+50,from+74))
    const summary=(from?'…':'')+row.text.slice(from,to).replace(/\s+/g,' ')+(to<row.text.length?'…':'')
    out.push({...row,summary})
  }
  return out
}
export type RevealProjection={nodes:CanvasNode[];edges:CanvasEdge[];treeLines:ReturnType<typeof mindTreeLines>;foldedIds:Set<string>}
export function projectSearchReveal(scene:NavigationScene,index:SearchIndex,hit:SearchHit):RevealProjection|null{
  if(hit.hidden||!hit.folded)return null
  const line=hit.kind==='edge'?scene.edges.find(e=>e.id===hit.id):undefined
  const ids=hit.kind==='edge'?(line?edgeNodeIds(line):[]):[hit.id]
  const open=new Set<string>()
  for(const id of ids){
    let link=index.states.get(id)?.fold
    while(link){open.add(link.id);link=link.parent}
  }
  if(!open.size)return null
  const projected=mindPreviewReveal(scene.nodes,open),vis=sceneVisibility(projected,scene.edges,scene.groups)
  return {nodes:projected.filter(n=>vis.visibleNodeIds.has(n.id)),edges:scene.edges.filter(e=>vis.visibleEdgeIds.has(e.id)),
    treeLines:mindTreeLines(projected).filter(t=>vis.visibleNodeIds.has(t.id.slice(5))),foldedIds:open}
}
export function searchBounds(scene:Pick<NavigationScene,'nodes'|'edges'>,hit:SearchHit):WorldBounds|null{
  if(hit.kind!=='edge'){const n=scene.nodes.find(n=>n.id===hit.id);return n?worldBox(n):null}
  const e=scene.edges.find(e=>e.id===hit.id),g=e&&edgeGeometry(e,scene.nodes);return g?g.bounds:null
}

export const miniSize={width:240,height:148}
type Mark={key:string;d:string;fill?:string;stroke:string;matrix?:string;opacity?:number;width?:number}
export type MinimapModel={domain:WorldBounds;worldMatrix:string;scale:number;marks:Mark[];empty:boolean}
const emptyBounds=()=>({left:Infinity,top:Infinity,right:-Infinity,bottom:-Infinity})
function grow(b:WorldBounds,c:WorldBounds){b.left=Math.min(b.left,c.left);b.top=Math.min(b.top,c.top);b.right=Math.max(b.right,c.right);b.bottom=Math.max(b.bottom,c.bottom)}
const rect=(x:number,y:number,w:number,h:number)=>'M '+x+' '+y+' h '+w+' v '+h+' h '+(-w)+' Z'
const fmt=(p:Point)=>p.x+' '+p.y
const matrix=(n:CanvasNode)=>'matrix('+nodeMatrix(n).join(' ')+')'
function miniStroke(n:Extract<CanvasNode,{kind:'stroke'}>){
  // Disconnected paths stay disconnected. Bound both subpaths and samples:
  // the minimap is a schematic, never a second full stroke renderer.
  const step=Math.max(1,Math.ceil(n.paths.length/96)),d:string[]=[]
  for(let i=0;i<n.paths.length;i+=step){
    const part=n.paths[i],stride=Math.max(1,Math.ceil(part.length/Math.max(2,Math.floor(128/Math.ceil(n.paths.length/step)))))
    const ps:Point[]=[]
    for(let j=0;j<part.length;j+=stride)ps.push(localToWorld(n,part[j]))
    if((part.length-1)%stride)ps.push(localToWorld(n,part.at(-1)!))
    if(ps.length)d.push('M '+ps.map(fmt).join(' L ')+(ps.length===1?' L '+fmt(ps[0]):''))
  }
  return d.join(' ')
}
/** A content-fixed finite domain: finite anchor frames determine the bounds
 * even for extended line/ray, no image access and never camera-dependent.
 * World layer is independent from the viewport rect updated on pan/zoom. */
export function buildMinimap(scene:NavigationScene):MinimapModel{
  const vis=sceneVisibility(scene.nodes,scene.edges,scene.groups),nodes=scene.nodes.filter(n=>vis.visibleNodeIds.has(n.id)).sort(sort),
    edges=scene.edges.filter(e=>vis.visibleEdgeIds.has(e.id)).sort(sort),box=emptyBounds(),marks:Mark[]=[]
  for(const n of nodes){
    if(n.kind==='stroke'){for(const part of n.paths)for(const q of part){const p=localToWorld(n,q),r=inkRadius(n.brush,q.p);grow(box,{left:p.x-r,top:p.y-r,right:p.x+r,bottom:p.y+r})}}
    else grow(box,worldBox(n))
  }
  const edgesGeo=edges.flatMap(e=>{const g=edgeGeometry(e,vis.nodeMap);return g?[{e,g}]:[]})
  for(const {g} of edgesGeo)grow(box,g.bounds)
  const empty=!Number.isFinite(box.left),cx=empty?0:box.left/2+box.right/2,cy=empty?0:box.top/2+box.bottom/2
  let w=empty?1100:Math.max(520,(box.right-box.left)*1.20+60),h=empty?700:Math.max(340,(box.bottom-box.top)*1.20+60)
  const ratio=miniSize.width/miniSize.height
  if(w/h<ratio)w=h*ratio;else h=w/ratio
  const domain={left:cx-w/2,top:cy-h/2,right:cx+w/2,bottom:cy+h/2},scale=miniSize.width/w
  for(const {e,g} of edgesGeo)marks.push({key:'edge:'+e.id,d:g.d,stroke:e.stroke,opacity:Math.max(.2,e.opacity??1),width:.7})
  for(const line of mindTreeLines(scene.nodes))if(vis.visibleNodeIds.has(line.id.slice(5)))marks.push({key:line.id,d:treeCurve(line.from,line.to),stroke:line.stroke,opacity:.75,width:.8})
  for(const n of nodes){
    let d:string,fill:string|undefined,stroke:string,width=.65,m:string|undefined,opacity=.85
    const tiny=Math.max(n.width,n.height)*scale<1.3,center=localToWorld(n,{x:n.width/2,y:n.height/2})
    if(n.kind==='geometry'){d=geometryPath(n,domain);stroke=n.stroke;width=.85}
    else if(n.kind==='stroke'){d=miniStroke(n);stroke=n.brush.color;width=1;opacity=Math.max(.25,n.brush.opacity)}
    else{
      if(tiny){const size=1.6/scale;d=rect(center.x-size/2,center.y-size/2,size,size)}
      else{d=n.kind==='mind'&&customMindAppearance(n)?outlinePath(outlineShape(n),n.width,n.height):n.kind==='shape'?outlinePath(n.shape,n.width,n.height):rect(0,0,n.width,n.height);m=matrix(n)}
      switch(n.kind){
        case 'mind':stroke=n.stroke??n.color;fill=n.fillEnabled===false?'none':n.fill;break
        case 'shape':stroke=n.stroke==='transparent'?'#64748b':n.stroke;fill=n.fill==='transparent'?'none':n.fill;break
        case 'text':stroke=n.color;fill=n.showBackground?n.backgroundColor??'#ffffff':'none';break
        case 'note':stroke='#947d4f';fill=n.fill;break
        case 'image':stroke='#6488a8';fill='#b8cddf';break
      }
    }
    if(d)marks.push({key:'node:'+n.id,d,stroke,fill,matrix:m,width,opacity})
  }
  return {domain,scale,worldMatrix:'matrix('+scale+' 0 0 '+scale+' '+(-domain.left*scale)+' '+(-domain.top*scale)+')',marks,empty}
}
export function minimapViewport(model:MinimapModel,view:CanvasView,size:Size){
  const area=visibleBounds(view,size)
  if(!area)return null
  return {x:(area.left-model.domain.left)*model.scale,y:(area.top-model.domain.top)*model.scale,width:(area.right-area.left)*model.scale,height:(area.bottom-area.top)*model.scale}
}
export function minimapPoint(model:MinimapModel,p:Point):Point{
  return {x:model.domain.left+p.x/model.scale,y:model.domain.top+p.y/model.scale}
}
