import { useMemo, useState } from 'react'
import { Check, ChevronDown, FolderPlus, FolderSearch, Minus } from 'lucide-react'
import { nameKey, type BookmarkSnapshot, type BulkAction, type Selection } from '../model'
import { Modal, orderedFolders, safeStoredUrl } from './shared'

/** Keep the reviewed directory/tag versions rather than silently replacing a stale target. */
export function BulkOrganizeDialog({snapshot,selection,mode,initialTarget,close,submit,busy,error}:{snapshot:BookmarkSnapshot;selection:Selection[];mode:'move'|'tags'|'purge';initialTarget?:string|null;close:()=>void;submit:(cmd:BulkAction)=>void;busy:boolean;error:string}){
  const [base]=useState(snapshot),[dest,D]=useState<string|null>(initialTarget??null),[search,Q]=useState(''),[creating,C]=useState(false),[newName,N]=useState(''),[folded,F]=useState<Set<string>>(()=>new Set())
  const [changes,H]=useState<Map<string,boolean>>(()=>new Map()),[input,I]=useState('')
  const rows=useMemo(()=>{const map=new Map(base.bookmarks.map(b=>[b.id,b]));return selection.flatMap(s=>map.get(s.id)??[])},[base,selection])
  const folders=useMemo(()=>{const paths=new Map<string,string>();return orderedFolders(base.folders).map(({folder,depth})=>{const parent=folder.parentId?paths.get(folder.parentId):null,path=(parent?parent+' / ':'')+folder.name;paths.set(folder.id,path);return {folder,path,depth}})},[base])
  const tags=useMemo(()=>{const counts=new Map<string,number>();for(const b of rows)for(const id of b.tagIds)counts.set(id,(counts.get(id)??0)+1)
    return base.tags.map(tag=>({name:tag.name,key:tag.key,id:tag.id,revision:tag.revision,count:counts.get(tag.id)??0}))},[base,rows])
  const target=folders.find(f=>f.folder.id===dest),n=selection.length,same=creating?0:rows.filter(b=>b.folderId===dest).length
  const cmd:BulkAction=creating?{kind:'move-new',name:newName.trim(),parentId:dest,parentRevision:target?.folder.revision}:{kind:'move',folderId:dest,folderRevision:target?.folder.revision}
  const newTags=input.split(/[、,，;；\n]/u).map(x=>x.trim()).filter(Boolean)
  const byKey=new Map(tags.map(t=>[t.key,t])),adds=new Map<string,string>(),removes=new Map<string,string>()
  for(const [key,yes] of changes){const tag=byKey.get(key);if(tag)(yes?adds:removes).set(key,tag.name)}
  for(const name of newTags){const key=nameKey(name);adds.set(key,name);removes.delete(key)}
  const addIds=[...adds.keys()].map(k=>byKey.get(k)?.id),rmIds=new Set([...removes.keys()].map(k=>byKey.get(k)?.id))
  const tagCount=rows.filter(b=>addIds.some(id=>!id||!b.tagIds.includes(id))||b.tagIds.some(id=>rmIds.has(id))).length
  const liveAction=()=>{const expectedTags=[...new Set([...adds.keys(),...removes.keys()])].flatMap(k=>{const t=byKey.get(k);return t?[{id:t.id,revision:t.revision}]:[]})
    submit({kind:'tag-edit',add:[...adds.values()],remove:[...removes.values()],expectedTags})}
  const kids=new Set(folders.map(x=>x.folder.parentId)),hidden=new Set<string>()
  const match=folders.filter(x=>{if(search.trim())return nameKey(x.path).includes(nameKey(search))
    if(x.folder.parentId&&(folded.has(x.folder.parentId)||hidden.has(x.folder.parentId))){hidden.add(x.folder.id);return false}return true})
  return <Modal title={mode==='tags'?'批量标签':mode==='purge'?'永久删除收藏':'移动到文件夹'} onClose={close} busy={busy}>
    {mode==='move'?<>
      <p>选择现有目录，或先选上级目录，再就地新建。</p>
      <label>查找目标目录<input data-initial-focus aria-label="搜索目标目录" value={search} onChange={e=>Q(e.target.value)} placeholder="输入名称或完整路径"/></label>
      <div className="bm-dest-list" role="group" aria-label="目标目录树">
        {(!search||'未分类'.includes(search))&&<button className="bm-btn" aria-pressed={dest===null} onClick={()=>D(null)}>{dest===null&&<Check size={14}/>}未分类</button>}
        {match.map(({folder,path,depth})=><div key={folder.id} className="bm-dest-row" style={{paddingInlineStart:Math.min(depth,5)*8}}>{kids.has(folder.id)&&!search.trim()&&<button className="bm-icon" aria-label={(folded.has(folder.id)?'展开目录 ':'折叠目录 ')+path} aria-expanded={!folded.has(folder.id)} onClick={()=>F(old=>{const next=new Set(old);if(next.has(folder.id))next.delete(folder.id);else next.add(folder.id);return next})}><ChevronDown size={14}/></button>}<button aria-pressed={dest===folder.id} className="bm-btn" onClick={()=>D(folder.id)}>{dest===folder.id&&<Check size={14}/>}<span>{path}</span></button></div>)}
        {!match.length&&!!search&&<p><FolderSearch size={16}/> 没有匹配的文件夹</p>}
      </div>
      <button type="button" aria-expanded={creating} className="bm-btn" onClick={()=>C(!creating)}><FolderPlus size={16}/> 就地新建文件夹 <ChevronDown size={14}/></button>
      {creating&&<label>新文件夹名称<input value={newName} maxLength={200} onChange={e=>N(e.target.value)} placeholder="例如：学习网站"/></label>}
      <p>目标：{creating?(target?target.path+' / ':'')+(newName.trim()||'（待命名）'):target?.path??'未分类'}</p>
      <p>已选 {n} 项 · 实际移动 {n-same} 项 · 已在目标中 {same} 项</p>
      <footer><button className="bm-btn" onClick={close} disabled={busy}>取消</button><button className="bm-btn bm-primary" disabled={busy||!n||same===n||(creating&&!newName.trim())} onClick={()=>submit(cmd)}>移动 {n-same} 个网站</button></footer>
    </>:mode==='tags'?<>
      <p>只更改你指定的标签，文件夹和其他标签不变。再次点击可切换添加、移除或保持原状。</p>
      <div className="bm-tag-choices" role="group" aria-label="所选网站的标签">
      {tags.map(t=>{const override=changes.get(t.key),original=t.count===0?false:t.count===n?true:'mixed',checked=override??original
        return <button className="bm-btn" type="button" key={t.id} role="checkbox" aria-checked={checked} aria-label={t.name} onClick={()=>{
          H(old=>{const out=new Map(old);if(original==='mixed'){if(override===undefined)out.set(t.key,true);else if(override)out.set(t.key,false);else out.delete(t.key)}else if(override!==undefined)out.delete(t.key);else out.set(t.key,!original);return out})
        }}><span className="bm-mark">{checked===true?<Check size={14}/>:checked==='mixed'?<Minus size={14}/>:null}</span>{t.name}<small>{override===undefined?t.count+'/'+n:override?'将添加':'将移除'}</small></button>})}
      </div>
      <label>添加多个标签<input data-initial-focus placeholder="学习、参考资料" value={input} onChange={e=>I(e.target.value)}/></label>
      <p>已选 {n} 项 · 实际变更 {tagCount} 项 · 无需变更 {n-tagCount} 项</p>
      <footer><button className="bm-btn" disabled={busy} onClick={close}>取消</button><button className="bm-btn bm-primary" disabled={busy||!tagCount} onClick={liveAction}>应用标签更改</button></footer>
    </>:<><p>永久删除所选 {n} 项后无法恢复。仅清理这些收藏及其专属图片。</p><footer><button data-initial-focus className="bm-btn" onClick={close}>取消</button><button className="bm-btn bm-danger" disabled={busy} onClick={()=>submit({kind:'purge'})}>确认永久删除</button></footer></>}
    {error&&<p role="alert" className="bm-error">{error}</p>}
  </Modal>
}

