import { useEffect, useRef, useState, type FormEvent } from 'react'
import { BookmarkPlus, FolderPlus, Link2, X } from 'lucide-react'
import { DuplicateBookmarkError, effectiveCoverId, normalizeUrl, type Bookmark, type BookmarkSnapshot, type Draft, type Selection } from '../model'
import { applyBulk, saveBookmark, saveFolder } from '../repository'
import { PastePanel } from '../transferUi/PastePanel'
import { ImageFields } from '../transferUi'
import { errorText, FolderOptions, Modal, pathOf, selectionOf } from './shared'

function names(items:string[], pending:string) { return [...new Set([...items,...(pending.trim()?[pending.trim()]:[])])] }
type Props = {snapshot:BookmarkSnapshot; record:Bookmark|null; folderId:string|null; onDirty:(yes:boolean)=>void;onClose:()=>void; onLocate:(id:string)=>void; onSave:(b:Bookmark,queueIcon:boolean)=>void;notify:(s:string)=>void;onClassify?:(rows:Selection[])=>void}
export function BookmarkEditor(props:Props){
  const [batch,setBatch]=useState(false)
  return !props.record&&batch?<PastePanel {...props} onSingle={()=>setBatch(false)}/>:<SingleEditor {...props} onBatch={()=>setBatch(true)}/>
}
function SingleEditor({snapshot,record,folderId,onDirty,onClose,onLocate,onSave,notify,onBatch}:Props&{onBatch:()=>void}) {
  const [initial]=useState(()=>({url:record?.url??'',title:record?.title??'',note:record?.note??'',folder:(record?record.folderId:folderId)??'',tags:record?.tagIds.map(id=>snapshot.tags.find(t=>t.id===id)?.name).filter((n):n is string=>!!n)??[]}))
  const [url,U]=useState(initial.url),[title,T]=useState(initial.title),[note,N]=useState(initial.note),[folder,F]=useState(initial.folder)
  const [tags,S]=useState(initial.tags),[pending,P]=useState(''),[newFolder,NF]=useState(''),[showFolder,SF]=useState(false)
  const [icon,I]=useState<Blob|null>(),[cover,C]=useState<Blob|null>(),[busy,B]=useState(false),[err,E]=useState(''),[dup,D]=useState<Bookmark|null>(null)
  const [iconPending,setIconPending]=useState(false),[coverPending,setCoverPending]=useState(false)
  const [continuous,CT]=useState(false),[message,M]=useState(''),[freshFolder,FF]=useState(initial.folder),[imageKey,IK]=useState(0)
  const field=useRef<HTMLInputElement>(null), lock=useRef(false)
  const dirty=url!==initial.url||title!==initial.title||note!==initial.note||folder!==freshFolder||JSON.stringify(tags)!==JSON.stringify(initial.tags)||!!pending||!!newFolder||icon!==undefined||cover!==undefined||iconPending||coverPending
  useEffect(()=>{onDirty(dirty||busy);return ()=>onDirty(false)},[dirty,busy,onDirty])
  let hostPreview='',urlPreview='';try{const value=normalizeUrl(url);hostPreview=value.host;urlPreview=value.canonicalUrl}catch{/* validated on submit */}
  const close=()=>{if(!lock.current&&(!dirty||window.confirm('放弃未保存的收藏草稿？')))onClose()}
  function patchURL(value:string){U(value);D(null);E('');M('')}
  async function submit(e:FormEvent) {
    e.preventDefault();if(lock.current)return
    if(iconPending||coverPending){E('请先应用图标或封面裁切，或恢复默认，再保存收藏。');return}
    lock.current=true;B(true);E('');D(null)
    try {
      const draft:Draft={url,title,note,folderId:folder||null,tags:names(tags,pending),icon,cover}
      const saved=await saveBookmark(draft,record?.id,record?.revision)
      onSave(saved,!record||saved.canonicalUrl!==record.canonicalUrl)
      if(!record&&continuous){U('');T('');N('');S([]);P('');I(undefined);C(undefined);IK(k=>k+1);NF('');SF(false);FF(folder);M('已添加，可继续保存到此目录。');requestAnimationFrame(()=>field.current?.focus())}
      else onClose()
    }catch(error){if(error instanceof DuplicateBookmarkError)D(error.existing);else E(errorText(error))}
    finally{lock.current=false;B(false)}
  }
  async function createFolder(){if(lock.current)return;lock.current=true;B(true);E('')
    try{const f=await saveFolder({name:newFolder,parentId:folder||null});F(f.id);NF('');SF(false);M('文件夹已创建')}
    catch(error){E(errorText(error))}finally{lock.current=false;B(false)}
  }
  async function resolveDuplicate(action:'restore'|'tags') {
    if(!dup||lock.current)return;lock.current=true;B(true);E('')
    try{
      const {unfiled}=await applyBulk([selectionOf(dup)],action==='restore'?{kind:'restore'}:{kind:'tag-add',tags:names(tags,pending)})
      notify(action==='restore'?(unfiled?'已恢复已有收藏；原文件夹已不存在，已转入未分类。':'已恢复已有收藏。'):'已合并标签，原有备注和图片保持不变。')
      onClose();onLocate(dup.id)
    }
    catch(error){E(errorText(error))}finally{lock.current=false;B(false)}
  }
  const liveDup=dup&&snapshot.bookmarks.find(b=>b.id===dup.id)
  return <Modal title={record?'编辑收藏':'添加收藏'} onClose={close} busy={busy}>
    {!record&&<div className="bm-guide-tabs" aria-label="添加方式" role="group"><button type="button" className="bm-btn" aria-pressed>单条添加</button><button type="button" className="bm-btn" disabled={busy} onClick={()=>{if(!lock.current&&(!dirty||window.confirm('放弃未保存的收藏草稿？')))onBatch()}}>批量添加</button></div>}
    <form onSubmit={submit}>
      <p className="bm-kicker"><Link2 size={15}/> 仅保存在本机</p>
      <label>网址<input ref={field} data-initial-focus type="text" inputMode="url" autoComplete="off" spellCheck={false} required value={url} onChange={e=>patchURL(e.target.value)} placeholder="https://example.com"/></label>
      {hostPreview&&<p className="bm-url-preview">实际主机：<strong dir="ltr">{hostPreview}</strong>{url.trim()!==urlPreview&&<small>保存为：<bdi>{urlPreview}</bdi></small>}</p>}
      <label>标题<input value={title} onChange={e=>T(e.target.value)} placeholder="留空时使用实际域名"/></label>
      <div className="bm-fieldline"><label>文件夹<select aria-label="文件夹" value={folder} onChange={e=>F(e.target.value)}>{folder&&!snapshot.folders.some(f=>f.id===folder)&&<option value={folder} disabled>原文件夹已移除，请重选</option>}<FolderOptions folders={snapshot.folders}/></select></label>
      <button type="button" className="bm-icon" title="就地创建子文件夹" aria-label="就地创建子文件夹" aria-expanded={showFolder} onClick={()=>SF(!showFolder)}><FolderPlus/></button></div>
      {showFolder&&<div className="bm-fieldline"><label>新文件夹名称<input value={newFolder} onChange={e=>NF(e.target.value)} placeholder="在所选目录下创建"/></label><button type="button" className="bm-btn" disabled={busy||!newFolder.trim()} onClick={createFolder}>创建文件夹</button></div>}
      <div className="bm-fieldline"><label>标签<input list="bm-existing-tags" value={pending} onChange={e=>P(e.target.value)} placeholder="输入标签，按回车添加" onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();S(names(tags,pending));P('')}}}/></label><button type="button" className="bm-btn" onClick={()=>{S(names(tags,pending));P('')}} disabled={!pending.trim()}>加入标签</button></div>
      <datalist id="bm-existing-tags">{snapshot.tags.map(t=><option key={t.id} value={t.name}/>)}</datalist>
      {!!tags.length&&<div className="bm-tags">{tags.map(tag=><button className="bm-chip" type="button" key={tag} aria-label={'移除标签 '+tag} onClick={()=>S(tags.filter(t=>t!==tag))}>{tag}<X size={14}/></button>)}</div>}
      <details className="bm-details"><summary>更多选项：备注、图标与封面</summary>
        <label>备注<textarea value={note} onChange={e=>N(e.target.value)} rows={3}/></label>
        <div key={imageKey}><ImageFields kind="icon" value={icon} hasExisting={!!record?.iconId} onChange={I} onPendingChange={setIconPending}/><ImageFields kind="cover" value={cover} hasExisting={!!record&&!!effectiveCoverId(record)} onChange={C} onPendingChange={setCoverPending}/></div>
      </details>
      {liveDup&&<section className="bm-notice" aria-label="重复收藏" role="alert"><strong>这个网址已经收藏</strong><p>{liveDup.deletedAt?'回收站 · ':''}{pathOf(liveDup.folderId,snapshot.folders).map(f=>f.name).join(' / ')||'未分类'} · {liveDup.title}</p>
        <div className="bm-actions"><button type="button" className="bm-btn" onClick={()=>{onClose();onLocate(liveDup.id)}}>查看已有</button>
        {liveDup.deletedAt?<button type="button" className="bm-btn" disabled={busy} onClick={()=>resolveDuplicate('restore')}>恢复已有收藏</button>:!!names(tags,pending).length&&<button type="button" disabled={busy} className="bm-btn" onClick={()=>resolveDuplicate('tags')}>只合并标签</button>}</div></section>}
      {err&&<p className="bm-error" role="alert">{err}</p>}{message&&<p role="status">{message}</p>}
      {!record&&<label className="bm-check"><input type="checkbox" checked={continuous} onChange={e=>CT(e.target.checked)}/>连续添加，保留目标文件夹</label>}
      <footer><button type="button" className="bm-btn" disabled={busy} onClick={close}>取消</button><button type="submit" className="bm-btn bm-primary" disabled={busy}><BookmarkPlus size={17}/>{busy?'正在保存…':'保存收藏'}</button></footer>
    </form>
  </Modal>
}
