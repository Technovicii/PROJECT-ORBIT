import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownUp, BookMarked, CheckSquare, ChevronLeft, ChevronRight, FolderTree, LayoutGrid, List, MoreHorizontal, Plus, Search, X } from 'lucide-react'
import type { RegisterLeaveGuard } from '../../navigation'
import { filterBookmarks, type Bookmark, type BookmarkSnapshot, type BulkAction, type CollectionFilter, type Selection } from '../model'
import { applyBulk, clearVisits, movePin, recordVisit, setPreferences, subscribeSnapshot, togglePin } from '../repository'
import { CheckPanel, TransferPanel, useSiteIcons } from '../transferUi'
import { BookmarkEditor } from './BookmarkEditor'
import { Directory, ManageDialog, type Location, type Manage } from './Directory'
import { BookmarkCards, QuickAccess } from './BookmarkCards'
import { errorText, FolderOptions, Modal, PAGE_SIZE, pathOf, selectionOf } from './shared'
import './bookmarks.css'

type Overlay = {kind:'edit';record:Bookmark|null}|{kind:'item';record:Bookmark}|{kind:'directory'}|{kind:'manage';value:Manage}|{kind:'menu'}|{kind:'prefs'}|{kind:'transfer';mode:'import'|'export'}|{kind:'check';records:Bookmark[]}|{kind:'copy';url:string}|{kind:'bulk';selection:Selection[];mode:'move'|'tags'|'purge'}
const viewNames={all:'全部收藏',unfiled:'未分类',recent:'最近访问',trash:'回收站',folder:'文件夹',tag:'标签'}
const checkNames={reachable:'可访问',missing:'可能失效',restricted:'需登录或受限',unknown:'无法确认'}
function useSmall(){
  const [small,set]=useState(()=>matchMedia('(max-width: 899px)').matches)
  useEffect(()=>{const m=matchMedia('(max-width: 899px)'),listener=()=>set(m.matches);m.addEventListener('change',listener);return()=>m.removeEventListener('change',listener)},[]);return small
}
export default function BookmarksPage({registerLeaveGuard}:{registerLeaveGuard:RegisterLeaveGuard}) {
  const [snapshot,S]=useState<BookmarkSnapshot|null>(null),[loadError,LE]=useState(''),[retry,R]=useState(0)
  const [location,L]=useState<Location>({view:'all'}),[search,Q]=useState(''),[query,SQ]=useState(''),[recursive,RC]=useState(true),[global,GL]=useState(false)
  const [sort,ST]=useState<CollectionFilter['sort']>('added'),[page,PG]=useState(0),[collapsed,CL]=useState(false),small=useSmall()
  const [selecting,SB]=useState(false),[selection,SEL]=useState<Map<string,Selection>>(new Map())
  const [overlay,O]=useState<Overlay|null>(null),[notice,N]=useState(''),[err,E]=useState(''),[undo,U]=useState<Selection[]>([])
  const [targetFolder,TF]=useState(''),[tagValue,TV]=useState(''),[located,LO]=useState<string|null>(null),[locateRequest,LR]=useState<string|null>(null)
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
  const pages=Math.max(1,Math.ceil(matches.length/PAGE_SIZE)), visiblePage=Math.min(pages-1,page),shown=matches.slice(visiblePage*PAGE_SIZE,(visiblePage+1)*PAGE_SIZE)
  const matched=useMemo(()=>new Set(matches.map(b=>b.id)),[matches])
  const selected=useMemo(()=>[...selection.values()].filter(s=>matched.has(s.id)),[selection,matched])
  const path=useMemo(()=>snapshot&&view==='folder'?pathOf(fid,snapshot.folders):[],[snapshot,view,fid])
  const title=view==='folder'?path.at(-1)?.name??'目录已移除':view==='tag'?snapshot?.tags.find(t=>t.id===fid)?.name??'标签已移除':viewNames[view]
  useEffect(()=>{
    if(!snapshot||!location.id)return
    const gone=location.view==='folder'?!snapshot.folders.some(f=>f.id===location.id):location.view==='tag'?!snapshot.tags.some(t=>t.id===location.id):false
    if(gone){L({view:'all'});GL(false);PG(0);SEL(new Map());LO(null);N('原目录或标签已移除，已返回全部收藏。')}
  },[location,snapshot])
  // A locator targets a stable ID, even if an import/restore publishes after the dialog closes.
  useEffect(()=>{if(!snapshot||!locateRequest)return;const b=snapshot.bookmarks.find(x=>x.id===locateRequest);if(!b)return
    const dest:Location=b.deletedAt?{view:'trash'}:{view:'all'}, rows=filterBookmarks(snapshot,{view:dest.view,sort:'added'})
    L(dest);Q('');SQ('');ST('added');GL(false);SB(false);SEL(new Map());PG(Math.max(0,Math.floor(rows.findIndex(v=>v.id===b.id)/PAGE_SIZE)));LO(b.id);LR(null)
  },[snapshot,locateRequest])
  useEffect(()=>{if(!located)return;const item=document.querySelector<HTMLElement>('[data-bookmark-id="'+CSS.escape(located)+'"]')
    if(item){item.scrollIntoView({block:'nearest'});item.querySelector<HTMLElement>('a, button')?.focus({preventScroll:true})}
  },[located,visiblePage])
  function clearSelection(){SEL(new Map());PG(0);LO(null)}
  function nav(l:Location){L(l);if(l.view==='recent')ST('visited');Q('');SQ('');GL(false);SB(false);clearSelection();O(null)}
  function pick(b:Bookmark){SEL(old=>{const m=new Map(old);if(m.has(b.id))m.delete(b.id);else m.set(b.id,selectionOf(b));return m})}
  async function action(fn:()=>Promise<unknown>,after?:()=>void){
    if(actionLock.current)return;actionLock.current=true;B(true);E('')
    try{await fn();after?.()}catch(error){E(errorText(error))}finally{actionLock.current=false;B(false)}
  }
  async function bulk(rows:Selection[],cmd:BulkAction){await action(async()=>{
    const {items,unfiled}=await applyBulk(rows,cmd);if(cmd.kind==='trash')U(items);if(cmd.kind==='restore'||cmd.kind==='purge')U([])
    const verb={trash:'移入回收站',restore:'恢复',purge:'永久删除',move:'移动','tag-add':'添加标签','tag-remove':'移除标签'}[cmd.kind]
    N('已'+verb+'：'+rows.length+' 条'+(unfiled?'；原文件夹已不存在，已转入未分类：'+unfiled+' 条。':''));SEL(new Map());SB(false);close()
  })}
  function bulkDialog(mode:'move'|'tags'|'purge',rows:Selection[]){TF('');TV('');O({kind:'bulk',mode,selection:rows})}
  async function copy(url:string){try{await navigator.clipboard.writeText(url);N('网址已复制');close()}catch{O({kind:'copy',url})}}
  const visit=(b:Bookmark)=>{void recordVisit(b.id).catch(()=>E('已打开网站，但最近访问记录未能保存。'))}
  const pinMove=(id:string,before:string|null)=>void action(()=>movePin(id,before),()=>{N('快捷顺序已更新');close()})
  const editorOpen=(record:Bookmark|null)=>{N('');E('');O({kind:'edit',record})}
  if(!snapshot&&loadError)return <section role="alert"><h2>暂时无法读取收藏</h2><p>{loadError}</p><button className="bm-btn" onClick={()=>R(v=>v+1)}>重新读取</button></section>
  if(!snapshot)return <p role="status">正在打开本地收藏…</p>
  const s=snapshot,prefs=s.preferences
  const directory=<Directory snapshot={s} location={location} onSelect={nav} onManage={value=>O({kind:'manage',value})}/>
  const setPref=(v:Parameters<typeof setPreferences>[0])=>void action(()=>setPreferences(v))
  const item=overlay?.kind==='item'?s.bookmarks.find(b=>b.id===overlay.record.id):undefined
  const itemSel=item?[selectionOf(item)]:[],pinIndex=item?pinned.findIndex(b=>b.id===item.id):-1
  const status=<section aria-label="操作反馈" className="bm-feedback" hidden={!notice&&!err&&!undo.length}>
    {err&&<p role="alert" className="bm-error">{err}</p>}{notice&&<span role="status">{notice}</span>}
    {!!undo.length&&<button className="bm-btn" disabled={busy} onClick={()=>bulk(undo,{kind:'restore'})}>撤销移入回收站</button>}
    <button className="bm-icon" aria-label="关闭反馈" onClick={()=>{N('');E('');U([])}}><X/></button>
  </section>
  return <section className="bm-page" aria-label="网络收藏中心">
    <header className="bm-heading"><div><span className="bm-kicker">BOOKMARKS / PERSONAL COLLECTION</span><h2>网络收藏中心</h2><p>收好常用的网站，下次从这里出发。</p></div>
      <div className="bm-head-actions"><div className="bm-search"><Search/><input aria-label="搜索收藏" placeholder="搜索标题、网址、标签…" value={search} onChange={e=>{Q(e.target.value);clearSelection()}}/>{search&&<button className="bm-icon" aria-label="清除搜索" onClick={()=>{Q('');SQ('');clearSelection()}}><X/></button>}</div>
      <button className="bm-btn bm-primary" onClick={()=>editorOpen(null)}><Plus size={17}/>添加收藏</button>
      <button className="bm-icon" title="收藏中心更多" aria-label="收藏中心更多" onClick={()=>O({kind:'menu'})}><MoreHorizontal/></button></div>
    </header>
    {loadError&&<section className="bm-feedback" role="alert"><p>收藏列表暂未同步，草稿会保留。{loadError}</p><button className="bm-btn" onClick={()=>R(v=>v+1)}>重新读取</button></section>}
    {status}
    <QuickAccess items={pinned} collapsed={prefs.quickCollapsed} onCollapse={()=>setPref({quickCollapsed:!prefs.quickCollapsed})} onVisit={visit} onMove={pinMove} onMenu={record=>O({kind:'item',record})}/>
    <div className={'bm-layout'+(collapsed||small?' bm-flat':'')}>
      {!small&&!collapsed&&directory}
      <div className="bm-collection">
        <div className="bm-topline"><button className="bm-icon" title={small?'打开收藏目录':collapsed?'展开收藏目录':'收起收藏目录'} aria-label={small?'打开收藏目录':collapsed?'展开收藏目录':'收起收藏目录'} aria-expanded={small?overlay?.kind==='directory':!collapsed} onClick={()=>small?O({kind:'directory'}):CL(!collapsed)}><FolderTree/></button>
          {view==='folder'&&<button className="bm-crumb" onClick={()=>nav({view:'all'})}>全部 /</button>}
          {path.slice(0,-1).map(f=><button key={f.id} className="bm-crumb" onClick={()=>nav({view:'folder',id:f.id})}>{f.name} /</button>)}
          <h3>{global?'全库搜索':title}</h3><small>{matches.length} 条</small>
        </div>
        <div className="bm-tools"><label className="bm-sort"><ArrowDownUp size={15}/><select aria-label="收藏排序" value={sort} onChange={e=>{ST(e.target.value as CollectionFilter['sort']);clearSelection()}}><option value="added">最近添加</option><option value="modified">最近修改</option><option value="visited">最近访问</option><option value="name">按名称</option></select></label>
          {view==='folder'&&<><label className="bm-check"><input type="checkbox" checked={recursive} disabled={global} onChange={e=>{RC(e.target.checked);clearSelection()}}/>含子目录</label><label className="bm-check"><input type="checkbox" checked={global} onChange={e=>{GL(e.target.checked);clearSelection()}}/>全库搜索</label></>}
          <div className="bm-display"><button className="bm-icon" aria-label="卡片视图" aria-pressed={prefs.view==='cards'} onClick={()=>setPref({view:'cards'})}><LayoutGrid size={17}/></button><button className="bm-icon" aria-label="紧凑列表" aria-pressed={prefs.view==='list'} onClick={()=>setPref({view:'list'})}><List size={18}/></button></div>
          <button className="bm-btn" aria-pressed={selecting} onClick={()=>{SB(!selecting);SEL(new Map())}}><CheckSquare size={16}/>{selecting?'退出批量':'批量管理'}</button>
        </div>
        {shown.length?<BookmarkCards items={shown} snapshot={s} selected={selection} selecting={selecting} onSelect={pick} onMenu={record=>O({kind:'item',record})} onVisit={visit} located={located}/>:
          <div className="bm-empty"><BookMarked/><h3>{view==='trash'?'回收站中没有匹配的收藏':query?'没有找到匹配的网站':view==='all'?'收藏你的第一个网站':'这里还没有收藏'}</h3><p>{view==='trash'?'移入回收站的收藏可以在这里恢复。':query?'试试域名、标题中的词，或清除搜索条件。':'从常用网站开始，也可以导入浏览器导出的书签文件。'}</p>
            {query?<button className="bm-btn" onClick={()=>{Q('');SQ('');clearSelection()}}>清除搜索条件</button>:view!=='trash'&&<div className="bm-actions"><button className="bm-btn bm-primary" onClick={()=>editorOpen(null)}>添加第一个网站</button><button className="bm-btn" onClick={()=>O({kind:'transfer',mode:'import'})}>导入浏览器书签</button></div>}
          </div>}
        {pages>1&&<nav className="bm-pages" aria-label="收藏分页"><button className="bm-icon" aria-label="上一页" disabled={!visiblePage} onClick={()=>PG(visiblePage-1)}><ChevronLeft/></button><span>第 {visiblePage+1} / {pages} 页</span><button className="bm-icon" aria-label="下一页" disabled={visiblePage>=pages-1} onClick={()=>PG(visiblePage+1)}><ChevronRight/></button></nav>}
        {selecting&&<section className="bm-bulkbar" aria-label="批量操作"><strong>已选择 {selected.length} 条</strong><div className="bm-actions">
          <button className="bm-btn" onClick={()=>SEL(new Map(shown.map(b=>[b.id,selectionOf(b)])))}>选中本页 {shown.length} 条</button><button className="bm-btn" onClick={()=>SEL(new Map(matches.map(b=>[b.id,selectionOf(b)])))}>选中全部匹配 {matches.length} 条</button><button className="bm-btn" onClick={()=>SEL(new Map())} disabled={!selected.length}>取消选择</button></div>
          {!!selected.length&&<div className="bm-actions">{view==='trash'?<><button className="bm-btn" onClick={()=>bulk(selected,{kind:'restore'})}>恢复所选</button><button className="bm-btn bm-danger" onClick={()=>bulkDialog('purge',selected)}>永久删除所选</button></>:<><button className="bm-btn" onClick={()=>bulkDialog('move',selected)}>移动所选</button><button className="bm-btn" onClick={()=>bulkDialog('tags',selected)}>管理所选标签</button><button className="bm-btn" onClick={()=>O({kind:'check',records:matches.filter(b=>selection.has(b.id))})}>检查所选链接</button><button className="bm-btn" onClick={()=>bulk(selected,{kind:'trash'})}>所选移入回收站</button></>}</div>}
        </section>}
      </div>
    </div>
    {overlay?.kind==='edit'&&<BookmarkEditor snapshot={s} record={overlay.record} folderId={view==='folder'?fid:null} onClose={close} onDirty={onDirty} notify={N} onLocate={LR} onSave={(b,queue)=>{N('收藏已保存');if(queue)queueIcon(b)}}/>}
    {overlay?.kind==='directory'&&small&&<Modal title="收藏目录" onClose={close}>{directory}</Modal>}
    {overlay?.kind==='manage'&&<ManageDialog snapshot={s} manage={overlay.value} close={close} onDirty={onDirty} notify={N}/>}
    {overlay?.kind==='transfer'&&<TransferPanel snapshot={s} initialTab={overlay.mode} folderId={view==='folder'?fid:null} onClose={close} onLocate={id=>{close();LR(id)}} onDirty={onDirty}/>}
    {overlay?.kind==='check'&&<CheckPanel records={overlay.records} onClose={close}/>}
    {overlay?.kind==='copy'&&<Modal title="手动复制网址" onClose={close}><p>浏览器未允许直接复制，请选中下方网址后复制。</p><input aria-label="待复制网址" data-initial-focus readOnly value={overlay.url} onFocus={e=>e.target.select()}/></Modal>}
    {overlay?.kind==='menu'&&<Modal title="收藏中心更多" onClose={close}><div className="bm-menu">
      <button onClick={()=>O({kind:'transfer',mode:'import'})}>导入浏览器书签</button><button onClick={()=>O({kind:'transfer',mode:'export'})}>导出收藏</button>
      <button onClick={()=>O({kind:'manage',value:{kind:'folder',parentId:view==='folder'?fid:null}})}>新建文件夹</button><button onClick={()=>O({kind:'prefs'})}>收藏偏好</button>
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
        {pinIndex>=0&&<><button disabled={pinIndex===0} onClick={()=>pinMove(item.id,pinned[pinIndex-1].id)}>快捷前移一位</button><button disabled={pinIndex===pinned.length-1} onClick={()=>pinMove(item.id,pinned[pinIndex+2]?.id??null)}>快捷后移一位</button></>}
        <button onClick={()=>bulkDialog('move',itemSel)}>移动收藏</button><button onClick={()=>O({kind:'check',records:[item]})}>检查链接</button>
        <button onClick={()=>bulk(itemSel,{kind:'trash'})}>移入回收站</button></>:<><button onClick={()=>bulk(itemSel,{kind:'restore'})}>恢复收藏</button><button className="bm-danger" onClick={()=>bulkDialog('purge',itemSel)}>永久删除</button></>}
      </div></>:<p>此条目已不存在。请返回列表。</p>}{err&&<p role="alert" className="bm-error">{err}</p>}</Modal>}
    {overlay?.kind==='bulk'&&<Modal title={overlay.mode==='move'?'移动收藏':overlay.mode==='tags'?'批量标签':'永久删除收藏'} onClose={close} busy={busy}>
      <p>本次范围：已选 {overlay.selection.length} 条。</p>
      {overlay.mode==='move'?<><label>目标文件夹<select aria-label="目标文件夹" value={targetFolder} onChange={e=>TF(e.target.value)}><FolderOptions folders={s.folders}/></select></label><footer><button className="bm-btn" onClick={close}>取消</button><button className="bm-btn bm-primary" disabled={busy} onClick={()=>bulk(overlay.selection,{kind:'move',folderId:targetFolder||null})}>确认移动</button></footer></>
      :overlay.mode==='tags'?<><label>标签名称<input value={tagValue} onChange={e=>TV(e.target.value)} list="bm-bulk-tags"/></label><datalist id="bm-bulk-tags">{s.tags.map(t=><option key={t.id} value={t.name}/>)}</datalist><footer><button className="bm-btn" disabled={!tagValue.trim()||busy} onClick={()=>bulk(overlay.selection,{kind:'tag-remove',tags:[tagValue.trim()]})}>移除该标签</button><button className="bm-btn bm-primary" disabled={!tagValue.trim()||busy} onClick={()=>bulk(overlay.selection,{kind:'tag-add',tags:[tagValue.trim()]})}>添加该标签</button></footer></>
      :<><p>永久删除后无法恢复。仅清理这些收藏及其专属图片。</p><footer><button data-initial-focus className="bm-btn" onClick={close}>取消</button><button className="bm-btn bm-danger" disabled={busy} onClick={()=>bulk(overlay.selection,{kind:'purge'})}>确认永久删除</button></footer></>}
      {err&&<p role="alert" className="bm-error">{err}</p>}</Modal>}
  </section>
}
