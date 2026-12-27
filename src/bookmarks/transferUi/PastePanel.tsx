import {useEffect,useRef,useState} from 'react'
import type {BookmarkSnapshot,Selection} from '../model'
import {insertConfirmedBookmarks} from '../repository'
import {errorText,FolderOptions,Modal} from '../ui/shared'
import {pasteRows,type PasteRow} from './pastePreview'
import './transfer.css'

type Props={snapshot:BookmarkSnapshot;folderId:string|null;onClose:()=>void;onDirty:(yes:boolean)=>void;onSingle:()=>void;onClassify?:(rows:Selection[])=>void}
type Plan={text:string;generation:number;rows:PasteRow[];error:string}
export function PastePanel({snapshot,folderId,onClose,onDirty,onSingle,onClassify}:Props){
  const [text,setText]=useState(''),[tags,setTags]=useState(''),[folder,setFolder]=useState(folderId??''),[plan,setPlan]=useState<Plan|null>(null)
  const [scanned,setScanned]=useState(0)
  const [limit,setLimit]=useState(40),[skipPlan,setSkipPlan]=useState<Plan|null>(null),[busy,setBusy]=useState(false),[err,setErr]=useState(''),[saved,setSaved]=useState<Selection[]>([])
  const lock=useRef(false),dirty=!!text||!!tags||folder!==(folderId??''),gen=snapshot.generation
  useEffect(()=>{onDirty(dirty||busy);return()=>onDirty(false)},[dirty,busy,onDirty])
  useEffect(()=>{
    const input=pasteRows(text,snapshot.bookmarks),rows:PasteRow[]=[]
    setScanned(0)
    let timer:ReturnType<typeof setTimeout>
    const step=()=>{try{for(let i=0;i<250;i++){const r=input.next();if(r.done){setPlan({text,generation:gen,rows,error:''});return}rows.push(r.value)}
      setScanned(rows[rows.length-1]?.line??0);timer=setTimeout(step,0)}catch(e){setPlan({text,generation:gen,rows:[],error:errorText(e)})}}
    timer=setTimeout(step,0);return()=>clearTimeout(timer)
  },[text,gen,snapshot.bookmarks])
  const current=plan&&plan.text===text&&plan.generation===gen?plan:null
  const invalid=current?.rows.filter(r=>!r.draft).length??0,valid=(current?.rows.length??0)-invalid
  const leave=(fn:()=>void)=>{if(!lock.current&&(!dirty||window.confirm('放弃未保存的批量收藏草稿？')))fn()}
  const save=async()=>{
    if(lock.current||!current||current.error||!valid||(invalid&&skipPlan!==current))return
    lock.current=true;setBusy(true);setErr('')
    try{
      const sharedTags=[...new Set(tags.split(/[,，、\n]/).map(t=>t.trim()).filter(Boolean))]
      const rows=await insertConfirmedBookmarks(current.rows.flatMap(r=>r.draft?[{...r.draft,tags:sharedTags,folderId:folder||null}]:[]),current.generation)
      setSaved(rows);setText('');setTags('');setFolder(folderId??'')
    }catch(e){setErr(errorText(e))}finally{lock.current=false;setBusy(false)}
  }
  return <Modal title="添加收藏" onClose={()=>leave(onClose)} busy={busy}>
    <div className="bm-guide-tabs" aria-label="添加方式" role="group"><button type="button" className="bm-btn" onClick={()=>leave(onSingle)} disabled={busy}>单条添加</button><button type="button" className="bm-btn" aria-pressed>批量添加</button></div>
    <p>每行一个网址，或按「标题 + 制表符 + 网址」粘贴；空行作为分隔。只在本机预览，不获取远程标题或图标。</p>
    <label>网址清单<textarea data-initial-focus rows={6} value={text} disabled={busy} spellCheck={false} onChange={e=>{setText(e.target.value);setLimit(40);setErr('');setSaved([])}}/></label>
    <label>统一文件夹<select disabled={busy} value={folder} onChange={e=>setFolder(e.target.value)}><FolderOptions folders={snapshot.folders}/></select></label>
    <label>统一标签（多个用逗号隔开）<input disabled={busy} value={tags} onChange={e=>setTags(e.target.value)}/></label>
    {text&&!current&&<p role="status">已核对至原始第 {scanned} 行，正在分批预览。可编辑或关闭以取消。</p>}
    {current?.error&&<p role="alert">{current.error}</p>}
    {current&&!!current.rows.length&&<><p className="bm-work-status">可添加 {valid} 项 · 需修正或跳过 {invalid} 项</p>
      <div className="bm-work-list" aria-label="逐行预览">{current.rows.slice(0,limit).map(row=><div className="bm-work-row" key={row.line}><strong>第 {row.line} 行 · {row.title}</strong><small>{row.host} · {row.reason||'可添加'}</small></div>)}</div>
      {current.rows.length>limit&&<button className="bm-btn" onClick={()=>setLimit(n=>n+50)}>显示更多行</button>}
      {!!invalid&&<label className="bm-check"><input type="checkbox" disabled={busy} checked={skipPlan===current} onChange={e=>setSkipPlan(e.target.checked?current:null)}/>确认跳过以上 {invalid} 项，仅添加有效网址</label>}</>}
    {busy&&<p role="status">正在原子写入 {valid} 个网站；此阶段请等待提交结果，失败会整批回滚。</p>}
    {err&&<p role="alert">{err}</p>}
    {saved.length>0&&<div role="status">已添加 {saved.length} 个网站。{onClassify&&<button className="bm-btn" onClick={()=>onClassify(saved)}>整理本次新增的网站</button>}</div>}
    <footer><button className="bm-btn" disabled={busy} onClick={()=>leave(onClose)}>关闭</button><button className="bm-btn bm-primary" disabled={busy||!valid||!!invalid&&skipPlan!==current} onClick={()=>void save()}>{busy?'正在写入…':'添加 '+valid+' 个网站'}</button></footer>
  </Modal>
}
