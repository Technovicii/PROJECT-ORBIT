import {bump, conflict, getState, rows, tx} from './database'
import {requireFolder, resolveTags, putFolderInTransaction} from './foldersTags'
import {purgeBookmark,releaseBorrowedCover} from './ownedImages'
import {boundedText, compareManual, DuplicateBookmarkError, effectiveCoverId, entityId,LIMITS,nameKey,normalizeUrl,similarUrlKey,
  type Bookmark,type BulkAction,type BulkResult,type BulkUndo,type Draft,type Folder,type Selection,type UndoEntry} from './model'

const pick=(b:Selection):Selection=>({id:b.id,revision:b.revision})
async function selected(list:Selection[],deleted?:boolean){
  if(new Set(list.map(x=>x.id)).size!==list.length)throw Error('选择包含重复项，请重新核对。')
  const data=await rows.bookmarks.bulkGet(list.map(x=>x.id))
  return data.map((b,i)=>{
    if(!b||b.revision!==list[i].revision||deleted!==undefined&&(b.deletedAt!==null)!==deleted)
      throw Error('「'+(b?.title??list[i].id)+'」已在其他页面变更或移除，请重新核对所选站点；本次未保存。')
    return b
  })
}
async function guardFolder(id:string|null,rev?:string){
  if(id===null)return
  const folder=await rows.folders.get(id)
  if(!folder)throw Error('目标文件夹不存在，请重新选择。')
  if(rev!==undefined&&rev!==folder.revision)throw Error('目标文件夹已变化，请重新选择。')
}
function setFolder(b:Bookmark,id:string|null,u:UndoEntry){
  if(b.folderId!==id){u.folder={id:b.folderId,order:b.manualOrder};b.folderId=id;delete b.manualOrder}
}
function setTags(b:Bookmark,next:string[],u:UndoEntry){
  if(next.length>LIMITS.tagsPerBookmark)throw Error('「'+b.title+'」标签数量超过上限，批量修改未保存。')
  const added=next.filter(id=>!b.tagIds.includes(id)),removed=b.tagIds.flatMap((id,index)=>next.includes(id)?[]:[{id,index}])
  if(added.length||removed.length){u.tags={added,removed};b.tagIds=next}
}
function stamp(b:Bookmark,now:number,u:UndoEntry){b.updatedAt=now;b.revision=entityId();u.revision=b.revision}
export function applyBulk(selection:Selection[],action:BulkAction):Promise<BulkResult>{
  return tx('rw',async()=>{
    const all=await selected(selection,action.kind==='purge'||action.kind==='restore')
    const result:BulkResult={items:[],unfiled:0,changed:0,unchanged:0}
    if(!all.length)return result
    if(action.kind==='purge'){
      for(const b of all)await purgeBookmark(b)
      await bump();result.changed=all.length;return result
    }
    let folder:Folder|undefined,add:string[]=[],remove:string[]=[]
    if(action.kind==='move')await guardFolder(action.folderId,action.folderRevision)
    if(action.kind==='move-new'){
      await guardFolder(action.parentId,action.parentRevision)
      // Same native transaction and generation as the metadata move.
      folder=await putFolderInTransaction({name:action.name,parentId:action.parentId})
    }
    if('expectedTags' in action&&action.expectedTags?.length){
      const tags=await rows.tags.bulkGet(action.expectedTags.map(x=>x.id))
      if(tags.some((t,i)=>t?.revision!==action.expectedTags![i].revision))throw Error('目标标签已变化，请重新核对。')
    }
    if(action.kind==='tag-edit'){
      const keys=new Set(action.add.map(nameKey))
      if(action.remove.some(n=>keys.has(nameKey(n))))throw Error('同一标签不能同时添加和移除。')
      add=await resolveTags(action.add,true);remove=await resolveTags(action.remove,false)
    }else if(action.kind==='tag-add')add=await resolveTags(action.tags,true)
    else if(action.kind==='tag-remove')remove=await resolveTags(action.tags,false)
    const folders=action.kind==='restore'?new Set(await rows.folders.toCollection().primaryKeys()):undefined
    const edits:Bookmark[]=[],entries:UndoEntry[]=[],now=Date.now()
    for(const b of all){
      const u:UndoEntry=pick(b)
      switch(action.kind){
        case 'move-new':setFolder(b,folder!.id,u);break
        case 'move':setFolder(b,action.folderId,u);break
        case 'tag-add':case 'tag-remove':case 'tag-edit':
          setTags(b,[...new Set([...b.tagIds.filter(id=>!remove.includes(id)),...add])],u);break
        case 'trash':u.deleted={at:b.deletedAt};b.deletedAt=now;break
        case 'restore':u.deleted={at:b.deletedAt};b.deletedAt=null
          if(b.folderId!==null&&!folders!.has(b.folderId)){setFolder(b,null,u);result.unfiled++}break
      }
      if(u.folder||u.tags||u.deleted){stamp(b,now,u);entries.push(u);edits.push(b)}
    }
    if(edits.length){await rows.bookmarks.bulkPut(edits);await bump()}
    result.changed=edits.length;result.unchanged=all.length-edits.length;result.items=all.map(pick)
    if(entries.length)result.undo={entries,...(folder?{createdFolder:pick(folder)}:{})}
    if(folder)result.createdFolder=folder
    return result
  },action.kind==='purge')
}
export function undoBulk(undo:BulkUndo):Promise<{changed:number;removedFolder:boolean}>{
  return tx('rw',async()=>{
    const list=await selected(undo.entries)
    const now=Date.now()
    for(const [i,b] of list.entries()){
      const u=undo.entries[i]
      if(u.folder){
        // A trashed record may keep its historical, now absent folder by design.
        if(u.deleted?.at==null)await requireFolder(u.folder.id)
        b.folderId=u.folder.id
        if(u.folder.order===undefined)delete b.manualOrder;else b.manualOrder=u.folder.order
      }
      if(u.tags){
        const existing=await rows.tags.bulkGet(u.tags.removed.map(x=>x.id))
        if(existing.some(t=>!t))throw Error('原标签已被删除，未撤销任何站点。')
        b.tagIds=b.tagIds.filter(id=>!u.tags!.added.includes(id))
        for(const x of u.tags.removed)b.tagIds.splice(x.index,0,x.id)
      }
      if(u.deleted){if(u.deleted.at===null)await requireFolder(b.folderId);b.deletedAt=u.deleted.at}
      if(u.title!==undefined)b.title=u.title
      if(u.note!==undefined)b.note=u.note
      if(u.cover){
        if(u.cover.previous?.id&&!await rows.imageBlobs.where(':id').equals(u.cover.previous.id).count())throw Error('原封面已变化，未撤销合并。')
        await releaseBorrowedCover(b)
        if(u.cover.previous)b.selectedCover=u.cover.previous;else delete b.selectedCover
      }
      b.revision=entityId();b.updatedAt=now
    }
    if(list.length)await rows.bookmarks.bulkPut(list)
    let removedFolder=false
    if(undo.createdFolder){
      const {id,revision}=undo.createdFolder,f=await rows.folders.get(id)
      if(f?.revision===revision&&!await rows.bookmarks.where('folderId').equals(id).count()
        &&!await rows.folders.where('parentId').equals(id).count()){
        await rows.folders.delete(id);removedFolder=true
      }
    }
    if(list.length||removedFolder)await bump()
    return {changed:list.length,removedFolder}
  },undo.entries.some(e=>!!e.cover))
}
export function moveBookmarkBefore(moved:Selection,before:Selection|null,folderId:string|null,expectedGeneration:number){
  return tx('rw',async()=>{
    if((await getState()).generation!==expectedGeneration)throw conflict()
    await requireFolder(folderId)
    const [b]=await selected([moved],false)
    if(b.folderId!==folderId)throw Error('只能对同目录的网站排序。')
    if(before?.id===moved.id)return 0
    if(before&&(await selected([before],false))[0].folderId!==folderId)throw Error('只能对同目录的网站排序。')
    const members=folderId===null?(await rows.bookmarks.toArray()).filter(x=>x.folderId===null):await rows.bookmarks.where('folderId').equals(folderId).toArray()
    const old=members.filter(x=>x.deletedAt===null).sort(compareManual),ordered=old.filter(x=>x.id!==moved.id)
    const i=before===null?ordered.length:ordered.findIndex(x=>x.id===before.id)
    if(i<0)throw conflict()
    ordered.splice(i,0,b)
    if(ordered.every((x,j)=>x.id===old[j].id))return 0
    const now=Date.now(),changed=ordered.flatMap((x,i)=>x.manualOrder===i?[]:[{...x,manualOrder:i,revision:entityId(),updatedAt:now}])
    await rows.bookmarks.bulkPut(changed);await bump();return changed.length
  },false)
}
export function insertConfirmedBookmarks(drafts:Draft[],expectedGeneration:number):Promise<Selection[]>{
  if(drafts.length>10000)return Promise.reject(Error('每批最多新增 10000 个网站。'))
  return tx('rw',async()=>{
    if((await getState()).generation!==expectedGeneration)throw Error('收藏库已变化，请刷新预览后重新确认。')
    const prepared=drafts.map(d=>{
      if(d.icon||d.cover)throw Error('批量粘贴仅接受文本，不会导入图片。')
      const n=normalizeUrl(d.url),title=boundedText(d.title??'',LIMITS.title,'标题').trim()||n.host
      return {...n,title,note:boundedText(d.note??'',LIMITS.note,'备注'),folderId:d.folderId??null,tags:d.tags??[]}
    })
    const urls=prepared.map(x=>x.canonicalUrl)
    if(new Set(urls).size!==urls.length)throw Error('所选行包含重复网址，未添加。')
    const existing=urls.length?await rows.bookmarks.where('canonicalUrl').anyOf(urls).first():undefined
    if(existing)throw new DuplicateBookmarkError(existing)
    for(const folder of new Set(prepared.map(p=>p.folderId)))await requireFolder(folder)
    const tagMap=new Map<string,string[]>(),records:Bookmark[]=[],now=Date.now()
    for(const {tags,...p} of prepared){
      const key=JSON.stringify(tags);let tagIds=tagMap.get(key)
      if(!tagIds){tagIds=await resolveTags(tags,true);tagMap.set(key,tagIds)}
      records.push({...p,id:entityId(),revision:entityId(),tagIds,createdAt:now,updatedAt:now,deletedAt:null,visitedAt:null,pinnedOrder:null})
    }
    if(records.length){await rows.bookmarks.bulkAdd(records);await bump()}
    return records.map(pick)
  },false)
}
export interface MergeFields {title?:boolean;note?:boolean;folder?:boolean;tags?:boolean|'secondary';cover?:boolean}
export function mergeDuplicate(primary:Selection,secondary:Selection,fields:MergeFields):Promise<BulkUndo>{
  return tx('rw',async()=>{
    const [a,b]=await selected([primary,secondary],false)
    if(similarUrlKey(a.url)!==similarUrlKey(b.url))throw Error('不是可复核的相似网址，不合并。')
    const ua:UndoEntry=pick(a),ub:UndoEntry={...pick(b),deleted:{at:b.deletedAt}}
    if(fields.folder){await requireFolder(b.folderId);setFolder(a,b.folderId,ua)}
    if(fields.title&&a.title!==b.title){ua.title=a.title;a.title=b.title}
    if(fields.note&&a.note!==b.note){ua.note=a.note;a.note=b.note}
    if(fields.tags)setTags(a,fields.tags==='secondary'?b.tagIds:[...new Set([...a.tagIds,...b.tagIds])],ua)
    if(fields.cover&&effectiveCoverId(a)!==effectiveCoverId(b)){
      if(a.selectedCover?.id&&(await rows.bookmarks.get(a.selectedCover.owner))?.coverId!==a.selectedCover.id)
        throw Error('上次选用的封面已不在来源记录中，请先在编辑器中确认或重置封面。')
      ua.cover={previous:a.selectedCover}
      // Underlying immutable image stays with its original record. Restore/nested review
      // never touches the secondary's original; no pixel data is loaded or copied here.
      a.selectedCover={id:effectiveCoverId(b)??null,owner:b.selectedCover?.owner??b.id}
    }
    const now=Date.now();b.deletedAt=now
    stamp(a,now,ua);stamp(b,now,ub);await rows.bookmarks.bulkPut([a,b]);await bump()
    return {entries:[ua,ub]}
  },false)
}
