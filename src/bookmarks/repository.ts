import {bump, conflict, getState, rows, tx, writePrefs} from './database'
import {requireFolder,resolveTags} from './foldersTags'
import {boundedText, DuplicateBookmarkError, entityId, LIMITS, normalizeUrl, type Bookmark,type BookmarkPreferences,
  type BulkAction,type Draft,type LinkCheck,type Selection} from './model'
export {readSnapshot,subscribeSnapshot,readExportSnapshot,runImport} from './database'
export {saveFolder,deleteFolder,moveFolderBefore,mergeTags,renameTag} from './foldersTags'

function expected(row:Bookmark|undefined,rev:string|undefined,deleted:boolean):Bookmark {
  if(!row || row.revision!==rev || (row.deletedAt!==null)!==deleted)throw conflict()
  return row
}
async function removeImage(owner:string,kind:'icon'|'cover',id:string) {
  const image=await rows.imageBlobs.get(id)
  if(!image)return
  if(image.ownerId!==owner || image.kind!==kind)throw new Error('收藏图片引用不一致，未删除任何资料。')
  // Even a malformed import must not let deleting one item delete another item's bytes.
  const refs=await Promise.all(['iconId','coverId'].map(key=>rows.bookmarks.where(key).equals(id).primaryKeys()))
  if(refs.some(ids=>ids.some(v=>v!==owner)))throw new Error('这张图片仍被其他收藏引用，未删除。')
  await rows.imageBlobs.delete(id)
}
async function replaceImage(b:Bookmark,kind:'icon'|'cover',incoming:Blob|null|undefined,source:'auto'|'custom'='custom') {
  if(incoming===undefined)return
  const field=kind==='icon'?'iconId':'coverId',old=b[field]
  if(incoming!==null && (!(incoming instanceof Blob)||!['image/png','image/webp','image/jpeg'].includes(incoming.type)
    || incoming.size===0||incoming.size>LIMITS.imageBytes))throw new Error('图片必须是有效的静态小图，且不超过 512 KiB。')
  if(old)await removeImage(b.id,kind,old)
  if(incoming===null){delete b[field];if(kind==='icon')delete b.iconSource;return}
  const imageId=entityId()
  await rows.imageBlobs.add({id:imageId,ownerId:b.id,kind,blob:incoming}); b[field]=imageId
  if(kind==='icon')b.iconSource=source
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
export function saveCheck(id:string,expectedCanonicalUrl:string,check:LinkCheck,expectedRevision?:string) {
  return tx('rw',async()=>{
    const b=await rows.bookmarks.get(id)
    if(!b||b.deletedAt!==null||b.canonicalUrl!==expectedCanonicalUrl||(expectedRevision!==undefined&&b.revision!==expectedRevision))return false
    if(!['reachable','missing','restricted','unknown'].includes(check.status)||!Number.isSafeInteger(check.checkedAt)
      ||check.checkedAt<0||typeof check.reason!=='string'||check.reason.length>1000)throw new Error('无效的检查结果。')
    // Slower completion of an older request should never replace a newer result.
    if(b.check && b.check.checkedAt>check.checkedAt)return false
    await rows.bookmarks.update(id,{check:{status:check.status,checkedAt:check.checkedAt,reason:check.reason}});return true
  },false)
}
export function saveAutoIcon(id:string,expectedCanonicalUrl:string,blob:Blob,expectedRevision?:string) {
  return tx('rw',async()=>{
    const [state,b]=await Promise.all([getState(),rows.bookmarks.get(id)])
    if(!state.preferences.autoIcons||!b||b.deletedAt!==null||b.canonicalUrl!==expectedCanonicalUrl
      ||b.iconId||(expectedRevision!==undefined&&b.revision!==expectedRevision))return false
    await replaceImage(b,'icon',blob,'auto');await rows.bookmarks.put(b);await bump();return true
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
export function applyBulk(selection:Selection[],action:BulkAction):Promise<{items:Selection[];unfiled:number}>{
  return tx('rw',async()=>{
    if(!selection.length)return {items:[],unfiled:0}
    if(new Set(selection.map(x=>x.id)).size!==selection.length)throw new Error('选择包含重复项。')
    const deleted=action.kind==='purge'||action.kind==='restore'
    const entries=(await rows.bookmarks.bulkGet(selection.map(x=>x.id))).map((b,i)=>expected(b,selection[i].revision,deleted))
    if(action.kind==='move')await requireFolder(action.folderId)
    const tagIds='tags' in action ? await resolveTags(action.tags,action.kind==='tag-add') : []
    const folders=action.kind==='restore'?new Set(await rows.folders.toCollection().primaryKeys()):null
    const now=Date.now();let unfiled=0
    if(action.kind==='purge'){
      for(const b of entries){
        if(b.iconId)await removeImage(b.id,'icon',b.iconId)
        if(b.coverId)await removeImage(b.id,'cover',b.coverId)
      }
      await rows.bookmarks.bulkDelete(selection.map(s=>s.id));await bump();return {items:[],unfiled:0}
    }
    for(const b of entries){
      switch(action.kind){
        case 'trash':b.deletedAt=now;break
        case 'restore':b.deletedAt=null;if(b.folderId!==null&&!folders?.has(b.folderId)){b.folderId=null;unfiled++}break
        case 'move':b.folderId=action.folderId;break
        case 'tag-add':b.tagIds=[...new Set([...b.tagIds,...tagIds])];break
        case 'tag-remove':b.tagIds=b.tagIds.filter(id=>!tagIds.includes(id));break
      }
      if(b.tagIds.length>LIMITS.tagsPerBookmark)throw new Error('收藏标签数量超过上限，批量修改未保存。')
      b.revision=entityId();b.updatedAt=now
    }
    await rows.bookmarks.bulkPut(entries);await bump()
    return {items:entries.map(b=>({id:b.id,revision:b.revision})),unfiled}
  },action.kind==='purge')
}
