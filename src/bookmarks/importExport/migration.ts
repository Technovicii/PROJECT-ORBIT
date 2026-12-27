import Dexie from 'dexie'
import {normalizeUrl,normalizeName,nameKey,entityId,effectiveCoverId,type BookmarkSnapshot,type Bookmark,type Folder,type Tag,type BookmarkImage} from '../model'
import {readExportSnapshot,runImport} from '../database'
import {TRANSFER,escapeHtml,type ImportSource,type SourceLink,type SourceFolder,type Picture} from './format'
import {cleanRaster} from '../siteResources/images'

export interface Decision {title:string;kind:'new'|'duplicateFile'|'duplicateLibrary'|'trash'|'invalid';reason:string}
type Accepted={source:SourceLink;normalized:ReturnType<typeof normalizeUrl>}
export interface Preview {decisions:Decision[];accepted:Accepted[];generation:number;target:string|null;source:ImportSource;paths:Map<string,string>;counts:Record<Decision['kind'],number>}
function* buildPreview(source:ImportSource,s:BookmarkSnapshot,target:string|null):Generator<number,Preview> {
  const paths=new Map<string,string>(), folders=new Map(source.folders.map(x=>[x.key,x])), old=new Map(s.folders.map(f=>[f.id,f]))
  let depth=0
  for(let id=target;id!==null;){const f=old.get(id);if(!f||++depth>TRANSFER.depth)throw Error('目标文件夹已失效');id=f.parentId}
  let processed=0
  for(const f of folders.values()){
    if(++processed%200===0)yield processed-1
    let at:SourceFolder|undefined=f;const parts:string[]=[]
    while(at){parts.unshift(normalizeName(at.name));if(parts.length+depth>TRANSFER.depth)throw Error('导入后文件夹超过 32 层，请选择较浅层级');at=at.parent===null?undefined:folders.get(at.parent)}
    paths.set(f.key,parts.join(' / '))
  }
  const index=new Map(s.bookmarks.map(b=>[b.canonicalUrl,b])),seen=new Set<string>(), decisions:Decision[]=source.invalid.map(x=>({...x,kind:'invalid'})),accepted:Accepted[]=[]
  for(const row of source.links){
    if(++processed%200===0)yield processed-1
    const title=row.title||row.url
    try{
      if(row.tags.some(x=>!normalizeName(x)))throw Error('标签无效')
      const n=normalizeUrl(row.url),existing=index.get(n.canonicalUrl)
      if(seen.has(n.canonicalUrl))decisions.push({title,kind:'duplicateFile',reason:'文件内重复'})
      else if(existing)decisions.push({title,kind:existing.deletedAt===null?'duplicateLibrary':'trash',reason:existing.deletedAt===null?'收藏库已有':'回收站已有，请单独恢复'})
      else{accepted.push({source:row,normalized:n});decisions.push({title,kind:'new',reason:'新增'})}
      seen.add(n.canonicalUrl)
    }catch(e){decisions.push({title,kind:'invalid',reason:(e as Error).message})}
  }
  const counts={new:0,duplicateFile:0,duplicateLibrary:0,trash:0,invalid:0}
  for(const d of decisions)counts[d.kind]++
  return {decisions,accepted,generation:s.generation,target,source,paths,counts}
}
export function previewImport(source:ImportSource,s:BookmarkSnapshot,target:string|null):Preview {
  const iterator=buildPreview(source,s,target)
  for(;;){const r=iterator.next();if(r.done)return r.value}
}
export async function previewImportAsync(source:ImportSource,s:BookmarkSnapshot,target:string|null,signal:AbortSignal,onProgress?:(done:number,total:number)=>void):Promise<Preview>{
  const iterator=buildPreview(source,s,target)
  for(;;){signal.throwIfAborted();const r=iterator.next();if(r.done)return r.value
    onProgress?.(r.value as number,source.folders.length+source.links.length)
    await new Promise(resolve=>setTimeout(resolve,0))}
}
function fromPicture(p:Picture) {
  const binary=atob(p.data),a=Uint8Array.from(binary,c=>c.charCodeAt(0))
  return new Blob([a],{type:'image/png'})
}
export async function commitImport(p:Preview,s:BookmarkSnapshot,signal:AbortSignal,onProgress?:(stage:'prepare'|'write',done:number,total:number)=>void) {
  signal.throwIfAborted()
  if(s.generation!==p.generation)throw Error('收藏库已变化，请刷新预览后再确认')
  const folderIds=new Map<string,string>(),existingFolders=new Map<string,string>(), folderOrders=new Map<string|null,number>()
  const pathKey=(parent:string|null,name:string)=>JSON.stringify([parent,nameKey(name)])
  for(const f of s.folders){existingFolders.set(pathKey(f.parentId,f.name),f.id);folderOrders.set(f.parentId,Math.max(folderOrders.get(f.parentId)??0,f.order+1))}
  const additions:Folder[]=[],folders=new Map(p.source.folders.map(f=>[f.key,f]))
  const resolve=(f:SourceFolder):string=>{
    const got=folderIds.get(f.key);if(got)return got
    const parentId=f.parent===null?p.target:resolve(folders.get(f.parent)!),name=normalizeName(f.name),key=pathKey(parentId,name)
    let id=existingFolders.get(key)
    if(!id){id=entityId();existingFolders.set(key,id);const order=folderOrders.get(parentId)??0;folderOrders.set(parentId,order+1)
      additions.push({id,name,parentId,order,revision:entityId()})}
    folderIds.set(f.key,id);return id
  }
  for(const f of p.source.folders)resolve(f)
  const tagMap=new Map(s.tags.map(t=>[t.key,t.id])),newTags:Tag[]=[],records:Bookmark[]=[],images:BookmarkImage[]=[]
  const now=Date.now(), pins:{b:Bookmark;rank:number}[]=[]
  onProgress?.('prepare',0,p.accepted.length)
  for(const {source,normalized} of p.accepted){
    if(records.length&&records.length%256===0){onProgress?.('prepare',records.length,p.accepted.length);await new Promise(resolve=>setTimeout(resolve,0))}
    signal.throwIfAborted()
    const tagIds:string[]=[]
    for(const raw of source.tags){const name=normalizeName(raw),key=nameKey(name);let id=tagMap.get(key)
      if(!id){id=entityId();tagMap.set(key,id);newTags.push({id,key,name,revision:entityId()})}
      if(!tagIds.includes(id))tagIds.push(id)
    }
    const b:Bookmark={...normalized,id:entityId(),title:source.title.trim()||normalized.host,note:source.note,tagIds,folderId:source.folder===null?p.target:folderIds.get(source.folder)!,revision:entityId(),createdAt:source.createdAt??now,updatedAt:source.updatedAt??source.createdAt??now,pinnedOrder:null,visitedAt:null,deletedAt:null}
    records.push(b);if(source.pin!==undefined)pins.push({b,rank:source.pin})
    for(const kind of ['icon','cover'] as const){const pic=source[kind];if(!pic)continue
      const blob=await cleanRaster(fromPicture(pic),kind);signal.throwIfAborted();const id=entityId()
      images.push({id,ownerId:b.id,kind,blob});if(kind==='icon'){b.iconId=id;b.iconSource='custom'}else b.coverId=id
    }
  }
  let next=0;for(const b of s.bookmarks)if(b.pinnedOrder!==null)next=Math.max(next,b.pinnedOrder+1)
  pins.sort((a,b)=>a.rank-b.rank).forEach(({b})=>{b.pinnedOrder=next++})
  signal.throwIfAborted()
  let stopTransaction:(()=>void)|undefined
  onProgress?.('write',0,records.length)
  try {await runImport(p.generation,async db=>{
    signal.throwIfAborted()
    const tx=Dexie.currentTransaction
    stopTransaction=()=>{if(tx?.active)tx.abort()};signal.addEventListener('abort',stopTransaction,{once:true})
    if(additions.length)await db.folders.bulkAdd(additions)
    if(newTags.length)await db.tags.bulkAdd(newTags)
    if(images.length)await db.imageBlobs.bulkAdd(images)
    for(let i=0;i<records.length;i+=256){signal.throwIfAborted();await db.bookmarks.bulkAdd(records.slice(i,i+256));onProgress?.('write',Math.min(records.length,i+256),records.length)}
    signal.throwIfAborted()
  })}finally{if(stopTransaction)signal.removeEventListener('abort',stopTransaction)}
  return {inserted:records.length,skipped:p.decisions.length-records.length,folders:additions.length,first:records[0]?.id??null,items:records.map(({id,revision})=>({id,revision}))}
}
export async function makeExport(format:'html'|'json',images:boolean,signal:AbortSignal){
  const {snapshot:s,images:bitmaps}=await readExportSnapshot(format==='json'&&images)
  signal.throwIfAborted()
  if(s.bookmarks.length+s.folders.length>TRANSFER.nodes)throw Error('超过单个迁移文件 10000 项上限')
  // The exported HTML may be opened outside ORBIT. Do not turn a damaged database
  // row into a runnable link, or silently drop orphan folders during traversal.
  const knownFolders=new Map(s.folders.map(f=>[f.id,f])),knownTags=new Set(s.tags.map(t=>t.id))
  for(const f of s.folders){
    let at:Folder|undefined=f,depth=0
    while(at){if(++depth>TRANSFER.depth)throw Error('当前目录关系异常，未导出文件')
      if(at.parentId===null)break;at=knownFolders.get(at.parentId);if(!at)throw Error('当前目录引用无效，未导出文件')}
  }
  for(const b of s.bookmarks){
    if(normalizeUrl(b.canonicalUrl).canonicalUrl!==b.canonicalUrl||b.folderId!==null&&!knownFolders.has(b.folderId)||b.tagIds.some(id=>!knownTags.has(id)))throw Error('收藏网址或归属无效，未导出文件')
  }
  const tags=new Map(s.tags.map(x=>[x.id,x.name])),byFolder=new Map<string|null,Folder[]>(),byLink=new Map<string|null,Bookmark[]>()
  const groups=<T,>(map:Map<string|null,T[]>,id:string|null,value:T)=>{const a=map.get(id);if(a)a.push(value);else map.set(id,[value])}
  s.folders.forEach(f=>groups(byFolder,f.parentId,f));s.bookmarks.forEach(b=>groups(byLink,b.folderId,b))
  let blob:Blob
  if(format==='html'){
    const parts=['<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">\n<TITLE>ORBIT Bookmarks</TITLE>\n<H1>ORBIT 收藏</H1>\n']
    const walk=(id:string|null,depth:number)=>{
      if(depth>TRANSFER.depth)throw Error('目录层级异常')
      parts.push('<DL><p>\n')
      for(const f of byFolder.get(id)??[]){parts.push('<DT><H3>'+escapeHtml(f.name)+'</H3>\n');walk(f.id,depth+1)}
      for(const b of byLink.get(id)??[])parts.push('<DT><A HREF="'+escapeHtml(b.canonicalUrl)+'" ADD_DATE="'+Math.floor(b.createdAt/1000)+'">'+escapeHtml(b.title)+'</A>\n')
      parts.push('</DL><p>\n')
    }
    walk(null,0);blob=new Blob(parts,{type:'text/html;charset=utf-8'})
  }else{
    // A merged record can borrow another bookmark's immutable cover. The JSON
    // embeds pixels per logical reference, not per physical IndexedDB row.
    const sizes=new Map(bitmaps.map(im=>[im.id,im.blob.size]))
    let logicalBytes=0
    for(const b of s.bookmarks){
      const cover=effectiveCoverId(b)
      logicalBytes+=(cover?sizes.get(cover)??0:0)+(b.iconId&&b.iconSource!=='auto'?sizes.get(b.iconId)??0:0)
      if(logicalBytes>TRANSFER.imageTotal)throw Error('图片超过 12 MiB，请取消含图选项')
    }
    const picMap=new Map<string,Picture>();let bytes=0
    for(const im of bitmaps){signal.throwIfAborted();if((bytes+=im.blob.size)>TRANSFER.imageTotal)throw Error('图片超过 12 MiB，请取消含图选项')
      const a=new Uint8Array(await im.blob.arrayBuffer());let raw=''
      for(let i=0;i<a.length;i+=8192)raw+=String.fromCharCode(...a.subarray(i,i+8192))
      picMap.set(im.id,{mime:'image/png',data:btoa(raw)})
    }
    const folders=s.folders.map(f=>({key:f.id,name:f.name,parent:f.parentId}))
    const bookmarks=s.bookmarks.map(b=>({folder:b.folderId,url:b.canonicalUrl,title:b.title,note:b.note,tags:b.tagIds.map(t=>tags.get(t)).filter(x=>x!==undefined),pin:b.pinnedOrder??undefined,createdAt:b.createdAt,updatedAt:b.updatedAt,icon:b.iconId&&b.iconSource!=='auto'?picMap.get(b.iconId):undefined,cover:picMap.get(effectiveCoverId(b)??'')}))
    blob=new Blob([JSON.stringify({format:'orbit.bookmarks',version:1,folders,bookmarks})],{type:'application/json'})
  }
  signal.throwIfAborted();if(blob.size>TRANSFER.bytes)throw Error('文件超过 24 MiB，请取消含图选项或减少迁移范围')
  return {blob,count:s.bookmarks.length,name:'ORBIT-网络收藏.'+format}
}
