import {rows} from './database'
import {entityId,LIMITS,type Bookmark} from './model'

async function removeImage(owner:string,kind:'icon'|'cover',id:string) {
  const image=await rows.imageBlobs.get(id)
  if(!image)return
  if(image.ownerId!==owner || image.kind!==kind)throw new Error('收藏图片引用不一致，未删除任何资料。')
  // Even a malformed import must not let deleting one item delete another item's bytes.
  const refs=await Promise.all(['iconId','coverId'].map(key=>rows.bookmarks.where(key).equals(id).primaryKeys()))
  if(refs.some(ids=>ids.some(v=>v!==owner)))throw new Error('这张图片仍被其他收藏引用，未删除。')
  if(kind==='cover'&&await rows.bookmarks.filter(b=>b.id!==owner&&b.selectedCover?.id===id).count())return
  await rows.imageBlobs.delete(id)
}
// Drop an alias only after the final direct or borrowed reference is gone.
export async function releaseBorrowedCover(b:Bookmark){
  const cover=b.selectedCover
  if(!cover?.id)return
  const id=cover.id
  if(await rows.bookmarks.where('coverId').equals(id).count())return
  if(await rows.bookmarks.filter(x=>x.id!==b.id&&x.selectedCover?.id===id).count())return
  const image=await rows.imageBlobs.get(id)
  if(image?.ownerId===cover.owner&&image.kind==='cover')await rows.imageBlobs.delete(id)
}
export async function purgeBookmark(b:Bookmark) {
  if(b.iconId)await removeImage(b.id,'icon',b.iconId)
  if(b.coverId)await removeImage(b.id,'cover',b.coverId)
  await releaseBorrowedCover(b)
  await rows.bookmarks.delete(b.id)
}
export async function replaceImage(b:Bookmark,kind:'icon'|'cover',incoming:Blob|null|undefined,source:'auto'|'custom'='custom') {
  if(incoming===undefined)return
  const field=kind==='icon'?'iconId':'coverId',old=b[field]
  if(incoming!==null && (!(incoming instanceof Blob)||!['image/png','image/webp','image/jpeg'].includes(incoming.type)
    || incoming.size===0||incoming.size>LIMITS.imageBytes))throw new Error('图片必须是有效的静态小图，且不超过 512 KiB。')
  if(kind==='cover'&&b.selectedCover){await releaseBorrowedCover(b);delete b.selectedCover}
  if(old)await removeImage(b.id,kind,old)
  if(incoming===null){delete b[field];if(kind==='icon')delete b.iconSource;return}
  const imageId=entityId()
  await rows.imageBlobs.add({id:imageId,ownerId:b.id,kind,blob:incoming}); b[field]=imageId
  if(kind==='icon')b.iconSource=source
}
