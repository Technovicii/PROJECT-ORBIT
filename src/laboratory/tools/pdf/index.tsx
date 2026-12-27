import {useCallback,useEffect,useMemo,useRef,useState,type DragEvent} from 'react'
import {FileText,ArrowUp,ArrowDown,Trash2,Undo2,RotateCw} from 'lucide-react'
import {useToolValue} from '../../runtime'
import {exportMedia} from '../mediaShared/export'
import {uniqueOutputNames} from '../mediaShared/names'
import {batchPreflight,estimate,moveFile,movePage,parseRange,planOutput,PDF_LIMITS as L,wrap,type Queue,type Mode,type Split} from './model'
import {warmReader,inspect,check,ThumbnailSession} from './reader'
import {Thumbnail} from './Thumbnail'
import {writeOutputs} from './writer'
import {warmCopy} from './copyClient'
import './pdf.css'
const empty=():Queue=>({sources:[],pages:[]})
const err=(e:unknown)=>e instanceof Error?e.message:'未知错误'
type Out={name:string;blob:Blob}
// The registry reads this non-component export only when offline preparation is explicitly requested.
// oxlint-disable-next-line react/only-export-components
export async function prepareOffline(){await Promise.all([warmReader(),warmCopy()])}
export default function PdfTool(){
 const [queue,setQueue]=useState<Queue>(empty),[selected,select]=useState<Set<string>>(()=>new Set()),[anchor,setAnchor]=useState('')
 const [mode,setMode]=useState<Mode>('merge'),[split,setSplit]=useState<Split>('every'),[every,setEvery]=useState('2'),[ranges,setRanges]=useState('1-2;3-4')
 const [scope,setScope]=useState(''),[expr,setExpr]=useState(''),[prefix,setPrefix]=useState('整理结果')
 const [batch,setBatch]=useState(0),[undo,setUndo]=useState<Queue|null>(null),[busy,setBusy]=useState(''),[status,setStatus]=useState(''),[outputs,setOutputs]=useState<Out[]>([])
 const [thumbs,setThumbs]=useState(()=>new ThumbnailSession()),[,dirty]=useToolValue('pdf-dirty',false,true)
 const input=useRef<HTMLInputElement>(null),current=useRef<AbortController|null>(null),mounted=useRef(false)
 const drag=useRef<{kind:'page'|'file';index:number}|null>(null)
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;current.current?.abort();current.current=null}},[])
 useEffect(()=>{thumbs.start();return()=>thumbs.stop()},[thumbs])
 const changed=useCallback(()=>{setOutputs([]);dirty(true);setStatus('')},[dirty])
 const edit=(q:Queue,remember=false)=>{
  changed();setUndo(remember?queue:null);setQueue(q);select(new Set([...selected].filter(k=>q.pages.some(p=>p.key===k))))
 }
 const run=async(label:string,action:(c:AbortController)=>Promise<void>)=>{
  if(current.current)return
  const c=new AbortController();current.current=c;setBusy(label);setStatus('')
  try{await action(c)}catch(e){if(mounted.current)setStatus(label==='正在保存'?'保存失败：'+err(e):c.signal.aborted?'操作已取消，未保存。':err(e))}
  finally{if(current.current===c){current.current=null;if(mounted.current)setBusy('')}}
 }
 const add=(files:File[])=>{if(!files.length)return;void run('正在预检',async c=>{
  batchPreflight(queue,files)
  const q:Queue={sources:[...queue.sources],pages:[...queue.pages]},failures:string[]=[]
  for(const f of files){check(c.signal);const id=crypto.randomUUID()
   try{const pages=await inspect(f,id,L.pages-q.pages.length,c.signal);check(c.signal);q.sources.push({name:f.name,file:f,id,count:pages.length});q.pages.push(...pages)}
   catch(e){check(c.signal);failures.push(f.name+'：'+err(e))}
  }
  if(q.sources.length!==queue.sources.length){edit(q);setBatch(0)}
  setStatus([q.sources.length>queue.sources.length?'已加入 '+(q.sources.length-queue.sources.length)+' 份 PDF。':'',...failures].filter(Boolean).join('\n'))
 })}
 const outputPlan=useMemo(()=>{
  try{
   const groups=planOutput(queue.pages,mode,selected,split,every,ranges)
   const clean=prefix.trim()||'整理结果'
   const names=uniqueOutputNames(groups.map((_,i)=>clean+(groups.length===1?'':'-'+String(i+1).padStart(3,'0'))+'.pdf'),queue.sources.map(s=>s.name))
   return {groups,names,estimate:estimate(queue,groups),error:''}
  }catch(e){return {groups:[],names:[],estimate:0,error:err(e)}}
 },[queue,mode,selected,split,every,ranges,prefix])
 const generate=()=>void run('正在生成',async c=>{
  if(!outputPlan.groups.length)throw Error(outputPlan.error)
  setOutputs([])
  const out=await writeOutputs(queue,outputPlan.groups,outputPlan.names,c.signal,i=>{if(!c.signal.aborted)setBusy('已校验 '+i+' / '+outputPlan.groups.length)})
  check(c.signal);setOutputs(out);dirty(true);setStatus('已生成并回读校验 '+out.length+' 份，尚未保存。')
 })
 const save=()=>void run('正在保存',async c=>{
  const result=await exportMedia({entries:outputs,zipName:'PDF-批量结果.zip',sourceNames:queue.sources.map(s=>s.name),signal:c.signal})
  if(!mounted.current)return
  if(result!=='cancelled')dirty(false)
  setStatus(result==='cancelled'?'已取消保存。':result==='saved'?'已保存新副本。':'已交给浏览器下载，请检查下载结果。')
 })
 const choose=(i:number,shift:boolean)=>{
  const page=queue.pages[i],start=queue.pages.findIndex(p=>p.key===anchor),next=new Set(selected)
  if(shift&&start>=0){for(const p of queue.pages.slice(Math.min(i,start),Math.max(i,start)+1))next.add(p.key)}
  else if(next.has(page.key))next.delete(page.key);else next.add(page.key)
  if(!shift||start<0)setAnchor(page.key)
  select(next);if(mode==='extract')changed()
 }
 const rangeSelect=()=>{
  try{
   const limit=scope?(queue.sources.find(s=>s.id===scope)?.count??0):queue.pages.length,nums=parseRange(expr,limit)
   const keys=nums.map(n=>scope?queue.pages.find(p=>p.source===scope&&p.number===n)?.key:queue.pages[n-1].key)
   if(keys.includes(undefined))throw Error('原页已移除，不在输出队列中。')
   select(new Set(keys as string[]));setAnchor('');if(mode==='extract')changed();setStatus('已选择 '+keys.length+' 页。')
  }catch(e){setStatus(err(e))}
 }
 const rotate=(all:boolean)=>{
  if(!all&&!selected.size){setStatus('请先选择页面。');return}
  edit({...queue,pages:queue.pages.map(p=>all||selected.has(p.key)?{...p,offset:wrap(p.offset+90)}:p)})
 }
 const clear=()=>{if(!window.confirm('清空所有 PDF 原件引用、页序和未保存结果？磁盘原件不会改动。'))return
  setQueue(empty());setUndo(null);select(new Set());setOutputs([]);dirty(false);setBatch(0);setScope('');setExpr('');setAnchor('');setStatus('已清空。');setThumbs(new ThumbnailSession())}
 const move=(kind:'page'|'file',i:number,j:number)=>{if(i===j)return;edit(kind==='file'?moveFile(queue,i,j):{...queue,pages:movePage(queue.pages,i,j)});if(kind==='page')setBatch(Math.floor(j/L.thumbCount))}
 const drop=(e:DragEvent,kind:'page'|'file',j:number)=>{e.preventDefault();if(busy||drag.current?.kind!==kind)return;move(kind,drag.current.index,j);drag.current=null}
 const batchMax=Math.max(0,Math.ceil(queue.pages.length/L.thumbCount)-1),at=Math.min(batch,batchMax),offset=at*L.thumbCount
 const undoRemove=()=>{if(!undo)return;const previous=undo;edit(previous);setStatus('已撤销移除。')}
 return <section className="lab-pdf" aria-label="PDF 工作台">
 <header className="pdf-head"><div><span>本机文件 · 原件只读</span><h3>整理 PDF 页面</h3></div>
 <label className="pdf-pick">选择 PDF 文件<input ref={input} type="file" aria-label="选择 PDF 文件" accept=".pdf,application/pdf" multiple disabled={!!busy} onChange={e=>{add(Array.from(e.currentTarget.files??[]));e.currentTarget.value=''}}/></label></header>
 <p className="pdf-note">最多 8 份 / 200 页，单份 20 MiB、合计 48 MiB；预计工作内存上限 256 MiB。缩略图限制 1200 万像素源图，超大图可能不显示；输出复制原始页面，不采用缩略图。本次打开的页面可通过实验室“准备离线使用”载入本地引擎与字库；关闭或刷新后需重新准备。仅支持静态页，不保留目录和文档元数据。加密、签名、表单、附件、脚本、图层、外部资源及带批注/链接的文件不支持；不适合处理未经信任的复杂文档。</p>
 <div role="status" aria-live="polite" className="pdf-message">{busy||status}</div>
 {busy&&<button onClick={()=>current.current?.abort()}>取消当前操作</button>}
 <fieldset disabled={!!busy} className="pdf-columns"><legend className="pdf-sr">文件、页面与输出</legend>
 <section className="pdf-sources" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(!busy&&e.dataTransfer.files.length)add(Array.from(e.dataTransfer.files))}}>
 <h4>源文件 <small>{queue.sources.length} / {L.files}</small></h4>
 {!queue.sources.length&&<p>选择或拖入 PDF 开始整理。</p>}
 {queue.sources.map((s,i)=><div className="pdf-source" key={s.id} draggable onDragStart={e=>{drag.current={kind:'file',index:i};e.dataTransfer.setData('text/plain','orbit-pdf-file')}} onDragEnd={()=>{drag.current=null}} onDragOver={e=>e.preventDefault()} onDrop={e=>drop(e,'file',i)}>
 <strong><FileText size={15}/> {s.name}</strong><small>来源 {i+1} · 原 {s.count} 页</small><div className="pdf-arrows">
 <button aria-label={'上移文件 '+s.name} disabled={i===0} onClick={()=>move('file',i,i-1)}><ArrowUp/></button>
 <button aria-label={'下移文件 '+s.name} disabled={i===queue.sources.length-1} onClick={()=>move('file',i,i+1)}><ArrowDown/></button>
 <button aria-label={'移除文件 '+s.name} onClick={()=>{edit({sources:queue.sources.filter(x=>x!==s),pages:queue.pages.filter(p=>p.source!==s.id)},true);if(scope===s.id)setScope('');setThumbs(new ThumbnailSession())}}><Trash2/></button>
 </div></div>)}
 <button disabled={!undo} onClick={undoRemove}><Undo2 size={15}/> 撤销移除</button>
 <button disabled={!queue.sources.length&&!undo} onClick={clear}>清空工作台</button>
 </section>
 <section className="pdf-center"><h4>页面队列 <small>已选 {selected.size} / {queue.pages.length} 页</small></h4>
 <p>点击选择；Shift 连选。拖动或用方向按钮调整顺序。</p><div className="pdf-grid">
 {queue.pages.slice(offset,offset+L.thumbCount).map((p,local)=>{
 const i=offset+local,s=queue.sources.find(s=>s.id===p.source)!,label=s.name+' 原第 '+p.number+' 页'
 return <div key={p.key} className={'pdf-card'+(selected.has(p.key)?' is-selected':'')} draggable onDragStart={e=>{drag.current={kind:'page',index:i};e.dataTransfer.setData('text/plain','orbit-pdf-page')}} onDragEnd={()=>{drag.current=null}} onDragOver={e=>e.preventDefault()} onDrop={e=>drop(e,'page',i)}>
 <button className="pdf-face" aria-pressed={selected.has(p.key)} aria-label={'选择 '+label} onClick={e=>choose(i,e.shiftKey)} onKeyDown={e=>{if(e.altKey&&(e.key==='ArrowUp'||e.key==='ArrowDown')){e.preventDefault();move('page',i,Math.min(queue.pages.length-1,Math.max(0,i+(e.key==='ArrowUp'?-1:1))))}}}>
 <span className="pdf-paper"><Thumbnail session={thumbs} source={s} page={p}/></span><strong>#{i+1} · {s.name}</strong><small>原第 {p.number} 页 · {wrap(p.angle+p.offset)}°</small></button>
 <div className="pdf-arrows"><button disabled={!i} aria-label={'上移 '+label} onClick={()=>move('page',i,i-1)}><ArrowUp/></button>
 <button disabled={i===queue.pages.length-1} aria-label={'下移 '+label} onClick={()=>move('page',i,i+1)}><ArrowDown/></button>
 <button aria-label={'移除 '+label} onClick={()=>edit({...queue,pages:queue.pages.filter(x=>x!==p)},true)}><Trash2/></button></div></div>
 })}</div>
 {batchMax>0&&<div className="pdf-pager"><button disabled={!at} onClick={()=>setBatch(at-1)}>上一组页面</button><small>{at+1} / {batchMax+1}</small><button disabled={at===batchMax} onClick={()=>setBatch(at+1)}>下一组页面</button></div>}
 </section>
 <section className="pdf-plan"><h4>输出设置</h4>
 <label>操作模式<select aria-label="操作模式" value={mode} onChange={e=>{setMode(e.target.value as Mode);if(queue.pages.length)changed()}}><option value="merge">合并全部页面</option><option value="extract">提取已选页面</option><option value="split">拆分队列</option></select></label>
 <label>页码范围来源<select aria-label="页码范围来源" value={scope} onChange={e=>setScope(e.target.value)}><option value="">当前输出队列</option>{queue.sources.map((s,i)=><option key={s.id} value={s.id}>来源 {i+1}：{s.name}（原页码）</option>)}</select></label>
 <label>页码表达式<input value={expr} placeholder="1,3-5,8" onChange={e=>setExpr(e.target.value)}/></label>
 <button onClick={rangeSelect}>应用页码选择</button>
 <div className="pdf-rot"><button onClick={()=>rotate(false)}><RotateCw size={15}/>选中页顺时针 90°</button><button disabled={!queue.pages.length} onClick={()=>rotate(true)}>全部顺时针 90°</button></div>
 {mode==='split'&&<><label>拆分方式<select aria-label="拆分方式" value={split} onChange={e=>{setSplit(e.target.value as Split);changed()}}><option value="page">每页一份</option><option value="every">每 N 页一份</option><option value="ranges">自定区间</option></select></label>
 {split==='every'&&<label>每份页数<input inputMode="numeric" value={every} onChange={e=>{setEvery(e.target.value);changed()}}/></label>}
 {split==='ranges'&&<label>拆分区间（分号分份，按输出队列位置）<input value={ranges} onChange={e=>{setRanges(e.target.value);changed()}}/></label>}</>}
 <label>输出名称<input value={prefix} maxLength={90} onChange={e=>{setPrefix(e.target.value);if(queue.sources.length)changed()}}/></label>
 <details open><summary>输出次序及名称 · {outputPlan.groups.length} 份</summary><ol>{outputPlan.groups.map((g,i)=><li key={i}><b>{outputPlan.names[i]}</b> · {g.length} 页<br/>{g.map(p=>(queue.sources.find(s=>s.id===p.source)?.name??'')+' p'+p.number).join(' → ')}</li>)}</ol></details>
 <small>{outputPlan.error||('预计工作量 '+Math.ceil(outputPlan.estimate/1024**2)+' MiB；每份生成后重新读取验证。')}</small>
 {outputPlan.estimate>L.workingBytes&&<p>预计工作内存超限，请分批。</p>}
 <button className="pdf-primary" disabled={!outputPlan.groups.length||outputPlan.estimate>L.workingBytes} onClick={generate}>生成 PDF</button>
 <button disabled={!outputs.length} onClick={save}>保存结果{outputs.length>1?'（ZIP）':''}</button>
 </section></fieldset></section>
}
