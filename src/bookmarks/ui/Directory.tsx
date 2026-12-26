import { useEffect, useState } from 'react'
import { Archive, Bookmark, Clock3, Folder as FolderIcon, FolderPlus, Hash, Pencil, SlidersHorizontal, Trash2 } from 'lucide-react'
import type { BookmarkSnapshot, CollectionFilter, Folder, Tag } from '../model'
import { deleteFolder, mergeTags, moveFolderBefore, renameTag, saveFolder } from '../repository'
import { Modal, FolderOptions, errorText, orderedFolders } from './shared'

export type Location = {view:NonNullable<CollectionFilter['view']>;id?:string}
export type Manage = {kind:'folder';folder?:Folder;parentId?:string|null}|{kind:'tag';tag:Tag}
const roots=[['all','全部收藏',Bookmark],['unfiled','未分类',Archive],['recent','最近访问',Clock3],['trash','回收站',Trash2]] as const
export function Directory({snapshot,location,onSelect,onManage}:{snapshot:BookmarkSnapshot;location:Location;onSelect:(l:Location)=>void;onManage:(m:Manage)=>void}) {
  const rows=orderedFolders(snapshot.folders)
  return <nav className="bm-directory" aria-label="收藏目录">
    <h3>浏览</h3>
    {roots.map(([view,title,Icon])=><button key={view} aria-current={location.view===view?'page':undefined} onClick={()=>onSelect({view})}><Icon/>{title}</button>)}
    <div className="bm-dir-title"><h3>文件夹</h3><button className="bm-icon" aria-label="新建文件夹" title="新建文件夹" onClick={()=>onManage({kind:'folder',parentId:location.view==='folder'?location.id:null})}><FolderPlus size={16}/></button></div>
    {!rows.length&&<small>还没有文件夹</small>}
    {rows.map(({folder:f,depth})=><div className="bm-dir-row" key={f.id} style={{paddingInlineStart:Math.min(depth,4)*8}}>
      <button title={f.name} aria-current={location.view==='folder'&&location.id===f.id?'page':undefined} onClick={()=>onSelect({view:'folder',id:f.id})}><FolderIcon/><span>{f.name}</span></button>
      <button className="bm-icon" title={'管理文件夹 '+f.name} aria-label={'管理文件夹 '+f.name} onClick={()=>onManage({kind:'folder',folder:f})}><Pencil size={14}/></button>
    </div>)}
    <h3>标签</h3>
    {!snapshot.tags.length&&<small>添加收藏时可创建标签</small>}
    {snapshot.tags.map(t=><div className="bm-dir-row" key={t.id}><button title={t.name} aria-current={location.view==='tag'&&location.id===t.id?'page':undefined} onClick={()=>onSelect({view:'tag',id:t.id})}><Hash/><span>{t.name}</span></button><button className="bm-icon" aria-label={'管理标签 '+t.name} onClick={()=>onManage({kind:'tag',tag:t})}><SlidersHorizontal size={14}/></button></div>)}
  </nav>
}

