import {useEffect,useRef,useState} from 'react'
import {type BookmarkSnapshot} from '../model'
import {type ImportSource} from '../importExport/format'
import {parseFile} from '../importExport/parseFile'
import {commitImport,makeExport,previewImport,type Preview} from '../importExport/migration'
import {TransferModal} from './Modal'
const errorMessage=(e:unknown)=>e instanceof Error?e.message:'本地操作未完成'
export function TransferPanel({snapshot,initialTab,folderId,onClose,onLocate,onDirty}:{snapshot:BookmarkSnapshot;initialTab:'import'|'export';folderId:string|null;onClose:()=>void;onLocate:(id:string)=>void;onDirty?:(value:boolean)=>void}){
  const [target,setTarget]=useState(folderId),[source,setSource]=useState<ImportSource|null>(null),[plan,setPlan]=useState<Preview|null>(null),[fileName,setFileName]=useState(''),[busy,setBusy]=useState(false)
  const [info,setInfo]=useState(''),[error,setError]=useState(''),[format,setFormat]=useState<'html'|'json'>('html'),[images,setImages]=useState(false),[first,setFirst]=useState<string|null>(null)
  const [output,setOutput]=useState<{url:string;blob:Blob;name:string;count:number;gen:number}|null>(null),[limit,setLimit]=useState(40)
  const job=useRef<AbortController|null>(null),committing=useRef(false),download=useRef('')
  useEffect(()=>()=>{job.current?.abort();job.current=null;if(download.current)URL.revokeObjectURL(download.current);},[])
  useEffect(()=>()=>onDirty?.(false),[onDirty])
  useEffect(()=>{onDirty?.(!!source||busy)},[source,busy,onDirty])
  const invalidate=()=>{if(download.current)URL.revokeObjectURL(download.current);download.current='';setOutput(null);setInfo('');setError('')}
  const close=()=>{if((source||busy)&&!window.confirm('取消本次迁移并关闭？未提交的预览将丢弃。'))return;job.current?.abort();onClose()}
  const start=()=>{job.current?.abort();const a=new AbortController();job.current=a;setBusy(true);setError('');setInfo('');return a}
  const finish=(a:AbortController)=>{if(job.current===a){job.current=null;setBusy(false)}}
  const failed=(a:AbortController,e:unknown)=>{if(job.current===a&&!a.signal.aborted)setError(errorMessage(e))}
  const cancel=()=>{job.current?.abort();if(committing.current){setInfo('正在确认事务是否已取消…');return}job.current=null;setBusy(false);setInfo('已取消本次操作。')}
  const choose=async(f?:File)=>{if(!f)return;const a=start();setSource(null);setPlan(null);setFileName(f.name);setFirst(null);setLimit(40)
    try{const input=await parseFile(f,a.signal);a.signal.throwIfAborted();const p=previewImport(input,snapshot,target);setSource(input);setPlan(p)}
    catch(e){failed(a,e)}finally{finish(a)}}
  const refresh=(id=target)=>{setError('');setInfo('');if(!source)return;try{setPlan(previewImport(source,snapshot,id))}catch(e){setPlan(null);setError(errorMessage(e))}}
  const submit=async()=>{if(!plan||busy)return;const a=start();committing.current=true
    try{const r=await commitImport(plan,snapshot,a.signal);if(job.current!==a)return
      setInfo('已新增 '+r.inserted+' 条收藏、'+r.folders+' 个文件夹，跳过 '+r.skipped+' 条。');setFirst(r.first);setSource(null);setPlan(null);setFileName('')}
    catch(e){if(a.signal.aborted&&job.current===a)setInfo('已取消导入，原库保持不变。');else failed(a,e)}finally{committing.current=false;finish(a)}}
  const prepare=async()=>{invalidate();const a=start()
    try{const result=await makeExport(format,images,a.signal);a.signal.throwIfAborted();download.current=URL.createObjectURL(result.blob);setOutput({...result,url:download.current,gen:snapshot.generation})}
    catch(e){failed(a,e)}finally{finish(a)}}
  const allFolders=new Map(snapshot.folders.map(f=>[f.id,f]))
  const folderPath=(id:string)=>{const parts:string[]=[];let f=allFolders.get(id);while(f&&parts.length<=32){parts.unshift(f.name);f=f.parentId?allFolders.get(f.parentId):undefined}return parts.join(' / ')}
  return <TransferModal title={initialTab==='import'?'导入浏览器书签':'导出网络收藏'} close={close}>
    {initialTab==='import'?<>
      <p>先从浏览器导出书签 HTML，或选择 ORBIT 书签 JSON。本工具不会读取浏览器配置、Cookie 或历史，也不会访问文件中的站点。</p>
      <label>选择书签文件<input type="file" accept=".html,.htm,.json" disabled={busy} onChange={e=>{void choose(e.currentTarget.files?.[0]);e.currentTarget.value=''}}/></label>
      <small>UTF-8 · 最大 24 MiB / 10000 项 / 32 层目录</small>
      <label>导入到<select value={target??''} disabled={busy} onChange={e=>{const id=e.target.value||null;setTarget(id);refresh(id)}}><option value="">收藏根目录</option>{snapshot.folders.map(f=><option key={f.id} value={f.id}>{folderPath(f.id)}</option>)}</select></label>
      {source&&<><h3>迁移预览 · {fileName}</h3>
        {plan&&<><p className="bm-transfer-summary">可新增 <b>{plan.counts.new}</b> · 文件内重复 {plan.counts.duplicateFile} · 库内重复 {plan.counts.duplicateLibrary} · 回收站冲突 {plan.counts.trash} · 无效 {plan.counts.invalid}</p>
          <details><summary>目录结构（{source.folders.length}）</summary><ul className="bm-transfer-list">{[...plan.paths.entries()].slice(0,limit).map(([k,v])=><li key={k}>{v}</li>)}</ul></details>
          <details><summary>查看逐项结果（{plan.decisions.length}）</summary><ul className="bm-transfer-list">{plan.decisions.slice(0,limit).map((d,i)=><li key={i}><strong>{d.title}</strong> · {d.reason}</li>)}</ul></details>
          {(plan.decisions.length>limit||source.folders.length>limit)&&<button onClick={()=>setLimit(n=>n+100)}>显示更多预览项</button>}
        </>}
        {(!plan||plan.generation!==snapshot.generation)?<p role="alert">收藏库或目标已变化。<button type="button" onClick={()=>refresh()} disabled={busy}>刷新导入预览</button></p>:<button className="bm-transfer-primary" disabled={busy} onClick={()=>void submit()}>确认导入并跳过重复项</button>}
      </>}
      {first&&<button onClick={()=>{onClose();onLocate(first)}}>查看新增收藏</button>}
    </>:<>
      <p>两种格式均排除回收站、访问与检查记录及偏好。网址可能含私有参数，请在分享前核对。</p>
      <label>导出格式<select value={format} disabled={busy} onChange={e=>{setFormat(e.target.value as 'html'|'json');invalidate()}}><option value="html">浏览器书签 HTML</option><option value="json">ORBIT 书签 JSON</option></select></label>
      {format==='json'?<label><input type="checkbox" checked={images} disabled={busy} onChange={e=>{setImages(e.target.checked);invalidate()}}/> 包含自定义图标与封面（可能增大文件）</label>:<small>保留目录、标题和网址，可在常见浏览器中导入。</small>}
      <button disabled={busy} className="bm-transfer-primary" onClick={()=>void prepare()}>准备导出</button>
      {output&&(output.gen===snapshot.generation?<p>{output.count} 条收藏 · {output.blob.size.toLocaleString()} 字节　<a download={output.name} href={output.url}>下载 {format.toUpperCase()}</a></p>:<p>内容已变化，请重新准备导出。</p>)}
    </>}
    {busy&&<p role="status">正在本地处理… <button onClick={cancel}>取消操作</button></p>}
    {error&&<p role="alert">{error}</p>}<p role="status">{info}</p>
  </TransferModal>
}
