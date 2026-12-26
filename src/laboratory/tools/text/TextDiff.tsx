import {useEffect,useMemo,useRef,useState} from 'react'
import {GitCompareArrows,ArrowRightLeft} from 'lucide-react'
import {JumpToResult,useToolValue} from '../../runtime'
import WorkerDiff from './diff.worker?worker&inline'
import {type DiffData} from './lineDiff'
import {FILE_LIMIT_NOTE,TEXT_LIMIT} from './textModel'
import {ImportText} from './TextFile'
const PAGE=50, names={added:'＋ 新增',removed:'− 删除',modified:'≈ 修改',same:'＝ 相同'}
type Inputs={left:string;right:string;ignore:boolean}
const equal=(a:Inputs|null,b:Inputs)=>a&&a.left===b.left&&a.right===b.right&&a.ignore===b.ignore
export default function TextDiff(){
  const [left,setLeft]=useToolValue('diff-left','',true),[right,setRight]=useToolValue('diff-right','',true),[ignore,setIgnore]=useToolValue('diff-ignore',false)
  const [paused,setPaused]=useState<Inputs|null>(null),[response,setResponse]=useState<{input:Inputs;result?:DiffData;error?:string}|null>(null)
  const [rejected,setRejected]=useState(''),[retry,setRetry]=useState(0),[view,setView]=useState({page:0,selected:-1})
  const cancel=useRef<()=>void>(()=>{}), region=useRef<HTMLDivElement>(null)
  const input=useMemo(()=>({left,right,ignore}),[left,right,ignore]),stopped=equal(paused,input)
  const settled=response&&equal(response.input,input)&&!stopped?response:null
  const tooBig=Math.max(left.length,right.length)>TEXT_LIMIT, has=!!(left||right)
  useEffect(()=>{
    if(!has||tooBig||stopped)return
    let live=true,w:Worker|undefined
    const t=setTimeout(()=>{
      try{
        w=new WorkerDiff()
        w.onmessage=({data}:MessageEvent<{result?:DiffData;error?:string}>)=>{if(live)setResponse({input,...data});w?.terminate()}
        w.onerror=()=>{if(live)setResponse({input,error:'比较任务启动失败，请重试或分段输入。'});w?.terminate()}
        w.postMessage(input)
      }catch{if(live)setResponse({input,error:'此浏览器无法运行本地比较 Worker，请使用支持 Worker 的浏览器。'})}
    },160)
    function stop(){live=false;clearTimeout(t);w?.terminate()}
    cancel.current=stop
    return stop
  },[input,has,stopped,tooBig,retry])
  function reset(){setRetry(n=>n+1);setRejected('');cancel.current();setPaused(null);setResponse(null);setView({page:0,selected:-1})}
  const result=settled?.result, leftLines=useMemo(()=>left.split(/\r\n|[\r\n]/),[left]), rightLines=useMemo(()=>right.split(/\r\n|[\r\n]/),[right])
  function jump(dir:1|-1){
    if(!result?.changes.length)return
    const idx=view.selected<0?(dir>0?0:result.changes.length-1):(view.selected+dir+result.changes.length)%result.changes.length
    const row=result.changes[idx];setView({page:Math.floor(row/PAGE),selected:idx})
    requestAnimationFrame(()=>region.current?.querySelector<HTMLElement>('[data-row="'+row+'"]')?.scrollIntoView({block:'nearest'}))
  }
  return <div className="lab-fieldset"><JumpToResult targetId="lab-diff-result"/><div className="lab-fields-panel"><h3><GitCompareArrows aria-hidden="true"/>逐行对比</h3>
  <div className="lab-fields-split">{([{name:'原文本',value:left,set:setLeft},{name:'新文本',value:right,set:setRight}]).map(({name,value,set})=><div className="lab-diff-input" key={name}><label>{name}<textarea aria-label={name} value={value} spellCheck={false} onChange={e=>{if(e.target.value.length>TEXT_LIMIT){setRejected(name+'超过上限，保留之前的输入。请分段粘贴。');return}reset();set(e.target.value)}}/></label><ImportText current={value} title={'导入'+name} onChange={v=>{reset();set(v)}}/></div>)}</div>
  <div className="lab-controls"><button onClick={()=>{reset();setLeft(right);setRight(left)}}><ArrowRightLeft aria-hidden="true"/>交换两侧</button><label className="lab-diff-check"><input type="checkbox" checked={ignore} onChange={e=>{reset();setIgnore(e.target.checked)}}/>忽略空白</label></div>
  {rejected&&<p role="alert" className="lab-inline-error">{rejected}</p>}<p className="lab-hint">{FILE_LIMIT_NOTE} 每侧最多 6000 行。忽略空白时移除行内空白后对比；保留原文显示。</p></div>
  <section className="lab-fields-panel" id="lab-diff-result" tabIndex={-1}><h3>差异结果</h3>{!has?<p className="lab-hint">输入任意一侧后自动比较。</p>:tooBig?<p role="alert" className="lab-inline-error">输入过长，请分段处理。</p>:stopped?<><p role="status">比较已取消，原文保留。</p><button onClick={()=>{setPaused(null);setRetry(n=>n+1)}}>重新比较</button></>:settled?.error?<><p role="alert" className="lab-inline-error">{settled.error}</p><button onClick={()=>{setResponse(null);setRetry(n=>n+1)}}>重试比较</button></>:!result?<><p role="status">正在准备或计算差异…</p><button onClick={()=>{cancel.current();setPaused(input);setResponse(null)}}>取消比较</button></>:<>
  <p role="status">共 {result.changes.length} 处差异：新增 {result.counts.added}，删除 {result.counts.removed}，修改 {result.counts.modified}。</p>
  {!!result.changes.length&&<div className="lab-controls"><button onClick={()=>jump(-1)}>上一处</button><button onClick={()=>jump(1)}>下一处</button>{view.selected>=0&&<span>第 {view.selected+1} / {result.changes.length} 处</span>}</div>}
  <div className="lab-diff-grid" ref={region} tabIndex={0} aria-label="逐行差异"><div className="lab-diff-heading"><span>原文本</span><span>新文本</span></div>{result.rows.slice(view.page*PAGE,(view.page+1)*PAGE).map((r,i)=>{
    const row=view.page*PAGE+i
    return <div className="lab-diff-row" data-kind={r.kind} data-current={view.selected>=0&&result.changes[view.selected]===row} data-row={row} key={row}><span className="lab-diff-kind">{names[r.kind]}</span><span className="lab-diff-line" data-side="原">{r.left===null?'—':<><small>{r.left+1}</small> {leftLines[r.left]}</>}</span><span className="lab-diff-line" data-side="新">{r.right===null?'—':<><small>{r.right+1}</small> {rightLines[r.right]}</>}</span></div>
  })}</div>{result.rows.length>PAGE&&<div className="lab-controls"><button disabled={!view.page} onClick={()=>setView({page:view.page-1,selected:-1})}>上页</button><span>{view.page+1} / {Math.ceil(result.rows.length/PAGE)} 页</span><button disabled={(view.page+1)*PAGE>=result.rows.length} onClick={()=>setView({page:view.page+1,selected:-1})}>下页</button></div>}
  </>}</section></div>
}
