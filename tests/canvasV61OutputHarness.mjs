export { buildExportScene } from '../src/canvas/exportScene.ts'
export { renderRaster,renderSvg } from '../src/canvas/exportRender.ts'
export { renderPdf,defaultPdfOptions,planPdf } from '../src/canvas/exportPdf.ts'
export { createNode } from '../src/canvas/nodes.ts'
export { createEdge } from '../src/canvas/edges.ts'
export { createGeometry } from '../src/canvas/preciseGeometry.ts'
export { editStrokeBrush } from '../src/canvas/inkEdit.ts'
export { saveEditableArchive,inspectEditableArchive,importEditableArchive } from '../src/canvas/editableArchive.ts'
export { createBoard,loadScene,copyBoard,trashBoard,restoreBoard,commitScene } from '../src/canvas/storage.ts'
export { renderBoardThumbnail } from '../src/canvas/thumbnail.ts'
export { thumbnailPlan } from '../src/canvas/thumbnailPlan.ts'
export { mindShapes,mindTextFrame } from '../src/canvas/outline.ts'
// Minimal v6 client fixture: keep the prior writer's version gate, not an
// unversioned IndexedDB probe that could accidentally gain v7 write access.
import Dexie from 'dexie'
export function legacyClient(){
 const factory=indexedDB
 const db=new Dexie('orbit.canvas',{autoOpen:false,indexedDB:{
  open(n,version){if(n!=='orbit.canvas'||version!==60)throw Error('旧编辑器拒绝变化的数据库');return factory.open(n,version)}
 }})
 const stores={boards:'id,updatedAt,deletedAt',views:'boardId',nodes:'id,boardId,assetId,parentId,groupId',assets:'id,boardId',edges:'id,boardId,*nodeIds,groupId',thumbnails:'boardId',groups:'id,boardId'}
 db.version(6).stores(stores)
 return db
}