export function OpenSitesDialog({snapshot,selection,folder,close,visit}:{snapshot:BookmarkSnapshot;selection?:Selection[];folder?:string|null;close:()=>void;visit:(b:BookmarkSnapshot['bookmarks'][number])=>void}){
  const [nested,R]=useState(false),[stage,S]=useState(0),[index,I]=useState(0),[message,M]=useState(''),[copied,C]=useState(false),[page,P]=useState(0)
  const [initial]=useState(snapshot)
  const candidates=useMemo(()=>{const ids=selection&&new Set(selection.map(s=>s.id)),included=new Set<string|null>([folder??null])
    if(nested&&folder)for(const {folder:f} of orderedFolders(initial.folders))if(f.parentId&&included.has(f.parentId))included.add(f.id)
    return initial.bookmarks.filter(b=>!b.deletedAt&&(ids?ids.has(b.id):included.has(b.folderId)))
  },[initial,selection,folder,nested])
  const records=useMemo(()=>candidates.filter(b=>safeStoredUrl(b.canonicalUrl)),[candidates]),invalid=candidates.length-records.length
  // Use live revisions as a last guard; don't open a site whose URL changed after review.
  const byId=new Map(snapshot.bookmarks.map(b=>[b.id,b])),stale=records.some(b=>byId.get(b.id)?.revision!==b.revision)||!!selection?.some(r=>byId.get(r.id)?.revision!==r.revision||byId.get(r.id)?.deletedAt!==null)
  const n=records.length,next=records.slice(index,index+5)
  const open=()=>{if(stale||!next.length)return
    for(const b of next){try{window.open(b.canonicalUrl,'_blank','noopener,noreferrer')}catch{/* browser policy; manual links remain available */}}
    I(index+next.length);S(2);M('已请求浏览器打开 '+next.length+' 个网站。无法确认是否被拦截；未打开时请逐条点击或复制网址。')
  }
  return <Modal title={selection?'打开所选网站':'打开此文件夹网站'} onClose={close}>
    {!selection&&folder&&<label className="bm-check"><input type="checkbox" checked={nested} disabled={stage!==0} onChange={e=>{R(e.target.checked);C(false);P(0)}}/>包含子目录（默认仅直接成员）</label>}
    <p>去重后共 {n} 个网站。{n>5?'每次最多请求打开 5 个。':''}</p>
    {invalid>0&&<p role="alert">已排除 {invalid} 个格式异常或不安全的网址，不会打开或复制。请编辑并核对原收藏。</p>}
    {stale&&<p role="alert">网站已变更，请关闭并重新核对。</p>}
    {message&&<p role="status">{message}</p>}
    {stage===0&&n>5?<button className="bm-btn bm-primary" disabled={stale} onClick={()=>S(1)}>确认打开范围：{n} 个网站</button>:!!next.length&&<button className="bm-btn bm-primary" disabled={stale} onClick={open}>{stage===2?'请求下一批':'请求打开'} {next.length} 个网站</button>}
    <p>也可以只打开需要的网站：</p><div className="bm-open-list">{records.slice(page*40,(page+1)*40).map(b=><div key={b.id}><a href={b.canonicalUrl} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" onClick={e=>{if(!byId.get(b.id)||byId.get(b.id)?.canonicalUrl!==b.canonicalUrl||byId.get(b.id)?.deletedAt)e.preventDefault();else visit(b)}}>{b.title}</a><small>{b.canonicalUrl}</small></div>)}</div>
    {n>40&&<div className="bm-pages"><button className="bm-btn" disabled={!page} onClick={()=>P(page-1)}>上一组网站</button><span>{page+1} / {Math.ceil(n/40)}</span><button className="bm-btn" disabled={(page+1)*40>=n} onClick={()=>P(page+1)}>下一组网站</button></div>}
    <button className="bm-btn" disabled={!n||stale} onClick={async()=>{try{await navigator.clipboard.writeText(records.map(b=>b.canonicalUrl).join('\n'));M('网址已复制')}catch{C(true)}}}>复制网址列表</button>
    {copied&&<textarea aria-label="手动复制网址列表" readOnly value={records.map(b=>b.canonicalUrl).join('\n')} onFocus={e=>e.target.select()}/>}
  </Modal>
}
