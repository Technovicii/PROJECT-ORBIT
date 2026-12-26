import { CanvasError, normalizedTitle, validView, type CanvasView } from './model.ts'
import { checkedNode, type CanvasNode, type NodeKind, type CanvasImageMime } from './nodes.ts'
import { checkedEdge, validateGraph, type CanvasEdge } from './edges.ts'
import { checkedGroup, validateMembership, type CanvasGroup } from './groups.ts'
import { referencedImages, type SceneRows } from './sceneRemap.ts'

const MiB=1024**2
// A protocol budget, not a database/schema version or the Personal Library limit.
export const ARCHIVE_LIMITS=Object.freeze({archiveBytes:98*MiB,totalBytes:96*MiB,manifestBytes:128*1024,
  sceneBytes:12*MiB,assetBytes:20*MiB,assets:256,objects:10000,points:240000,pixels:32000000,
  totalPixels:128000000,depth:24,treeDepth:256,ratio:512})
export type ArchiveLimits={ -readonly [K in keyof typeof ARCHIVE_LIMITS]:number }
export interface ArchiveOptions {signal?:AbortSignal;onProgress?:(phase:string,done:number,total:number)=>void;limits?:Partial<ArchiveLimits>}
export function requireArchive(test:unknown,message:string):asserts test {if(!test)throw new CanvasError(message)}
export function effectiveLimits(tighten?:Partial<ArchiveLimits>):ArchiveLimits{
  const limits={...ARCHIVE_LIMITS}
  for(const k of Object.keys(tighten??{}) as (keyof ArchiveLimits)[]){
    const value=tighten![k]
    requireArchive(Object.hasOwn(limits,k)&&Number.isSafeInteger(value)&&value!>0&&value!<=limits[k],'工程文件限额配置无效。')
    ;(limits as ArchiveLimits)[k]=value!
  }
  return limits
}
export const archiveFormat='PROJECT-ORBIT/CANVAS'
export const sceneBoard='scene'
export const imagePath=(id:string)=>'assets/'+id
export const fields=(value:unknown,required:string[],optional:string[]=[]):value is Record<string,unknown>=>{
  if(value===null||typeof value!=='object'||Array.isArray(value)||Object.getPrototypeOf(value)!==Object.prototype)return false
  const allowed=new Set([...required,...optional])
  return required.every(k=>Object.hasOwn(value,k))&&Object.keys(value).every(k=>allowed.has(k))
}
export function boundedJSON(blob:Blob,depth:number):Promise<unknown>{
  return blob.arrayBuffer().then(buf=>{
    let text:string
    try{text=new TextDecoder('utf-8',{fatal:true}).decode(buf)}catch{throw new CanvasError('工程文件不是有效 UTF-8。')}
    let level=0,inString=false,escape=false
    for(let i=0;i<text.length;i++){const c=text.charCodeAt(i)
      if(inString){if(escape)escape=false;else if(c===92)escape=true;else if(c===34)inString=false}
      else if(c===34)inString=true
      else if(c===123||c===91){if(++level>depth)throw new CanvasError('工程 JSON 嵌套深度超限。')}
      else if(c===125||c===93)level--
    }
    try{return JSON.parse(text)}catch{throw new CanvasError('工程文件包含损坏的 JSON。')}
  })
}
const integer=(n:unknown,limit:number,minimum=0):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=minimum&&n<=limit
const hash=(v:unknown)=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v)
const id=(v:unknown,prefix:string)=>typeof v==='string'&&v.length===7&&v[0]===prefix&&/^[0-9]{6}$/.test(v.slice(1))
export interface AssetDescriptor {id:string;path:string;bytes:number;sha256:string;mime:CanvasImageMime;width:number;height:number}
export interface FileManifest {
  format:typeof archiveFormat;formatVersion:1|2;title:string;counts:{nodes:number;edges:number;groups:number;assets:number};
  scene:{path:'scene.json';bytes:number;sha256:string};assets:AssetDescriptor[]
}
export function checkManifest(value:unknown,l:ArchiveLimits):FileManifest{
  requireArchive(fields(value,['format','formatVersion','title','counts','scene','assets'])&&value.format===archiveFormat,'不是支持的 ORBIT 画布工程清单。')
  requireArchive(value.formatVersion===1||value.formatVersion===2,'不支持此工程文件版本，请使用兼容的应用版本。')
  requireArchive(typeof value.title==='string'&&normalizedTitle(value.title)===value.title,'工程画布名称无效。')
  const c=value.counts,s=value.scene
  requireArchive(fields(c,['nodes','edges','groups','assets'])&&integer(c.nodes,l.objects)&&integer(c.edges,l.objects)&&integer(c.groups,l.objects)
    &&c.nodes+c.edges+c.groups<=l.objects&&integer(c.assets,l.assets),'工程对象或资源数量超过限额。')
  requireArchive(fields(s,['path','bytes','sha256'])&&s.path==='scene.json'&&integer(s.bytes,l.sceneBytes,1)&&hash(s.sha256),'工程场景大小或摘要无效。')
  requireArchive(Array.isArray(value.assets)&&value.assets.length===c.assets,'工程资源清单数量不一致。')
  let bytes=s.bytes,pixels=0
  const seen=new Set()
  for(const a of value.assets){
    requireArchive(fields(a,['id','path','bytes','sha256','mime','width','height'])&&id(a.id,'a')&&a.path===imagePath(a.id as string)&&!seen.has(a.id)
      &&integer(a.bytes,l.assetBytes,1)&&hash(a.sha256)&&typeof a.mime==='string'&&['image/png','image/jpeg','image/webp'].includes(a.mime)
      &&integer(a.width,l.pixels,1)&&integer(a.height,l.pixels,1)&&a.width*a.height<=l.pixels,'工程图片条目无效、重复或超限。')
    seen.add(a.id);bytes+=a.bytes;pixels+=a.width*a.height
    requireArchive(bytes<=l.totalBytes&&pixels<=l.totalPixels,'工程解包字节数或图片总像素超过限额。')
  }
  return value as unknown as FileManifest
}
const spec:Record<NodeKind,string[]>={
  text:['text','fontSize','bold','color','align'],note:['text','fontSize','fill','align'],
  shape:['shape','fill','stroke','strokeWidth','text'],image:['assetId','alt'],
  mind:['parentId','order','collapsed','text','fontSize','color','fill','align'],stroke:['brush','paths'],
  geometry:['geometryKind','points','stroke','strokeWidth','opacity']
}
const member=['groupId','hidden','locked','displayName']
const v2GroupFields=['rotation','flipX','flipY','pivotX','pivotY']
const v2Fields:Partial<Record<NodeKind,string[]>>={
  text:['showBorder','showBackground','borderColor','borderWidth','borderOpacity','backgroundColor','backgroundOpacity','textOpacity'],
  note:['fillOpacity'],shape:['fillOpacity','strokeOpacity'],stroke:['basePaths'],
  mind:['mindShape','fillEnabled','fillOpacity','stroke','strokeWidth','strokeOpacity','textOpacity'],
}
const v2EdgeFields=['opacity']
const v2NodeFields=(kind:NodeKind)=>['rotation','flipX','flipY',...(v2Fields[kind]??[])]
// Do not silently emit a lossy v1 archive when a node carries a v2 feature.
export function sceneVersion(rows:SceneRows):1|2{
  return rows.nodes.some(n=>n.kind==='geometry'||v2NodeFields(n.kind).some(k=>Object.hasOwn(n,k)))||
    rows.groups.some(g=>v2GroupFields.some(k=>Object.hasOwn(g,k)))||rows.edges.some(e=>v2EdgeFields.some(k=>Object.hasOwn(e,k)))?2:1
}
const common=['id','kind','x','y','width','height','z']
const wireFields=(row:object,keys:string[])=>Object.fromEntries(keys.filter(k=>Object.hasOwn(row,k)).map(k=>[k,(row as Record<string,unknown>)[k]]))
const edgeFields=['id','from','to','path','arrow','dash','stroke','strokeWidth','label']
const groupFields=['id','name']
const endFields=(p:CanvasEdge['from'])=>p.kind==='node'?['kind','nodeId','anchor']:['kind','x','y']
export function encodeScene(rows:SceneRows,view:CanvasView){
  const version=sceneVersion(rows)
  // Never downgrade an unrecognized local record by projecting away fields.
  // Only internal identity/revision are excluded from the portable form.
  for(const n of rows.nodes)requireArchive(Object.hasOwn(spec,n.kind)&&fields(n,[...common,...spec[n.kind], 'boardId','revision'],[...member,...v2NodeFields(n.kind)]),'工程节点包含未知对象或属性，无法无损保存。')
  for(const e of rows.edges)requireArchive(fields(e,[...edgeFields,'boardId','revision'],[...member,'z',...v2EdgeFields])&&
    fields(e.from,endFields(e.from))&&fields(e.to,endFields(e.to)),'连线包含未知属性，无法无损保存。')
  for(const g of rows.groups)requireArchive(fields(g,[...groupFields,'boardId','revision'],['locked','hidden',...v2GroupFields]),'组包含未知属性，无法无损保存。')
  return {view:{cx:view.cx,cy:view.cy,scale:view.scale},
    nodes:rows.nodes.map(n=>wireFields(n,[...common,...spec[n.kind],...member,...(version===2?v2NodeFields(n.kind):[])])),
    edges:rows.edges.map(e=>({...wireFields(e,[...edgeFields,...member,'z',...(version===2?v2EdgeFields:[])]),from:wireFields(e.from,endFields(e.from)),to:wireFields(e.to,endFields(e.to))})),
    groups:rows.groups.map(g=>wireFields(g,[...groupFields,'locked','hidden',...(version===2?v2GroupFields:[])]))}
}
function endpoint(v:unknown){
  return fields(v,['kind','nodeId','anchor'])?v.kind==='node'&&id(v.nodeId,'n'):fields(v,['kind','x','y'])&&v.kind==='point'
}
export function checkScene(value:unknown,m:FileManifest,l:ArchiveLimits){
  requireArchive(fields(value,['view','nodes','edges','groups'])&&fields(value.view,['cx','cy','scale'])&&validView(value.view),'工程场景视角无效。')
  const c=m.counts
  requireArchive(Array.isArray(value.nodes)&&value.nodes.length===c.nodes&&Array.isArray(value.edges)&&value.edges.length===c.edges&&Array.isArray(value.groups)&&value.groups.length===c.groups,'工程场景对象数量与清单不一致。')
  const base={boardId:sceneBoard,revision:'v1'}, seen=new Set<unknown>()
  const own=(v:unknown,p:string)=>{requireArchive(id(v,p)&&!seen.has(v),'场景对象编号无效或重复。');seen.add(v)}
  let points=0
  const nodes=value.nodes.map(n=>{
    requireArchive(n&&typeof n==='object'&&typeof n.kind==='string'&&Object.hasOwn(spec,n.kind)&&(m.formatVersion===2||n.kind!=='geometry')&&fields(n,[...common,...spec[n.kind as NodeKind]],m.formatVersion===2?[...member,...v2NodeFields(n.kind as NodeKind)]:member),'工程节点包含缺少或不支持的数据字段。')
    own(n.id,'n')
    const row=checkedNode({...n,...base} as CanvasNode,sceneBoard)
    if(row.kind==='stroke'){
      for(const part of row.paths)points+=part.length
      for(const part of row.basePaths??[])points+=part.length
    }
    if(row.kind==='geometry')points+=row.points.length
    requireArchive(points<=l.points,'工程几何与笔迹总点数超过限额。')
    return row
  })
  const edges=value.edges.map(e=>{
    requireArchive(fields(e,edgeFields,[...member,'z',...(m.formatVersion===2?v2EdgeFields:[])])&&endpoint(e.from)&&endpoint(e.to),'工程连线或端点字段无效。')
    own(e.id,'e');return checkedEdge({...e,...base} as CanvasEdge,sceneBoard)
  })
  const groups=value.groups.map(g=>{
    requireArchive(fields(g,groupFields,['hidden','locked',...(m.formatVersion===2?v2GroupFields:[])]),'工程编组字段无效。')
    own(g.id,'g');return checkedGroup({...g,...base} as CanvasGroup,sceneBoard)
  })
  const all=new Map(nodes.map(n=>[n.id,n]))
  validateGraph(all,edges,sceneBoard);validateMembership(nodes,edges,new Map(groups.map(g=>[g.id,g])))
  const depths=new Map<string,number>()
  for(const n of nodes)if(n.kind==='mind'&&!depths.has(n.id)){
    const path:string[]=[];let p:CanvasNode|undefined=n
    while(p?.kind==='mind'&&!depths.has(p.id)){
      path.push(p.id);requireArchive(path.length<=l.treeDepth,'工程导图层级超过限额。')
      p=p.parentId===null?undefined:all.get(p.parentId)
    }
    let depth=p?depths.get(p.id)!:0
    while(path.length){requireArchive(++depth<=l.treeDepth,'工程导图层级超过限额。');depths.set(path.pop()!,depth)}
  }
  const refs=new Set(referencedImages({nodes,edges,groups}))
  requireArchive(refs.size===m.assets.length&&m.assets.every(a=>refs.has(a.id)),'图片引用缺失或包含未引用的资源。')
  return {nodes,edges,groups,view:value.view}
}