type ManageProps={snapshot:BookmarkSnapshot;manage:Manage;close:()=>void;onDirty:(d:boolean)=>void;notify:(s:string)=>void}
export function ManageDialog({snapshot,manage,close,onDirty,notify}:ManageProps){
  const folder=manage.kind==='folder'?manage.folder:undefined, tag=manage.kind==='tag'?manage.tag:undefined
  const initialName=folder?.name??tag?.name??'',initialParent=(folder?folder.parentId:manage.kind==='folder'?manage.parentId:null)??''
  const [name,N]=useState(initialName),[parent,P]=useState(initialParent),[target,T]=useState(''),[err,E]=useState(''),[busy,B]=useState(false)
  const [deleting,D]=useState<number|null>(null)
  const dirty=name!==initialName||parent!==initialParent||!!target
  useEffect(()=>{onDirty(dirty||busy);return()=>onDirty(false)},[dirty,busy,onDirty])
  async function run(fn:()=>Promise<unknown>,label:string) {
    if(busy)return;B(true);E('');try{await fn();notify(label);close()}catch(e){E(errorText(e));D(null)}finally{B(false)}
  }
  const cancel=()=>{if(!busy&&(!dirty||confirm('放弃未保存的目录或标签修改？')))close()}
  const siblings=snapshot.folders.filter(f=>f.parentId===folder?.parentId).sort((a,b)=>a.order-b.order||a.id.localeCompare(b.id)), idx=siblings.findIndex(f=>f.id===folder?.id)
  const children=folder?snapshot.folders.filter(f=>f.parentId===folder.id).length:0,bookmarks=folder?snapshot.bookmarks.filter(b=>b.folderId===folder.id&&b.deletedAt===null).length:0
  return <Modal title={tag?'管理标签':folder?'管理文件夹':'新建文件夹'} onClose={cancel} busy={busy}>
    <form onSubmit={e=>{e.preventDefault();void run(()=>tag?renameTag(tag.id,name,tag.revision):saveFolder({name,parentId:parent||null},folder?.id,folder?.revision),tag?'标签已保存':'文件夹已保存')}}>
      <label>{tag?'标签名称':'文件夹名称'}<input value={name} data-initial-focus required onChange={e=>N(e.target.value)}/></label>
      {!tag&&<label>上级文件夹<select aria-label="上级文件夹" value={parent} onChange={e=>P(e.target.value)}><FolderOptions folders={snapshot.folders} root="根目录" exclude={folder?.id}/></select></label>}
      {folder&&<fieldset><legend>同级排序</legend><div className="bm-actions"><button type="button" className="bm-btn" disabled={busy||idx<=0} onClick={()=>run(()=>moveFolderBefore(folder.id,siblings[idx-1].id),'文件夹已上移')}>上移一位</button><button type="button" className="bm-btn" disabled={busy||idx<0||idx>=siblings.length-1} onClick={()=>run(()=>moveFolderBefore(folder.id,siblings[idx+2]?.id??null),'文件夹已下移')}>下移一位</button></div></fieldset>}
      {tag&&<div className="bm-fieldline"><label>合并到其他标签<select aria-label="合并到其他标签" value={target} onChange={e=>T(e.target.value)}><option value="">选择目标标签</option>{snapshot.tags.filter(t=>t.id!==tag.id).map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label><button type="button" className="bm-btn" disabled={busy||!target} onClick={()=>{if(confirm('把这个标签的收藏并入目标标签？不会删除收藏。'))void run(()=>mergeTags(tag.id,target,tag.revision),'标签已合并')}}>合并</button></div>}
      {(folder||tag)&&<details className="bm-details"><summary>移除{tag?'标签':'文件夹'}</summary><p>{folder?`将把 ${bookmarks} 条直接收藏和 ${children} 个子目录上移一级，不会删除收藏。若上级有重名目录，请先重命名。`:'仅从收藏中移除这个标签，不会删除收藏。'}</p>
        {deleting===null?<button type="button" className="bm-btn" onClick={()=>D(snapshot.generation)}>查看删除确认</button>:<div className="bm-actions"><button type="button" className="bm-btn" onClick={()=>D(null)}>保留</button><button type="button" className="bm-btn bm-danger" disabled={busy} onClick={()=>run(()=>tag?mergeTags(tag.id,null,tag.revision):deleteFolder(folder!.id,folder!.revision,deleting),tag?'标签已移除':'目录已移除，内容已上移')}>确认移除{tag?'标签':'文件夹'}</button></div>}
      </details>}
      {err&&<p role="alert" className="bm-error">{err}</p>}
      <footer><button type="button" className="bm-btn" disabled={busy} onClick={cancel}>取消</button><button className="bm-btn bm-primary" disabled={busy}>保存{tag?'标签':'文件夹'}</button></footer>
    </form>
  </Modal>
}
