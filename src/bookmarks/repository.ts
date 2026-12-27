import {replaceImage} from './ownedImages'
import {bump, conflict, getState, rows, tx, writePrefs} from './database'
import {requireFolder,resolveTags} from './foldersTags'
import {boundedText, DuplicateBookmarkError, entityId, LIMITS, normalizeUrl, type Bookmark,type BookmarkPreferences,
  type Draft,type LinkCheck} from './model'
export {readSnapshot,subscribeSnapshot,readExportSnapshot,runImport} from './database'
export {saveFolder,deleteFolder,moveFolderBefore,mergeTags,renameTag} from './foldersTags'

function expected(row:Bookmark|undefined,rev:string|undefined,deleted:boolean):Bookmark {
  if(!row || row.revision!==rev || (row.deletedAt!==null)!==deleted)throw conflict()
  return row
}
export function saveBookmark(draft:Draft,id?:string,expectedRevision?:string):Promise<Bookmark>{
  const url=normalizeUrl(draft.url)
  return tx('rw',async()=>{
    const old=id?expected(await rows.bookmarks.get(id),expectedRevision,false):undefined
    const dup=await rows.bookmarks.where('canonicalUrl').equals(url.canonicalUrl).first()
    if(dup&&dup.id!==id)throw new DuplicateBookmarkError(dup)
    const folderId=draft.folderId===undefined?old?.folderId??null:draft.folderId
    await requireFolder(folderId)
    const title=boundedText(draft.title??old?.title??'',LIMITS.title,'标题').trim()||url.host
    const note=boundedText(draft.note??old?.note??'',LIMITS.note,'备注')
    const tagIds=draft.tags!==undefined?await resolveTags(draft.tags,true):old?.tagIds??[]
    const now=Date.now()
    const b:Bookmark={...old,...url,id:old?.id??entityId(),title,folderId,tagIds,note,pinnedOrder:old?.pinnedOrder??null,
      deletedAt:null,visitedAt:old?.visitedAt??null,createdAt:old?.createdAt??now,updatedAt:now,revision:entityId()}
    if(old && old.folderId!==folderId)delete b.manualOrder
    if(old && old.canonicalUrl!==b.canonicalUrl){
      delete b.check;b.visitedAt=null
      if(b.iconSource==='auto'&&draft.icon===undefined)await replaceImage(b,'icon',null)
    }
    await replaceImage(b,'icon',draft.icon);await replaceImage(b,'cover',draft.cover)
    await rows.bookmarks.put(b);await bump();return b
  })
}
export function readImage(id:string):Promise<Blob|undefined>{return tx('r',async()=>(await rows.imageBlobs.get(id))?.blob)}
export function setPreferences(patch:Partial<BookmarkPreferences>){return tx('rw',()=>writePrefs(patch),false)}
export function recordVisit(id:string) {
  return tx('rw',async()=>{
    const [state,b]=await Promise.all([getState(),rows.bookmarks.get(id)])
    if(!state.preferences.recordVisits||!b||b.deletedAt!==null)return false
    await rows.bookmarks.update(id,{visitedAt:Date.now()});return true
  },false)
}
export function clearVisits() {
  return tx('rw',()=>rows.bookmarks.where('visitedAt').aboveOrEqual(0).modify({visitedAt:null}),false)
}
export function saveCheck(id:string,expectedCanonicalUrl:string,check:LinkCheck,expectedRevision?:string,signal?:AbortSignal) {
  return tx('rw',async()=>{
    const b=await rows.bookmarks.get(id)
    if(!b||b.deletedAt!==null||b.canonicalUrl!==expectedCanonicalUrl||(expectedRevision!==undefined&&b.revision!==expectedRevision))return false
    if(!['reachable','missing','restricted','unknown'].includes(check.status)||!Number.isSafeInteger(check.checkedAt)
      ||check.checkedAt<0||typeof check.reason!=='string'||check.reason.length>1000)throw new Error('无效的检查结果。')
    // Slower completion of an older request should never replace a newer result.
    if(b.check && b.check.checkedAt>check.checkedAt)return false
    signal?.throwIfAborted()
    await rows.bookmarks.update(id,{check:{status:check.status,checkedAt:check.checkedAt,reason:check.reason}});return true
  },false)
}
export function saveAutoIcon(id:string,expectedCanonicalUrl:string,blob:Blob,expectedRevision?:string,oneSite?:{signal:AbortSignal}) {
  return tx('rw',async()=>{
    const [state,b]=await Promise.all([getState(),rows.bookmarks.get(id)])
    if((!state.preferences.autoIcons&&!oneSite)||!b||b.deletedAt!==null||b.canonicalUrl!==expectedCanonicalUrl
      ||(b.iconId&&(!oneSite||b.iconSource!=='auto'))||(expectedRevision!==undefined&&b.revision!==expectedRevision))return false
    oneSite?.signal.throwIfAborted()
    if(oneSite)b.revision=entityId()
    await replaceImage(b,'icon',blob,'auto');oneSite?.signal.throwIfAborted();await rows.bookmarks.put(b);await bump();return true
  })
}
function pins(bookmarks:Bookmark[]) {return bookmarks.filter(b=>b.deletedAt===null&&b.pinnedOrder!==null)
  .sort((a,b)=>a.pinnedOrder!-b.pinnedOrder!||a.id.localeCompare(b.id))}
export function togglePin(id:string,revision:string){
  return tx('rw',async()=>{
    const b=expected(await rows.bookmarks.get(id),revision,false)
    if(b.pinnedOrder===null){const list=pins(await rows.bookmarks.where('pinnedOrder').aboveOrEqual(0).toArray())
      b.pinnedOrder=(list.at(-1)?.pinnedOrder??-1)+1
    }else b.pinnedOrder=null
    b.revision=entityId();b.updatedAt=Date.now()
    await rows.bookmarks.put(b);await bump();return b
  },false)
}
export function movePin(id:string,beforeId:string|null){
  return tx('rw',async()=>{
    if(id===beforeId)return
    const all=pins(await rows.bookmarks.where('pinnedOrder').aboveOrEqual(0).toArray())
    const moved=all.find(b=>b.id===id),rest=all.filter(b=>b.id!==id)
    const i=beforeId===null?rest.length:rest.findIndex(b=>b.id===beforeId)
    if(!moved||i<0)throw conflict()
    rest.splice(i,0,moved)
    const now=Date.now(),updates=rest.flatMap((b,j)=>b.pinnedOrder===j?[]:[{...b,pinnedOrder:j,revision:entityId(),updatedAt:now}])
    if(updates.length){await rows.bookmarks.bulkPut(updates);await bump()}
  },false)
}
export {applyBulk,undoBulk,moveBookmarkBefore,insertConfirmedBookmarks,mergeDuplicate} from './bulkRepository'
