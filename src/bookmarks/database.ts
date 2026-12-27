import Dexie, {liveQuery, type Table} from 'dexie'
import {DEFAULT_PREFERENCES, type Bookmark,type BookmarkImage,type Folder,type Tag,type BookmarkPreferences,type BookmarkSnapshot} from './model'

const NAME='orbit.bookmarks', VERSION=10
let stale=false, blocked=false
const readers=new Set<(e:Error)=>void>()
function versionError() { return new Error('收藏库版本已变化，请刷新到最新页面，不要清除站点数据。') }
function blockedError() {return new Error('旧标签页阻止打开收藏库，请关闭旧页后重试。')}
const factory=Dexie.dependencies.indexedDB
const database=new Dexie(NAME,{autoOpen:false,indexedDB:factory&&{
  open(name:string,version?:number) {
    if(name!==NAME||version!==VERSION||stale) {stale=true; throw versionError()}
    return factory.open(name,version)
  },
  ...(typeof factory.databases==='function'?{databases:()=>factory.databases()}:{}),
}})
database.version(1).stores({
  bookmarks:'id,&canonicalUrl,folderId,*tagIds,deletedAt,pinnedOrder,visitedAt,iconId,coverId',
  folders:'id,parentId',tags:'id,&key',imageBlobs:'id,ownerId',settings:'key',
})
database.on('blocked',()=>{blocked=true;for(const f of readers)f(blockedError())})
database.on('ready',()=>{blocked=false},true)
database.on('versionchange',()=>{stale=true;database.close();for(const f of readers)f(versionError())})
async function open() {
  if(stale)throw versionError();if(blocked)throw blockedError()
  if(!database.isOpen()) {
    let rejecter:((e:Error)=>void)|undefined
    try {await Promise.race([database.open(),new Promise<never>((_,reject)=>{rejecter=reject; readers.add(reject)})])}
    finally{if(rejecter)readers.delete(rejecter)}
  }
  if(stale||database.backendDB().version!==VERSION)throw versionError()
}
export interface ImportTables {
  bookmarks:Table<Bookmark,string>; folders:Table<Folder,string>; tags:Table<Tag,string>; imageBlobs:Table<BookmarkImage,string>
}
export const rows: ImportTables={
  bookmarks:database.table('bookmarks'),folders:database.table('folders'),tags:database.table('tags'),imageBlobs:database.table('imageBlobs'),
}
interface Meta {key:'state';generation:number; preferences:BookmarkPreferences}
const settings:Table<Meta,string>=database.table('settings')
export async function getState():Promise<Meta> {
  const state=await settings.get('state')
  const saved=state?.preferences
  return {key:'state',generation:state?.generation??0,preferences:{
    ...DEFAULT_PREFERENCES,recordVisits:saved?.recordVisits!==false,autoIcons:saved?.autoIcons===true,
    view:saved?.view==='list'||saved?.view==='navigation'?saved.view:'cards',quickCollapsed:saved?.quickCollapsed===true,directoryCollapsed:saved?.directoryCollapsed===true,
  }}
}
export async function bump(){const state=await getState();await settings.put({...state,generation:state.generation+1})}
export async function writePrefs(patch:Partial<BookmarkPreferences>) {
  const state=await getState(),p=state.preferences
  if(patch.view==='list'||patch.view==='cards'||patch.view==='navigation')p.view=patch.view
  for(const key of ['recordVisits','autoIcons','quickCollapsed','directoryCollapsed'] as const)
    if(typeof patch[key]==='boolean')p[key]=patch[key]
  await settings.put(state)
}
export function conflict() {return new Error('内容已在其他页面变更，请查看最新记录后重试。')}
export async function tx<T>(mode:'r'|'rw',fn:()=>Promise<T>,images=true):Promise<T> {
  await open()
  const tables:Table[]=[settings,rows.bookmarks,rows.folders,rows.tags]
  if(images)tables.push(rows.imageBlobs)
  try{return await database.transaction(mode,tables,async()=>{
    if(stale||database.backendDB().version!==VERSION)throw versionError()
    return fn()
  })}catch(error) {
    const e=error as {name?:string;inner?:{name?:string}}
    if(e?.name==='QuotaExceededError'||e?.inner?.name==='QuotaExceededError')
      throw new Error('本地存储空间不足，本次操作未保存，原有收藏保持不变。')
    throw error
  }
}
async function snapshot():Promise<BookmarkSnapshot>{
  const [bookmarks,folders,tags,state]=await Promise.all([
    rows.bookmarks.toArray(),rows.folders.toArray(),rows.tags.toArray(),getState(),
  ])
  return {bookmarks,folders:folders.sort((a,b)=>a.order-b.order||a.id.localeCompare(b.id)),tags,preferences:state.preferences,generation:state.generation}
}
export function readSnapshot() {return tx('r',snapshot,false)}
export function subscribeSnapshot(next:(s:BookmarkSnapshot)=>void,error:(e:Error)=>void) {
  let active=true,sub:{unsubscribe():void}|undefined
  void open().then(()=>{
    if(!active)return
    sub=liveQuery(()=>database.transaction('r',[settings,rows.bookmarks,rows.folders,rows.tags],snapshot)).subscribe({
      next:s=>{if(active)next(s)},error:e=>{if(active)error(e as Error)},
    })
  }).catch(e=>{if(active)error(e)})
  return ()=>{active=false;sub?.unsubscribe()}
}
export function readExportSnapshot(withImages:boolean) {
  return tx('r',async()=>{
    const s=await snapshot();s.bookmarks=s.bookmarks.filter(b=>b.deletedAt===null).map(b=>
      b.selectedCover?{...b,coverId:b.selectedCover.id??undefined}:b)
    const images:BookmarkImage[]=[]
    if(withImages){
      const imageRefs=s.bookmarks.flatMap(b=>(['icon','cover'] as const).flatMap(kind=>{
        if(kind==='icon'&&b.iconSource==='auto')return [] // Never load remote-derived cache into a custom-image export.
        const id=kind==='icon'?b.iconId:b.coverId;return id?[{id,owner:kind==='cover'&&b.selectedCover?b.selectedCover.owner:b.id,kind}]:[]
      }))
      const unique=new Map<string,(typeof imageRefs)[number]>(),uses=new Map<string,number>()
      for(const r of imageRefs){
        const old=unique.get(r.id)
        if(old&&(old.owner!==r.owner||old.kind!==r.kind))throw Error('收藏图片引用不一致，未导出。')
        unique.set(r.id,r);uses.set(r.id,(uses.get(r.id)??0)+1)
      }
      const refs=[...unique.values()]
      let total=0
      for(let i=0;i<refs.length;i+=8){
        const part=refs.slice(i,i+8), batch=await rows.imageBlobs.bulkGet(part.map(r=>r.id))
        for(let j=0;j<batch.length;j++){
          const image=batch[j],ref=part[j]
          if(!image||image.ownerId!==ref.owner||image.kind!==ref.kind||!(image.blob instanceof Blob))
            throw new Error('收藏图片引用无效，请取消含图选项或修复图片。')
          // JSON repeats per-bookmark pictures, even if the stored Blob is shared.
          total+=image.blob.size*uses.get(ref.id)!
          if(total>24*1024*1024)throw new Error('自定义图片超过 24 MiB，请取消含图选项后再导出。')
          images.push(image)
        }
      }
    }
    return {snapshot:s,images}
  },withImages)
}
export function runImport<T>(expectedGeneration:number,body:(db:ImportTables)=>Promise<T>) {
  return tx('rw',async()=>{
    if((await getState()).generation!==expectedGeneration)throw new Error('收藏库已变化，请刷新导入预览后再次确认。')
    const result=await body(rows);await bump();return result
  })
}
