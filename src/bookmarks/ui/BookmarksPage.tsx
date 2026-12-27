import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { ArrowDownUp, BookMarked, CheckSquare, ChevronLeft, ChevronRight, FolderTree, PanelsTopLeft, LayoutGrid, List, MoreHorizontal, Plus, Search, X } from 'lucide-react'
import type { RegisterLeaveGuard } from '../../navigation'
import { filterBookmarks, type Bookmark, type BookmarkSnapshot, type BulkAction, type BulkUndo, type CollectionFilter, type Selection } from '../model'
import { applyBulk, clearVisits, moveBookmarkBefore, undoBulk, movePin, recordVisit, setPreferences, subscribeSnapshot, togglePin } from '../repository'
import { CheckPanel, TransferPanel, useSiteIcons, DuplicateReviewPanel, LinkReviewPanel, SiteIconActions } from '../transferUi'
import { BookmarkEditor } from './BookmarkEditor'
import { Directory, ManageDialog, type Location, type Manage } from './Directory'
import { BookmarkCards, QuickAccess } from './BookmarkCards'
import { BulkOrganizeDialog, OpenSitesDialog } from './BulkOrganizeDialog'
import { errorText, Modal, PAGE_SIZE, pathOf, selectionOf } from './shared'
import './bookmarks.css'
import './bookmark-organize.css'

