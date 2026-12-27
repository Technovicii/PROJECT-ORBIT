import {bump, conflict, getState, rows, tx} from './database'
import {descendants, entityId, LIMITS, nameKey, normalizeName,type Folder} from './model'

export async function requireFolder(id:string|null) {
  if(id!==null && !await rows.folders.get(id))throw new Error('目标文件夹不存在，请重新选择。')
}
export function saveFolder(input:{name:string;parentId:string|null},id?:string,expectedRevision?:string):Promise<Folder> {
  return tx('rw',async()=>{const f=await putFolderInTransaction(input,id,expectedRevision);await bump();return f},false)
}
/** Caller owns the metadata write transaction and its one generation bump. */
export async function putFolderInTransaction(input:{name:string;parentId:string|null},id?:string,expectedRevision?:string):Promise<Folder>{
    const name=normalizeName(input.name,LIMITS.folder),parentId=input.parentId
    const folders=await rows.folders.toArray(),map=new Map(folders.map(f=>[f.id,f]))
    const old=id?map.get(id):undefined
    if(id && (!old||old.revision!==expectedRevision))throw conflict()
    if(folders.some(f=>f.id!==id && f.parentId===parentId && nameKey(f.name)===nameKey(name)))
      throw new Error('同级已有同名文件夹，请换一个名称。')
    const subtree=id?descendants(folders,id):new Set<string>()
    let parent=parentId,depth=1
    const seen=new Set<string>()
    while(parent!==null){
      if(subtree.has(parent)||seen.has(parent))throw new Error('不能移动到自身或子目录。')
      seen.add(parent);const f=map.get(parent)
      if(!f)throw new Error('目标文件夹不存在。')
      depth++;parent=f.parentId
    }
    // Moving a subtree must leave even its deepest descendant within the cap.
    let height=0
    if(old){const heights=new Map<string,number>([[old.id,0]])
      for(const id of subtree){if(heights.has(id))continue
        const path:string[]=[];let cur:string|undefined=id
        while(cur && !heights.has(cur)){path.push(cur);cur=map.get(cur)?.parentId??undefined}
        let h=cur?heights.get(cur)??0:0
        for(let i=path.length-1;i>=0;i--)heights.set(path[i],++h)
        height=Math.max(height,h)
      }
    }
    if(depth+height>LIMITS.folderDepth)throw new Error('文件夹层级不能超过 '+LIMITS.folderDepth+' 层。')
    const f:Folder={id:old?.id??entityId(),name,parentId,revision:entityId(),
      order:old && old.parentId===parentId ? old.order : folders.reduce((v,r)=>r.parentId===parentId?Math.max(v,r.order+1):v,0)}
    await rows.folders.put(f);return f
}
export function moveFolderBefore(id:string,beforeId:string|null) {
  return tx('rw',async()=>{
    if(id===beforeId)return
    const f=await rows.folders.get(id);if(!f)throw conflict()
    const siblings=(await rows.folders.toArray()).filter(x=>x.parentId===f.parentId && x.id!==id)
      .sort((a,b)=>a.order-b.order||a.id.localeCompare(b.id))
    const index=beforeId===null?siblings.length:siblings.findIndex(x=>x.id===beforeId)
    if(index<0)throw new Error('只能在同一文件夹内排序。')
    siblings.splice(index,0,f)
    const updates=siblings.flatMap((v,i)=>v.order===i?[]:[{...v,order:i,revision:entityId()}])
    if(updates.length){await rows.folders.bulkPut(updates);await bump()}
  },false)
}
export function deleteFolder(id:string,revision:string,expectedGeneration?:number) {
  return tx('rw',async()=>{
    const f=await rows.folders.get(id)
    if(!f || f.revision!==revision || (expectedGeneration!==undefined && (await getState()).generation!==expectedGeneration))throw conflict()
    const folders=await rows.folders.toArray(),others=folders.filter(v=>v.parentId===f.parentId && v.id!==id)
    const children=folders.filter(v=>v.parentId===id).sort((a,b)=>a.order-b.order||a.id.localeCompare(b.id))
    const names=new Set(others.map(v=>nameKey(v.name)))
    if(children.some(c=>names.has(nameKey(c.name))))throw new Error('上移后将出现同名目录，请先重命名冲突的文件夹。')
    let order=others.reduce((v,r)=>Math.max(v,r.order+1),0)
    await rows.folders.bulkPut(children.map(c=>({...c,parentId:f.parentId,order:order++,revision:entityId()})))
    const active=(await rows.bookmarks.where('folderId').equals(id).toArray()).filter(b=>b.deletedAt===null)
    const now=Date.now()
    await rows.bookmarks.bulkPut(active.map(b=>({...b,folderId:f.parentId,updatedAt:now,revision:entityId()})))
    // Trash retains its historical folder id; restore explicitly reports fallback.
    await rows.folders.delete(id);await bump()
    return {bookmarks:active.length,folders:children.length}
  },false)
}

export async function resolveTags(names:string[],create:boolean):Promise<string[]> {
  if(!Array.isArray(names)||names.length>LIMITS.tagsPerBookmark)throw new Error('每条收藏最多 '+LIMITS.tagsPerBookmark+' 个标签。')
  const wanted=new Map<string,string>()
  for(const s of names){const label=normalizeName(s,LIMITS.tag),key=nameKey(label);if(!wanted.has(key))wanted.set(key,label)}
  const ids:string[]=[]
  for(const [key,name] of wanted){
    const old=await rows.tags.where('key').equals(key).first()
    if(old)ids.push(old.id)
    else if(create){const tag={id:entityId(),name,key,revision:entityId()};await rows.tags.add(tag);ids.push(tag.id)}
  } return ids
}
export function renameTag(id:string,name:string,revision:string){
  const n=normalizeName(name,LIMITS.tag),k=nameKey(n)
  return tx('rw',async()=>{
    const t=await rows.tags.get(id);if(!t || t.revision!==revision)throw conflict()
    const other=await rows.tags.where('key').equals(k).first()
    if(other&&other.id!==id)throw new Error('已有同名标签。如需合并，请选择合并操作。')
    await rows.tags.put({...t,name:n,key:k,revision:entityId()})
    const impacted=await rows.bookmarks.where('tagIds').equals(id).toArray(),now=Date.now()
    await rows.bookmarks.bulkPut(impacted.map(b=>({...b,revision:entityId(),updatedAt:now})))
    await bump()
  },false)
}
export function mergeTags(sourceId:string,targetId:string|null,expectedRevision?:string){
  return tx('rw',async()=>{
    const src=await rows.tags.get(sourceId)
    if(!src || (expectedRevision!==undefined&&src.revision!==expectedRevision))throw conflict()
    if(targetId===sourceId)throw new Error('不能将标签合并到自身。')
    if(targetId!==null&&!await rows.tags.get(targetId))throw conflict()
    const affected=await rows.bookmarks.where('tagIds').equals(sourceId).toArray(),now=Date.now()
    await rows.bookmarks.bulkPut(affected.map(b=>({...b,
      tagIds:[...new Set(b.tagIds.flatMap(id=>id!==sourceId?[id]:targetId?[targetId]:[]))],
      revision:entityId(),updatedAt:now})))
    await rows.tags.delete(sourceId);await bump();return affected.length
  },false)
}
