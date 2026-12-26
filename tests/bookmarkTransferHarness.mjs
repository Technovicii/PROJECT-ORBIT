// Test-only, injected into an isolated synthetic browser profile; not imported by the app.
import * as repo from '../src/bookmarks/repository'
import * as transfer from '../src/bookmarks/importExport/migration'
import * as format from '../src/bookmarks/importExport/format'
import {rows,tx} from '../src/bookmarks/database'
import {iconQueue} from '../src/bookmarks/siteResources/icons'
import {cleanRaster} from '../src/bookmarks/siteResources/images'
import {checkLink} from '../src/bookmarks/siteResources/network'
const rawCounts=()=>tx('r',()=>Promise.all([rows.bookmarks.count(),rows.folders.count(),rows.tags.count(),rows.imageBlobs.count()]))
const pinFixture=async()=>{
  const cv=document.createElement('canvas');cv.width=128;cv.height=64
  const ctx=cv.getContext('2d');ctx.fillStyle='#20b977';ctx.fillRect(0,0,128,64);ctx.fillStyle='#6437ac';ctx.fillRect(40,10,35,25)
  const image=await cleanRaster(await new Promise(r=>cv.toBlob(r)),'icon')
  const b=await repo.saveBookmark({url:'https://fiction.example.com/a?private=synthetic',title:'样例 <A> & B',tags:['机械','课程设计'],note:'仅供回读的合成场景',icon:image})
  await repo.togglePin(b.id,b.revision);await repo.recordVisit(b.id);await repo.saveCheck(b.id,b.canonicalUrl,{status:'restricted',checkedAt:Date.now(),reason:'QA'})
}
const insert=async source=>{const s=await repo.readSnapshot(),p=transfer.previewImport(source,s,null);return transfer.commitImport(p,s,new AbortController().signal)}
const quotaCommit=async source=>{
  const s=await repo.readSnapshot(),p=transfer.previewImport(source,s,null),save=IDBObjectStore.prototype.add
  let injected=0
  // A late storage error after the folder and tags have been added in this real browser transaction.
  IDBObjectStore.prototype.add=function(...a){if(this.name==='bookmarks'&&++injected===2)throw new DOMException('synthetic quota','QuotaExceededError');return save.apply(this,a)}
  try{await transfer.commitImport(p,s,new AbortController().signal);return 'UNEXPECTED SUCCESS'}catch(e){return e.message}finally{IDBObjectStore.prototype.add=save}
}
const cancelMidCommit=async source=>{
  const s=await repo.readSnapshot(),p=transfer.previewImport(source,s,null),save=IDBObjectStore.prototype.add
  const ctrl=new AbortController();let count=0
  IDBObjectStore.prototype.add=function(...args){
    const result=save.apply(this,args)
    if(this.name==='bookmarks'&&++count===2)queueMicrotask(()=>ctrl.abort())
    return result
  }
  try{await transfer.commitImport(p,s,ctrl.signal);return false}catch{return ctrl.signal.aborted&&count>=2}finally{IDBObjectStore.prototype.add=save}
}
window.bookmarkTransferQA={cancelMidCommit,repo,transfer,format,insert,quotaCommit,rawCounts,pinFixture,iconQueue,checkLink,cleanRaster}
