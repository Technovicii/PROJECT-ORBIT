import { useState, type DragEvent } from 'react'
import { Check, ChevronLeft, ChevronRight, ChevronsUp, ExternalLink, MoreHorizontal, Pin } from 'lucide-react'
import { effectiveCoverId, type Bookmark, type BookmarkSnapshot, type Selection } from '../model'
import { BookmarkImage } from '../transferUi'
import { InitialIcon, safeStoredUrl } from './shared'

const fmt = new Intl.DateTimeFormat('zh-CN',{dateStyle:'medium'})
export function BookmarkCards({items,snapshot,selected,selecting,onSelect,onMenu,onVisit,located,onDrag,onDropBefore,onDragEnd}:{items:Bookmark[];snapshot:BookmarkSnapshot;selected:ReadonlyMap<string,Selection>; selecting:boolean;onSelect:(b:Bookmark,range?:boolean)=>void;onMenu:(b:Bookmark)=>void;onVisit:(b:Bookmark)=>void;located:string|null;onDrag?:(e:DragEvent,b:Bookmark)=>void;onDropBefore?:(e:DragEvent,b:Bookmark)=>void;onDragEnd?:()=>void}) {
  const tagNames=new Map(snapshot.tags.map(t=>[t.id,t.name])),dirNames=new Map(snapshot.folders.map(f=>[f.id,f.name]))
  const list=snapshot.preferences.view==='list',navigation=snapshot.preferences.view==='navigation'
  return <ul aria-label="收藏结果" className={list?'bm-results bm-list':'bm-results bm-cards'}>
    {items.map(b=><li key={b.id} data-bookmark-id={b.id} className={[located===b.id?'bm-located':'',selecting?'bm-pickable':'',selecting&&selected.has(b.id)?'bm-selected':''].join(' ')}
      draggable={!!onDrag&&!b.deletedAt} onDragStart={e=>onDrag?.(e,b)} onDragEnd={onDragEnd}
      onDragOver={e=>{if(onDropBefore&&e.dataTransfer.types.includes('application/x-orbit-bookmarks'))e.preventDefault()}} onDrop={e=>onDropBefore?.(e,b)}
      onClick={e=>{if(selecting){e.preventDefault();onSelect(b,e.shiftKey)}}}>
      {selecting&&<button className="bm-select" role="checkbox" aria-checked={selected.has(b.id)} aria-label={'选择 '+b.title} onClick={e=>{e.stopPropagation();onSelect(b,e.shiftKey)}}><span className="bm-mark">{selected.has(b.id)&&<Check size={14}/>}</span></button>}
      {!selecting&&!list&&!navigation&&effectiveCoverId(b)&&<BookmarkImage imageId={effectiveCoverId(b)} className="bm-cover" fallback={null}/>}
      <div className="bm-card-head"><BookmarkImage imageId={b.iconId} className="bm-ico-image" fallback={<InitialIcon host={b.host}/>}/>
        <div className="bm-card-title">
          {selecting||b.deletedAt||!safeStoredUrl(b.canonicalUrl)?<strong title={b.title}>{b.title}</strong>:<a href={b.canonicalUrl} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" title={b.title+' · '+b.canonicalUrl} onClick={()=>onVisit(b)} onAuxClick={e=>{if(e.button===1)onVisit(b)}}>{b.title}<ExternalLink size={12}/></a>}
          <small title={b.canonicalUrl} dir="ltr">{list?b.canonicalUrl:b.host}</small>
        </div>
        {!selecting&&<button className="bm-icon" aria-label={'更多操作：'+b.title} title="更多操作" onClick={()=>onMenu(b)}><MoreHorizontal/></button>}
      </div>
      {!selecting&&!list&&!navigation&&b.note&&<p className="bm-note" title={b.note}>{b.note}</p>}
      {!selecting&&!navigation&&<div className="bm-meta">{b.pinnedOrder!==null&&<span className="bm-pin" title="已置顶"><Pin size={13}/>置顶</span>}
        {list&&<span>{b.folderId?dirNames.get(b.folderId)??'未分类':'未分类'}</span>}
        {b.tagIds.map(id=><span className="bm-tag" key={id}>{tagNames.get(id)??'标签'}</span>)}
        {list&&<time dateTime={new Date(b.updatedAt).toISOString()}>更新于 {fmt.format(b.updatedAt)}</time>}
      </div>}
    </li>)}
  </ul>
}
export function QuickAccess({items,collapsed,onCollapse,onMove,onVisit,onMenu,selected,selecting,onSelect}:{items:Bookmark[];collapsed:boolean;onCollapse:()=>void;onMove:(id:string,before:string|null)=>void;onVisit:(b:Bookmark)=>void;onMenu:(b:Bookmark)=>void;selecting:boolean;selected:ReadonlyMap<string,Selection>;onSelect:(b:Bookmark,range?:boolean)=>void}){
  const [page,setPage]=useState(0), n=16, pages=Math.max(1,Math.ceil(items.length/n)), current=Math.min(page,pages-1)
  if(!items.length)return null
  return <section className="bm-quick" aria-label="快捷访问"><button className="bm-quick-toggle" aria-expanded={!collapsed} onClick={onCollapse}><Pin size={15}/>快捷访问 <span>{items.length}</span><ChevronsUp size={14} style={{transform:collapsed?'rotate(180deg)':undefined}}/></button>
    {!collapsed&&<div className="bm-strip" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();const id=e.dataTransfer.getData('application/x-orbit-pin');if(items.some(b=>b.id===id))onMove(id,null)}}>
      {items.slice(current*n,(current+1)*n).map(b=><div key={b.id} className={"bm-quick-cell"+(selecting&&selected.has(b.id)?" bm-selected":"")} draggable={!selecting} onDragStart={e=>{e.dataTransfer.clearData();e.dataTransfer.setData('application/x-orbit-pin',b.id);e.dataTransfer.effectAllowed='move'}}
        onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();e.stopPropagation();const id=e.dataTransfer.getData('application/x-orbit-pin');if(items.some(v=>v.id===id)&&id!==b.id)onMove(id,b.id)}}>
        {selecting?<button className="bm-btn" role="checkbox" aria-label={'快捷选择 '+b.title} aria-checked={selected.has(b.id)} onClick={e=>onSelect(b,e.shiftKey)}><span className="bm-mark">{selected.has(b.id)&&<Check size={14}/>}</span>{b.title}</button>:<><a href={safeStoredUrl(b.canonicalUrl)?b.canonicalUrl:undefined} draggable={false} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" title={b.title+' · '+b.host} onClick={()=>onVisit(b)} onAuxClick={e=>{if(e.button===1)onVisit(b)}}><BookmarkImage className="bm-ico-image" imageId={b.iconId} fallback={<InitialIcon host={b.host}/>}/><span>{b.title}</span></a>
        <button className="bm-icon" aria-label={'快捷排序：'+b.title} title="排序与更多操作" onClick={()=>onMenu(b)}><MoreHorizontal size={14}/></button></>}
      </div>)}
    </div>}
    {!collapsed&&pages>1&&<div className="bm-pages"><button className="bm-icon" aria-label="前一组快捷访问" disabled={!current} onClick={()=>setPage(current-1)}><ChevronLeft/></button><span>快捷 {current+1} / {pages}</span><button className="bm-icon" aria-label="后一组快捷访问" disabled={current===pages-1} onClick={()=>setPage(current+1)}><ChevronRight/></button></div>}
  </section>
}
