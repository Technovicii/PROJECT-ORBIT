import {useEffect,useMemo,useRef,useState} from 'react'
import {effectiveCoverId,similarUrlKey,type Bookmark,type BookmarkSnapshot,type BulkUndo} from '../model'
import {mergeDuplicate,undoBulk} from '../repository'
import {BookmarkImage} from './Images'
import {TransferModal} from './Modal'
import {errorText,pathOf,selectionOf} from '../ui/shared'

type Props={snapshot:BookmarkSnapshot;onClose:()=>void;onEdit?:(b:Bookmark)=>void}
const fields=['title','folder','note','cover','tags'] as const
type Field=typeof fields[number]
const labels={title:'标题',folder:'目录',note:'备注',cover:'封面',tags:'标签'}
const pairKey=(a:Bookmark,b:Bookmark)=>JSON.stringify([a.id+':'+a.revision,b.id+':'+b.revision].sort())
function values(b:Bookmark){return {title:b.title,folder:b.folderId,note:b.note,cover:effectiveCoverId(b),tags:JSON.stringify([...b.tagIds].sort())}}
function Compare({primary,secondary,snapshot,flip,pass,merged}:{primary:Bookmark;secondary:Bookmark;snapshot:BookmarkSnapshot;flip:()=>void;pass:(keep:boolean)=>void;merged:(undo:BulkUndo)=>void}){
  const [choice,setChoice]=useState<Partial<Record<Field,'main'|'other'|'union'>>>({}),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const lock=useRef(false),a=values(primary),b=values(secondary),diff=fields.filter(k=>a[k]!==b[k])
  const submit=async()=>{
    if(lock.current||diff.some(k=>!choice[k]))return
    lock.current=true;setBusy(true);setError('')
    try{const undo=await mergeDuplicate(selectionOf(primary),selectionOf(secondary),{title:choice.title==='other',folder:choice.folder==='other',note:choice.note==='other',cover:choice.cover==='other',tags:choice.tags==='other'?'secondary':choice.tags==='union'});merged(undo)}
    catch(e){setError(errorText(e))}finally{lock.current=false;setBusy(false)}
  }
  return <><div className="bm-compare">{[primary,secondary].map((v,i)=><article key={v.id}><strong>{i?'次记录':'主记录'} · {v.title}</strong>
    <p>原网址：<bdi>{v.url}</bdi></p><p>目录：{pathOf(v.folderId,snapshot.folders).map(f=>f.name).join(' / ')||'未分类'}</p>
    <p>备注：{v.note||'无'}</p><p>标签：{v.tagIds.map(id=>snapshot.tags.find(t=>t.id===id)?.name??'已移除').join('、')||'无'}</p>
    <p>封面：<BookmarkImage imageId={effectiveCoverId(v)} fallback={effectiveCoverId(v)?'自定义封面':'无'}/></p></article>)}</div>
    <button type="button" disabled={busy} onClick={flip}>交换主次记录</button>
    <p>保留主记录的网址、图标及置顶状态。次记录将移入回收站，不会永久删除。不同字段须逐项选择。</p>
    {diff.map(k=><label key={k}>{labels[k]}冲突<select value={choice[k]??''} disabled={busy} onChange={e=>setChoice({...choice,[k]:e.target.value as 'main'|'other'|'union'})}><option value="">请选择</option><option value="main">保留主记录的{labels[k]}</option><option value="other">采用次记录的{labels[k]}</option>{k==='tags'&&<option value="union">保留双方全部标签</option>}</select></label>)}
    <div className="bm-work-actions"><button disabled={busy} onClick={()=>pass(true)}>保留两条</button><button disabled={busy} onClick={()=>pass(false)}>本次跳过</button><button className="bm-transfer-primary" disabled={busy||diff.some(k=>!choice[k])} onClick={()=>void submit()}>确认合并这两条</button></div>
    {error&&<p role="alert">{error}</p>}</>
}
export function DuplicateReviewPanel({snapshot,onClose}:Props){
  const [groups,setGroups]=useState<Bookmark[][]|null>(null),[groupIndex,G]=useState(0),[alt,A]=useState(''),[baseId,Base]=useState(''),[flip,F]=useState(false)
  const [ignored,I]=useState<Set<string>>(new Set()),[message,M]=useState(''),[undo,U]=useState<BulkUndo|null>(null),[error,E]=useState(''),lock=useRef(false)
  useEffect(()=>{
    const map=new Map<string,Bookmark[]>(),rows=snapshot.bookmarks;let i=0,timer:ReturnType<typeof setTimeout>
    setGroups(null)
    const step=()=>{const end=Math.min(rows.length,i+250);for(;i<end;i++){const v=rows[i];if(v.deletedAt!==null)continue
      try{const k=similarUrlKey(v.canonicalUrl),g=map.get(k);if(g)g.push(v);else map.set(k,[v])}catch{/* Do not offer to merge damaged URLs. */}}
      if(i<rows.length)timer=setTimeout(step,0);else setGroups([...map.values()].filter(g=>g.length>1))}
    timer=setTimeout(step,0);return()=>clearTimeout(timer)
  },[snapshot.bookmarks])
  // A single pass across groups; do not allocate N² pairs in a large duplicated group.
  const choices=useMemo(()=>groups?.flatMap(g=>{
    // Fully reviewed pairs are skipped lazily; even if the first record was
    // retained, the other two in a group of three can still be compared.
    const seed=g.find((a,i)=>g.some((b,j)=>j>i&&!ignored.has(pairKey(a,b))))
    return seed?[{g,seed}]:[]
  })??[],[groups,ignored])
  const idx=Math.min(groupIndex,choices.length-1),group=choices[idx]?.g
  const selectedBase=group?.find(v=>v.id===baseId),one=selectedBase&&group?.some(v=>v.id!==selectedBase.id&&!ignored.has(pairKey(selectedBase,v)))?selectedBase:choices[idx]?.seed
  const alternatives=one?group?.filter(v=>v.id!==one.id&&!ignored.has(pairKey(one,v)))??[]:[]
  const two=alternatives.find(v=>v.id===alt)??alternatives[0],primary=flip?two:one,secondary=flip?one:two
  const stepGroup=(i:number)=>{G(i);F(false);A('');Base('');E('')}
  return <TransferModal title="相似网址人工复核" close={onClose}><p>只在本地比较。仅忽略 utm_source、utm_medium 和 utm_campaign；不会改写网址或自动合并。</p>
    {groups===null?<p role="status">正在分批查找候选…</p>:group&&primary&&secondary?<><p>候选组 {idx+1} / {choices.length}</p>
      <div className="bm-work-actions"><button disabled={idx===0} onClick={()=>stepGroup(idx-1)}>上一组</button><button disabled={idx+1>=choices.length} onClick={()=>stepGroup(idx+1)}>下一组</button></div>
      {group.length>2&&<><label>选择比较基准<select value={one.id} onChange={e=>{Base(e.target.value);A('');F(false)}}>{group.map(b=><option key={b.id} value={b.id}>{b.title} · {b.url}</option>)}</select></label><label>选择比较对象<select value={two.id} onChange={e=>{A(e.target.value);F(false)}}>{alternatives.map(b=><option key={b.id} value={b.id}>{b.title} · {b.url}</option>)}</select></label></>}
      <Compare key={JSON.stringify([primary.id,primary.revision,secondary.id,secondary.revision])} primary={primary} secondary={secondary} snapshot={snapshot} flip={()=>F(!flip)} pass={keep=>{I(s=>new Set(s).add(pairKey(primary,secondary)));F(false);M(keep?'已保留两条原记录。':'已跳过，未更改收藏。')}} merged={u=>{U(u);F(false);M('已合并，次记录在回收站。')}}/>
    </>:<p>没有待复核的相似网址。</p>}
    {message&&<p role="status">{message}</p>}{undo&&<button onClick={async()=>{if(lock.current)return;lock.current=true;E('');try{await undoBulk(undo);U(null);M('已撤销合并，两条原记录均已恢复。')}catch(e){E(errorText(e))}finally{lock.current=false}}}>撤销本次合并</button>}{error&&<p role="alert">{error}</p>}
  </TransferModal>
}
