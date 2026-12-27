import {useMemo,useRef,useState} from 'react'
import {normalizeUrl,type Bookmark,type BookmarkSnapshot,type LinkCheck,type Selection} from '../model'
import {applyBulk,recordVisit} from '../repository'
import {checkLabels} from '../siteResources/network'
import {errorText,selectionOf} from '../ui/shared'
import {TransferModal} from './Modal'
import {CheckPanel} from './CheckPanel'
type Filter=LinkCheck['status']|'unchecked'|'all'
const filterLabels:Record<Filter,string>={missing:'疑似失效',restricted:'需登录 / 受限',unknown:'无法确认',unchecked:'未检查',reachable:'可访问',all:'全部网站'}
const safeHref=(b:Bookmark)=>{try{return normalizeUrl(b.canonicalUrl).canonicalUrl===b.canonicalUrl?b.canonicalUrl:undefined}catch{return undefined}}
export function LinkReviewPanel({snapshot,onClose,onEdit}:{snapshot:BookmarkSnapshot;onClose:()=>void;onEdit:(b:Bookmark)=>void}){
  const [filter,S]=useState<Filter>('unchecked'),[page,P]=useState(0),[job,J]=useState<Bookmark[]|null>(null),[message,M]=useState(''),[err,E]=useState(''),[undo,U]=useState<Selection[]>([])
  const lock=useRef(false)
  const rows=useMemo(()=>snapshot.bookmarks.filter(b=>b.deletedAt===null&&(filter==='all'||(b.check?.status??'unchecked')===filter)),[snapshot.bookmarks,filter])
  const pages=Math.max(1,Math.ceil(rows.length/24)),idx=Math.min(page,pages-1),visible=rows.slice(idx*24,(idx+1)*24)
  if(job)return <CheckPanel records={job} onClose={()=>J(null)}/>
  return <TransferModal title="链接检查 · 待复查" close={onClose}>
    <p>这里列出本机保存的检查结果，不会自动发起检查、访问网站或删除收藏。受限、超时和跨域错误不等于失效。</p>
    <label>检查状态<select value={filter} onChange={e=>{S(e.target.value as Filter);P(0)}}>{(Object.entries(filterLabels) as [Filter,string][]).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
    <div className="bm-work-actions"><span>{rows.length} 个网站</span><button disabled={!rows.length} onClick={()=>J(rows)}>检查此范围的 {rows.length} 项</button></div>
    <div className="bm-check-rows">{visible.map(b=><article className="bm-work-row" key={b.id}><strong>{b.title}</strong><bdi>{b.canonicalUrl}</bdi>
      <p>{b.check?checkLabels[b.check.status]+' · '+new Date(b.check.checkedAt).toLocaleString()+' · '+b.check.reason:'未检查 · 暂无检查记录'}</p>
      <div className="bm-work-actions">{safeHref(b)&&<a href={b.canonicalUrl} target="_blank" rel="noopener noreferrer" onClick={()=>void recordVisit(b.id).catch(()=>E('已请求打开；本机访问记录未能保存。'))}>手动验证</a>}<button onClick={()=>onEdit(b)}>编辑网址</button>
      <button onClick={()=>J([b])}>重新检查</button><button onClick={async()=>{if(lock.current||!confirm('将「'+b.title+'」移入回收站？不会永久删除。'))return
        lock.current=true;E('');try{const r=await applyBulk([selectionOf(b)],{kind:'trash'});U(r.items);M('已移入回收站，可撤销。')}catch(e){E(errorText(e))}finally{lock.current=false}}}>移入回收站</button></div></article>)}</div>
    {!rows.length&&<p>此状态下没有网站。</p>}{pages>1&&<div className="bm-work-actions"><button onClick={()=>P(idx-1)} disabled={!idx}>上页</button><span>{idx+1} / {pages}</span><button onClick={()=>P(idx+1)} disabled={idx===pages-1}>下页</button></div>}
    {message&&<p role="status">{message}</p>}{undo.length>0&&<button onClick={async()=>{if(lock.current)return;lock.current=true;E('');try{const r=await applyBulk(undo,{kind:'restore'});U([]);M(r.unfiled?'已恢复到未分类，原目录已不存在。':'已恢复原收藏。')}catch(e){E(errorText(e))}finally{lock.current=false}}}>撤销移入回收站</button>}{err&&<p role="alert">{err}</p>}
  </TransferModal>
}