type ReviewedSelection=Selection & {originalTitle?:string;originalFolder?:string}
type Overlay = {kind:'edit';record:Bookmark|null}|{kind:'item';record:Bookmark}|{kind:'directory'}|{kind:'manage';value:Manage}|{kind:'menu'}|{kind:'prefs'}|{kind:'transfer';mode:'import'|'export'}|{kind:'check';records:Bookmark[]}|{kind:'copy';url:string}|{kind:'bulk';selection:Selection[];mode:'move'|'tags'|'purge';initialTarget?:string|null}|{kind:'open';selection?:Selection[];folder?:string|null}|{kind:'similar'|'review'|'bulk-more'|'selected'}
const viewNames={all:'全部收藏',unfiled:'未分类',recent:'最近访问',trash:'回收站',folder:'文件夹',tag:'标签'}
const checkNames={reachable:'可访问',missing:'可能失效',restricted:'需登录或受限',unknown:'无法确认'}
function useSmall(){
  const [small,set]=useState(()=>matchMedia('(max-width: 899px)').matches)
  useEffect(()=>{const m=matchMedia('(max-width: 899px)'),listener=()=>set(m.matches);m.addEventListener('change',listener);return()=>m.removeEventListener('change',listener)},[]);return small
}
export default function BookmarksPage({registerLeaveGuard}:{registerLeaveGuard:RegisterLeaveGuard}) {
  const [snapshot,S]=useState<BookmarkSnapshot|null>(null),[loadError,LE]=useState(''),[retry,R]=useState(0)
  const [location,L]=useState<Location>({view:'all'}),[search,Q]=useState(''),[query,SQ]=useState(''),[recursive,RC]=useState(true),[global,GL]=useState(false)
  const [sort,ST]=useState<CollectionFilter['sort']>('added'),[page,PG]=useState(0),small=useSmall()
  const [selecting,SB]=useState(false),[selection,SEL]=useState<Map<string,ReviewedSelection>>(new Map())
  const [overlay,O]=useState<Overlay|null>(null),[notice,N]=useState(''),[err,E]=useState(''),[undo,U]=useState<Selection[]>([])
  const [undoToken,UT]=useState<BulkUndo|null>(null),[resultFolder,RF]=useState<Location|null>(null),[groupClosed,GC]=useState<Set<string|null>>(()=>new Set()),[reviewPage,RP]=useState(0)
  const anchor=useRef<string|null>(null),dragItems=useRef<{rows:Selection[];generation:number}|null>(null),[dragCount,DC]=useState(0)
  const [located,LO]=useState<string|null>(null),[locateRequest,LR]=useState<string|null>(null)
  const dirty=useRef(false),actionLock=useRef(false),[busy,B]=useState(false)
  const onDirty=useCallback((value:boolean)=>{dirty.current=value},[])
  const close=useCallback(()=>{dirty.current=false;O(null)},[])
  const queueIcon=useSiteIcons(snapshot)
  useEffect(()=>{LE('');const unsub=subscribeSnapshot(S,e=>LE(errorText(e)));return unsub},[retry])
  useEffect(()=>{const guard=()=>!dirty.current||window.confirm('离开网络收藏中心并放弃未保存的内容？');registerLeaveGuard(guard)
    const unload=(e:BeforeUnloadEvent)=>{if(dirty.current){e.preventDefault();e.returnValue=''}}
    window.addEventListener('beforeunload',unload)
    return()=>{registerLeaveGuard(null);window.removeEventListener('beforeunload',unload)}
  },[registerLeaveGuard])
  useEffect(()=>{const id=setTimeout(()=>SQ(search.trim()),140);return()=>clearTimeout(id)},[search])
  useEffect(()=>{if(!small&&overlay?.kind==='directory')O(null)},[small,overlay])
  const view=location.view, fid=location.id??null
  const effectiveView=view==='folder'&&global?'all':view
  const filter=useMemo<CollectionFilter>(()=>({view:effectiveView,query,folderId:fid,tagId:location.id,includeDescendants:recursive,sort}),[effectiveView,query,fid,location.id,recursive,sort])
  const matches=useMemo(()=>snapshot?filterBookmarks(snapshot,filter):[],[snapshot,filter])
  const pinned=useMemo(()=>snapshot?snapshot.bookmarks.filter(b=>!b.deletedAt&&b.pinnedOrder!==null).sort((a,b)=>a.pinnedOrder!-b.pinnedOrder!||a.id.localeCompare(b.id)):[],[snapshot])
  const pages=Math.max(1,Math.ceil(matches.length/PAGE_SIZE)), visiblePage=Math.min(pages-1,page),shown=useMemo(()=>matches.slice(visiblePage*PAGE_SIZE,(visiblePage+1)*PAGE_SIZE),[matches,visiblePage])
  const selected=useMemo(()=>[...selection.values()],[selection])
  const ids=useMemo(()=>new Set(matches.map(b=>b.id)),[matches])
  const byId=useMemo(()=>new Map(snapshot?.bookmarks.map(b=>[b.id,b])),[snapshot])
  const names=useMemo(()=>new Map(snapshot?.folders.map(f=>[f.id,f.name])),[snapshot])
  const grouped=useMemo(()=>{const g=new Map<string|null,Bookmark[]>();for(const b of shown){const a=g.get(b.folderId)??[];a.push(b);g.set(b.folderId,a)}return [...g]},[shown])
  const reviewed=selected.slice(reviewPage*PAGE_SIZE,(reviewPage+1)*PAGE_SIZE)
  const collapsed=!!snapshot?.preferences.directoryCollapsed
  const path=useMemo(()=>snapshot&&view==='folder'?pathOf(fid,snapshot.folders):[],[snapshot,view,fid])
  const title=view==='folder'?path.at(-1)?.name??'目录已移除':view==='tag'?snapshot?.tags.find(t=>t.id===fid)?.name??'标签已移除':viewNames[view]
  useEffect(()=>{
    if(!snapshot||!location.id)return
    const gone=location.view==='folder'?!snapshot.folders.some(f=>f.id===location.id):location.view==='tag'?!snapshot.tags.some(t=>t.id===location.id):false
    if(gone){L({view:'all'});GL(false);PG(0);LO(null);N(previous=>previous.startsWith('已撤销整理')?previous:'原目录或标签已移除，已返回全部收藏。原选择不会扩大。')}
  },[location,snapshot])
  // A locator targets a stable ID, even if an import/restore publishes after the dialog closes.
  useEffect(()=>{if(!snapshot||!locateRequest)return;const b=snapshot.bookmarks.find(x=>x.id===locateRequest);if(!b)return
    const dest:Location=b.deletedAt?{view:'trash'}:{view:'all'}, rows=filterBookmarks(snapshot,{view:dest.view,sort:'added'})
    L(dest);Q('');SQ('');ST('added');GL(false);SB(false);SEL(new Map());PG(Math.max(0,Math.floor(rows.findIndex(v=>v.id===b.id)/PAGE_SIZE)));LO(b.id);LR(null)
  },[snapshot,locateRequest])
  useEffect(()=>{if(!located)return;const item=document.querySelector<HTMLElement>('[data-bookmark-id="'+CSS.escape(located)+'"]')
    if(item){item.scrollIntoView({block:'nearest'});item.querySelector<HTMLElement>('a, button')?.focus({preventScroll:true})}
  },[located,visiblePage])
  function clearSelection(){SEL(new Map());anchor.current=null;PG(0);LO(null)}
  function allowClear(){return !selection.size||window.confirm('当前已选 '+selection.size+' 项。更改范围将清空选择，是否继续？')}
  function reviewedSelection(b:Bookmark):ReviewedSelection{return {...selectionOf(b),originalTitle:b.title,originalFolder:b.folderId?(names.get(b.folderId)??'原目录已移除'):'未分类'}}
  const searchPending=search.trim()!==query
  function addRows(rows:Bookmark[]){if(searchPending)return;SEL(old=>{const m=new Map(old);for(const b of rows)if(!m.has(b.id))m.set(b.id,reviewedSelection(b));return m})}
  function classify(rows:Selection[]){L({view:'all'});Q('');SQ('');GL(false);clearSelection();SEL(new Map(rows.map(r=>{const b=byId.get(r.id);return [r.id,b?{...reviewedSelection(b),revision:r.revision}:r]})));SB(true);close();N('已选中本次新增的 '+rows.length+' 个网站，可继续分类或添加标签。')}
  function exitBulk(){SB(false);SEL(new Map());anchor.current=null;O(null)}
  function resetSearch(value:string){if(value===search||!allowClear())return;clearSelection();Q(value);if(!value)SQ('')}
  function nav(l:Location){if(!allowClear())return;L(l);if(l.view==='recent')ST('visited');Q('');SQ('');GL(false);SB(false);clearSelection();O(null)}
  function pick(b:Bookmark,range=false){if(searchPending||!ids.has(b.id))return
    if(range&&anchor.current){const from=matches.findIndex(x=>x.id===anchor.current),to=matches.findIndex(x=>x.id===b.id);if(from>=0&&to>=0){addRows(matches.slice(Math.min(from,to),Math.max(from,to)+1));return}}
    anchor.current=b.id
    if(selection.has(b.id)){SEL(old=>{const m=new Map(old);m.delete(b.id);return m})}else addRows([b])
  }
  async function action(fn:()=>Promise<unknown>,after?:()=>void){
    if(actionLock.current)return;actionLock.current=true;B(true);E('')
    try{await fn();after?.()}catch(error){E(errorText(error))}finally{actionLock.current=false;B(false)}
  }
  async function bulk(rows:Selection[],cmd:BulkAction){await action(async()=>{
    const result=await applyBulk(rows,cmd),{items,unfiled,changed,unchanged}=result
    U(cmd.kind==='trash'?items:[]);UT(cmd.kind==='trash'||cmd.kind==='restore'?null:result.undo??null);RF(null)
    if(cmd.kind==='move'||cmd.kind==='move-new'){const target=cmd.kind==='move'?cmd.folderId:result.createdFolder?.id
      const name=cmd.kind==='move-new'?result.createdFolder?.name??cmd.name:target?(names.get(target)??'目标文件夹'):'未分类'
      RF(target?{view:'folder',id:target}:{view:'unfiled'});N('已将 '+changed+' 个网站移至'+name+(unchanged?'；'+unchanged+' 项已在目标中':''))
    }else if(cmd.kind==='tag-edit'||cmd.kind==='tag-add'||cmd.kind==='tag-remove'){N('已更新 '+changed+' 个网站的标签'+(unchanged?'；'+unchanged+' 项无需变更':'')+'，原目录未变。')}
    else{const verb=cmd.kind==='trash'?'移入回收站':cmd.kind==='restore'?'恢复':'永久删除';N('已'+verb+'：'+changed+' 条'+(unfiled?'；原文件夹已不存在，已转入未分类：'+unfiled+' 条。':''))}
    exitBulk();close()
  })}
  function bulkDialog(mode:'move'|'tags'|'purge',rows:Selection[],initialTarget?:string|null){E('');O({kind:'bulk',mode,selection:[...rows],initialTarget})}
  function startDrag(e:DragEvent,b:Bookmark){if(!snapshot||small||b.deletedAt){e.preventDefault();return}
    const rows=selecting&&selection.has(b.id)?[...selected]:[selectionOf(b)];dragItems.current={rows,generation:snapshot.generation};DC(rows.length)
    e.dataTransfer.clearData();e.dataTransfer.setData('application/x-orbit-bookmarks',String(rows.length));e.dataTransfer.effectAllowed='move'
  }
  function endDrag(){dragItems.current=null;DC(0)}
  function dropFolder(id:string|null,e:DragEvent){if(!dragItems.current||!e.dataTransfer.types.includes('application/x-orbit-bookmarks'))return
    e.preventDefault();const {rows}=dragItems.current;endDrag()
    // A real internal drag is already the user's explicit move command. Same transactional operation as the dialog.
    const target=snapshot?.folders.find(f=>f.id===id)
    void bulk(rows,{kind:'move',folderId:id,folderRevision:target?.revision})
  }
  function reorder(b:Bookmark,before:Bookmark|null,generation:number,version:Selection=selectionOf(b)){if(sort!=='manual'&&!window.confirm('当前不是手动排序。切换为手动排序并调整此目录内的顺序？'))return
    void action(()=>moveBookmarkBefore(version,before?selectionOf(before):null,b.folderId,generation),()=>{close();ST('manual');N('已更新同目录手动顺序，快捷置顶顺序不变。')})
  }
  function dropBefore(e:DragEvent,b:Bookmark){const drag=dragItems.current;if(!drag||!e.dataTransfer.types.includes('application/x-orbit-bookmarks'))return;e.preventDefault()
    endDrag();if(drag.rows.length!==1){E('同目录排序一次仅移动一个网站。批量移动请拖到目录。');return}
    const first=drag.rows[0],record=byId.get(first.id);if(!record||record.id===b.id)return
    if(record.folderId!==b.folderId){E('只能在同一目录手动排序。移动到其他目录请拖到目录名称。');return}
    reorder(record,b,drag.generation,first)
  }
  async function copy(url:string){try{await navigator.clipboard.writeText(url);N('网址已复制');close()}catch{O({kind:'copy',url})}}
  const visit=(b:Bookmark)=>{void recordVisit(b.id).catch(()=>E('已打开网站，但最近访问记录未能保存。'))}
  const pinMove=(id:string,before:string|null)=>void action(()=>movePin(id,before),()=>{N('快捷顺序已更新');close()})
  const editorOpen=(record:Bookmark|null)=>{N('');E('');O({kind:'edit',record})}
  if(!snapshot&&loadError)return <section role="alert"><h2>暂时无法读取收藏</h2><p>{loadError}</p><button className="bm-btn" onClick={()=>R(v=>v+1)}>重新读取</button></section>
  if(!snapshot)return <p role="status">正在打开本地收藏…</p>
  const s=snapshot,prefs=s.preferences
  const directory=<Directory onDropFolder={dropFolder} onReview={()=>O({kind:'review'})} onOpenFolder={folder=>O({kind:'open',folder})} snapshot={s} location={location} onSelect={nav} onManage={value=>O({kind:'manage',value})}/>
  const setPref=(v:Parameters<typeof setPreferences>[0])=>void action(()=>setPreferences(v))
  const item=overlay?.kind==='item'?s.bookmarks.find(b=>b.id===overlay.record.id):undefined
  const itemSel=item?[selectionOf(item)]:[],pinIndex=item?pinned.findIndex(b=>b.id===item.id):-1
  const cards=(rows:Bookmark[])=><BookmarkCards items={rows} snapshot={s} selected={selection} selecting={selecting} onSelect={pick} onMenu={record=>O({kind:'item',record})} onVisit={visit} located={located} onDrag={!small?startDrag:undefined} onDragEnd={endDrag} onDropBefore={!small&&view!=='trash'?dropBefore:undefined}/>
  const folderMembers=item?filterBookmarks(s,{view:item.folderId?'folder':'unfiled',folderId:item.folderId,sort:'manual'}):[],orderIndex=item?folderMembers.findIndex(b=>b.id===item.id):-1
  const checkSelected=()=>{const changed=selected.find(r=>byId.get(r.id)?.revision!==r.revision||byId.get(r.id)?.deletedAt!==null);if(changed){E('「'+(changed.originalTitle??changed.id)+'」已变更，请重新核对，未开始链接检查。');return}E('');O({kind:'check',records:selected.flatMap(r=>byId.get(r.id)??[])})}
  const status=<section aria-label="操作反馈" className="bm-feedback" hidden={!notice&&!err&&!undo.length&&!undoToken}>
    {err&&<p role="alert" className="bm-error">{err}</p>}{notice&&<span role="status">{notice}</span>}
    {resultFolder&&<button className="bm-btn" onClick={()=>nav(resultFolder)}>查看文件夹</button>}
    {undoToken&&<button className="bm-btn" disabled={busy} onClick={()=>action(async()=>{const {changed,removedFolder}=await undoBulk(undoToken);if(removedFolder&&view==='folder'&&fid===undoToken.createdFolder?.id){L({view:'all'});Q('');SQ('');GL(false);PG(0)}UT(null);RF(null);N('已撤销整理，恢复 '+changed+' 个网站的原状态。')})}>撤销</button>}
    {!!undo.length&&<button className="bm-btn" disabled={busy} onClick={()=>bulk(undo,{kind:'restore'})}>撤销移入回收站</button>}
    <button className="bm-icon" aria-label="关闭反馈" onClick={()=>{N('');E('');U([]);RF(null);UT(null)}}><X/></button>
  </section>
  return <section className="bm-page" aria-label="网络收藏中心">
    <header className="bm-heading"><div><span className="bm-kicker">BOOKMARKS / PERSONAL COLLECTION</span><h2>网络收藏中心</h2><p>收好常用的网站，下次从这里出发。</p></div>
      <div className="bm-head-actions"><div className="bm-search"><Search/><input aria-label="搜索收藏" placeholder="搜索标题、网址、标签…" value={search} onChange={e=>resetSearch(e.target.value)}/>{search&&<button className="bm-icon" aria-label="清除搜索" onClick={()=>resetSearch('')}><X/></button>}</div>
      <button className="bm-btn bm-primary" onClick={()=>editorOpen(null)}><Plus size={17}/>添加收藏</button>
      <button className="bm-btn" aria-pressed={selecting} onClick={()=>selecting?exitBulk():SB(true)}><CheckSquare size={16}/>{selecting?'退出批量':'批量处理'}</button>
      <button className="bm-icon" title="收藏中心更多" aria-label="收藏中心更多" onClick={()=>O({kind:'menu'})}><MoreHorizontal/></button></div>
    </header>
    {loadError&&<section className="bm-feedback" role="alert"><p>收藏列表暂未同步，草稿会保留。{loadError}</p><button className="bm-btn" onClick={()=>R(v=>v+1)}>重新读取</button></section>}
    {status}
    <QuickAccess selecting={selecting} selected={selection} onSelect={pick} items={selecting?pinned.filter(b=>ids.has(b.id)):pinned} collapsed={prefs.quickCollapsed} onCollapse={()=>setPref({quickCollapsed:!prefs.quickCollapsed})} onVisit={visit} onMove={pinMove} onMenu={record=>O({kind:'item',record})}/>
    <div className={'bm-layout'+((collapsed&&!dragCount)||small?' bm-flat':'')}>
      {!small&&(!collapsed||!!dragCount)&&directory}
      <div className="bm-collection">
        <div className="bm-topline"><button className="bm-icon" title={small?'打开收藏目录':collapsed?'展开收藏目录':'收起收藏目录'} aria-label={small?'打开收藏目录':collapsed?'展开收藏目录':'收起收藏目录'} aria-expanded={small?overlay?.kind==='directory':!collapsed} onClick={()=>small?O({kind:'directory'}):setPref({directoryCollapsed:!collapsed})}><FolderTree/></button>
          {view==='folder'&&<button className="bm-crumb" onClick={()=>nav({view:'all'})}>全部 /</button>}
          {path.slice(0,-1).map(f=><button key={f.id} className="bm-crumb" onClick={()=>nav({view:'folder',id:f.id})}>{f.name} /</button>)}
          <h3>{global?'全库搜索':title}</h3><small>{matches.length} 条</small>
        </div>
        {dragCount>0&&<p role="status" className="bm-drag-caption">正在拖动 {dragCount} 个网站 · 放到左侧目录以移动，Esc 取消</p>}
        <div className="bm-tools"><label className="bm-sort"><ArrowDownUp size={15}/><select aria-label="收藏排序" value={sort} onChange={e=>{ST(e.target.value as CollectionFilter['sort']);PG(0)}}><option value="added">最近添加</option><option value="modified">最近修改</option><option value="visited">最近访问</option><option value="name">按名称</option><option value="manual">手动排序</option></select></label>
          {view==='folder'&&<><label className="bm-check"><input type="checkbox" checked={recursive} disabled={global} onChange={e=>{if(allowClear()){RC(e.target.checked);clearSelection()}}}/>含子目录</label><label className="bm-check"><input type="checkbox" checked={global} onChange={e=>{if(allowClear()){GL(e.target.checked);clearSelection()}}}/>全库搜索</label></>}
          <div className="bm-display" role="group" aria-label="收藏布局">{([['cards','卡片视图','卡片',LayoutGrid],['list','紧凑列表','列表',List],['navigation','导航模式','导航',PanelsTopLeft]] as const).map(([value,label,short,Icon])=><button key={value} className="bm-icon" title={label} aria-label={label} aria-pressed={prefs.view===value} onClick={()=>setPref({view:value})}><Icon size={17}/><span>{short}</span></button>)}</div>
        </div>
        {shown.length?(prefs.view==='navigation'?<div className="bm-navgroups">{grouped.map(([id,rows])=><section key={id??'unfiled'}><button className="bm-group-toggle" aria-expanded={!groupClosed.has(id)} onClick={()=>GC(old=>{const next=new Set(old);if(next.has(id))next.delete(id);else next.add(id);return next})}><FolderTree size={17}/>{id?pathOf(id,s.folders).map(f=>f.name).join(' / '):'未分类'} <small>{rows.length} 项（本页）</small></button>{!groupClosed.has(id)&&cards(rows)}</section>)}</div>:cards(shown)):
          <div className="bm-empty"><BookMarked/><h3>{view==='trash'?'回收站中没有匹配的收藏':query?'没有找到匹配的网站':view==='all'?'收藏你的第一个网站':'这里还没有收藏'}</h3><p>{view==='trash'?'移入回收站的收藏可以在这里恢复。':query?'试试域名、标题中的词，或清除搜索条件。':'从常用网站开始，也可以导入浏览器导出的书签文件。'}</p>
            {query?<button className="bm-btn" onClick={()=>resetSearch('')}>清除搜索条件</button>:view!=='trash'&&<div className="bm-actions"><button className="bm-btn bm-primary" onClick={()=>editorOpen(null)}>添加第一个网站</button><button className="bm-btn" onClick={()=>O({kind:'transfer',mode:'import'})}>导入浏览器书签</button></div>}
          </div>}
        {pages>1&&<nav className="bm-pages" aria-label="收藏分页"><button className="bm-icon" aria-label="上一页" disabled={!visiblePage} onClick={()=>PG(visiblePage-1)}><ChevronLeft/></button><span>第 {visiblePage+1} / {pages} 页</span><button className="bm-icon" aria-label="下一页" disabled={visiblePage>=pages-1} onClick={()=>PG(visiblePage+1)}><ChevronRight/></button></nav>}
        {selecting&&<section className={'bm-bulkbar'+(view==='trash'?' bm-bulk-trash':'')} aria-label="批量操作"><div className="bm-actions"><strong aria-live="polite">已选 {selected.length} 项</strong>
          <button className="bm-btn" disabled={!selected.length} onClick={()=>{RP(0);O({kind:'selected'})}}>核对所选</button><button className="bm-crumb" onClick={exitBulk}>完成</button></div>
          <div className="bm-actions bm-selection-actions"><button className="bm-btn" disabled={searchPending} onClick={()=>addRows(shown)}>选择本页</button><button className="bm-btn" disabled={searchPending} onClick={()=>addRows(matches)}>选择全部匹配 {matches.length} 项</button><button className="bm-btn" onClick={()=>{SEL(new Map());anchor.current=null}} disabled={!selected.length}>取消选择</button></div>
          <div className="bm-actions">{view==='trash'?<><button className="bm-btn" disabled={!selected.length||busy} onClick={()=>bulk(selected,{kind:'restore'})}>恢复所选</button><button className="bm-btn bm-danger" disabled={!selected.length} onClick={()=>bulkDialog('purge',selected)}>永久删除所选</button></>:<><button className="bm-btn bm-primary" disabled={!selected.length} onClick={()=>bulkDialog('move',selected)}>移动到</button><button className="bm-btn" disabled={!selected.length} onClick={()=>bulkDialog('tags',selected)}>标签</button><button className="bm-btn" onClick={()=>O({kind:'bulk-more'})}>更多</button></>}</div>
        </section>}
      </div>
    </div>
    {overlay?.kind==='edit'&&<BookmarkEditor onClassify={classify} snapshot={s} record={overlay.record} folderId={view==='folder'?fid:null} onClose={close} onDirty={onDirty} notify={N} onLocate={LR} onSave={(b,queue)=>{N('收藏已保存');if(queue)queueIcon(b)}}/>}
    {overlay?.kind==='directory'&&small&&<Modal title="收藏目录" onClose={close}>{directory}</Modal>}
    {overlay?.kind==='manage'&&<ManageDialog snapshot={s} manage={overlay.value} close={close} onDirty={onDirty} notify={N}/>}
    {overlay?.kind==='transfer'&&<TransferPanel onClassify={classify} snapshot={s} initialTab={overlay.mode} folderId={view==='folder'?fid:null} onClose={close} onLocate={id=>{close();LR(id)}} onDirty={onDirty}/>}
    {overlay?.kind==='similar'&&<DuplicateReviewPanel snapshot={s} onClose={close} onEdit={editorOpen}/>}
    {overlay?.kind==='review'&&<LinkReviewPanel snapshot={s} onClose={close} onEdit={editorOpen}/>}
    {overlay?.kind==='open'&&<OpenSitesDialog snapshot={s} folder={overlay.folder} selection={overlay.selection} close={close} visit={visit}/>}
    {overlay?.kind==='bulk-more'&&<Modal title="更多批量操作" onClose={close}><p>当前选择 {selected.length} 个网站</p><div className="bm-menu"><button disabled={searchPending} onClick={()=>{addRows(shown);close()}}>选择本页</button><button disabled={searchPending} onClick={()=>{addRows(matches);close()}}>选择全部匹配 {matches.length} 项</button><button disabled={!selected.length} onClick={()=>{SEL(new Map());close()}}>取消选择</button><button disabled={!selected.length} onClick={checkSelected}>检查所选链接</button><button disabled={!selected.length} onClick={()=>O({kind:'open',selection:selected})}>打开所选网站</button><button disabled={!selected.length||busy} onClick={()=>bulk(selected,{kind:'trash'})}>所选移入回收站</button></div>{err&&<p role="alert">{err}</p>}</Modal>}
    {overlay?.kind==='selected'&&<Modal title="核对已选网站" onClose={close}><p>已选 {selected.length} 项 · 保留选择时的记录版本</p><ul className="bm-review-list">{reviewed.map(r=>{const b=byId.get(r.id);return <li key={r.id}><div><strong>{r.originalTitle??b?.title??r.id}</strong><small>原目录：{r.originalFolder??(b?.folderId?names.get(b.folderId):'未分类')}{b?.revision!==r.revision?' · 已变更，请重新选择':''}</small></div><button className="bm-btn" onClick={()=>{SEL(old=>{const m=new Map(old);m.delete(r.id);return m});if(reviewPage&&reviewPage*PAGE_SIZE>=selected.length-1)RP(reviewPage-1)}}>移除</button></li>})}</ul>
      {selected.length>PAGE_SIZE&&<div className="bm-pages"><button className="bm-btn" disabled={!reviewPage} onClick={()=>RP(reviewPage-1)}>上一组</button><span>{reviewPage+1} / {Math.ceil(selected.length/PAGE_SIZE)}</span><button className="bm-btn" disabled={(reviewPage+1)*PAGE_SIZE>=selected.length} onClick={()=>RP(reviewPage+1)}>下一组</button></div>}</Modal>}
    {overlay?.kind==='check'&&<CheckPanel records={overlay.records} onClose={close}/>}
    {overlay?.kind==='copy'&&<Modal title="手动复制网址" onClose={close}><p>浏览器未允许直接复制，请选中下方网址后复制。</p><input aria-label="待复制网址" data-initial-focus readOnly value={overlay.url} onFocus={e=>e.target.select()}/></Modal>}
    {overlay?.kind==='menu'&&<Modal title="收藏中心更多" onClose={close}><div className="bm-menu">
      <button onClick={()=>O({kind:'transfer',mode:'import'})}>导入浏览器书签</button><button onClick={()=>O({kind:'transfer',mode:'export'})}>导出收藏</button>
      <button onClick={()=>O({kind:'manage',value:{kind:'folder',parentId:view==='folder'?fid:null}})}>新建文件夹</button><button onClick={()=>O({kind:'prefs'})}>收藏偏好</button><button onClick={()=>O({kind:'similar'})}>相似网址复核</button><button onClick={()=>O({kind:'review'})}>链接检查</button>
    </div></Modal>}
    {overlay?.kind==='prefs'&&<Modal title="收藏偏好" onClose={close}><p>核心管理完全在本机运行，不读取浏览器历史。</p>
      <label className="bm-check"><input type="checkbox" checked={prefs.recordVisits} onChange={e=>setPref({recordVisits:e.target.checked})}/>记录从 ORBIT 打开的网站</label>
      <button className="bm-btn" onClick={()=>{if(confirm('清除从 ORBIT 打开的全部访问记录？收藏本身会保留。'))void action(clearVisits,()=>N('访问记录已清除'))}}>清除访问记录</button>
      <label className="bm-check"><input type="checkbox" checked={prefs.autoIcons} onChange={e=>{const enable=e.target.checked;if(!enable||confirm('启用后，新添加或更改网址时会直接联系目标站点获取图标，可能向该站点透露你的访问地址。不会使用第三方代理。是否开启？'))setPref({autoIcons:enable})}}/>自动获取站点图标</label>
      {err&&<p role="alert" className="bm-error">{err}</p>}
    </Modal>}
    {overlay?.kind==='item'&&<Modal title={item?'收藏操作':'收藏已变更'} onClose={close}>{item?<><p><strong>{item.title}</strong></p><p className="bm-site-url"><bdi>{item.canonicalUrl}</bdi></p>
      <p>链接检查：{item.check?checkNames[item.check.status]+' · '+new Date(item.check.checkedAt).toLocaleString()+' · '+item.check.reason:'未检查'}</p>
      <div className="bm-menu"><button onClick={()=>copy(item.canonicalUrl)}>复制网址</button>
        {!item.deletedAt?<><button onClick={()=>editorOpen(item)}>编辑收藏</button><button onClick={()=>action(()=>togglePin(item.id,item.revision),()=>{N(item.pinnedOrder===null?'已置顶到快捷访问':'已取消置顶');close()})}>{item.pinnedOrder===null?'置顶到快捷访问':'取消置顶'}</button>
        <SiteIconActions record={item} enabled={prefs.autoIcons} notify={N}/>
        <button disabled={orderIndex<=0} onClick={()=>reorder(item,folderMembers[orderIndex-1],s.generation)}>目录内前移一位</button><button disabled={orderIndex<0||orderIndex===folderMembers.length-1} onClick={()=>reorder(item,folderMembers[orderIndex+2]??null,s.generation)}>目录内后移一位</button>
        {pinIndex>=0&&<><button disabled={pinIndex===0} onClick={()=>pinMove(item.id,pinned[pinIndex-1].id)}>快捷前移一位</button><button disabled={pinIndex===pinned.length-1} onClick={()=>pinMove(item.id,pinned[pinIndex+2]?.id??null)}>快捷后移一位</button></>}
        <button onClick={()=>bulkDialog('move',itemSel)}>移动收藏</button><button onClick={()=>O({kind:'check',records:[item]})}>检查链接</button>
        <button onClick={()=>bulk(itemSel,{kind:'trash'})}>移入回收站</button></>:<><button onClick={()=>bulk(itemSel,{kind:'restore'})}>恢复收藏</button><button className="bm-danger" onClick={()=>bulkDialog('purge',itemSel)}>永久删除</button></>}
      </div></>:<p>此条目已不存在。请返回列表。</p>}{err&&<p role="alert" className="bm-error">{err}</p>}</Modal>}
    {overlay?.kind==='bulk'&&<BulkOrganizeDialog snapshot={s} selection={overlay.selection} mode={overlay.mode} initialTarget={overlay.initialTarget} close={close} busy={busy} error={err} submit={cmd=>void bulk(overlay.selection,cmd)}/>}
  </section>
}
