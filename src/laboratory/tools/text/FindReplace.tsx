import {useEffect,useRef,useState} from 'react'
import {ListFilter,Replace} from 'lucide-react'
import {CopyText,JumpToResult,useToolFeedback,useToolValue} from '../../runtime'
import {DownloadText,ImportText} from './TextFile'
import {FIELD_LIMIT,MATCH_LIMIT,newRule,RULE_LIMIT,TIME_LIMIT_MS,type ReplaceReply,type Rule} from './replaceModel'
import {TEXT_LIMIT} from './textModel'
import ReplaceWorker from './replace.worker?worker&inline'

const initialRules=[newRule(1)]
const copy={idle:'先预览，确认后才会覆盖原文。',stale:'原文或规则已修改，请重新预览。',cancelled:'预览已取消，原文未改变。',applied:'已替换原文，可撤销。',undone:'已恢复替换前的原文。'}
interface Job {id:number; worker:Worker; timer:number}
type Status=keyof typeof copy|'busy'|'done'
export default function FindReplace(){
  const [source,setSource]=useToolValue('replace-source','',true)
  const [rules,setRules]=useToolValue<Rule[]>('replace-rules',initialRules,true)
  const [undo,setUndo]=useToolValue<string|null>('replace-undo',null,true)
  const [status,setStatus]=useState<Status>('idle'),[reply,setReply]=useState<ReplaceReply|null>(null)
  const [hint,setHint]=useState(''),[inIme,setInIme]=useState(false)
  const composing=useRef(false),job=useRef<Job|null>(null),generation=useRef(0),feedback=useToolFeedback()

  function stop(){
    generation.current++
    if(job.current){window.clearTimeout(job.current.timer);job.current.worker.terminate();job.current=null}
  }
  useEffect(()=>()=>{stop()},[])
  function invalidate(){stop();setReply(null);setStatus(status==='idle'?'idle':'stale');setHint('')}
  function changeSource(v:string){
    invalidate()
    if(v.length>TEXT_LIMIT){setHint('原文超过上限，已保留之前的输入。请分段粘贴。');return}
    setSource(v);setUndo(null)
  }
  function edit(next:Rule[]){invalidate();setRules(next)}
  function patch(i:number,part:Partial<Rule>){edit(rules.map((r,j)=>j===i?{...r,...part}:r))}
  function move(i:number,d:1|-1){const next=rules.slice();[next[i],next[i+d]]=[next[i+d],next[i]];edit(next)}
  function preview(){
    if(composing.current)return
    stop();setReply(null);setHint('')
    const id=generation.current
    function settle(value:ReplaceReply){
      if(generation.current!==id)return
      stop();setReply(value);setStatus('done')
    }
    try{
      const worker=new ReplaceWorker()
      const timer=window.setTimeout(()=>settle({errors:[{row:null,message:'预览超时，已终止本次任务。请简化规则或缩短原文，重试将使用新的 Worker。'}]}),TIME_LIMIT_MS)
      job.current={id,worker,timer}
      worker.onmessage=({data}:MessageEvent<ReplaceReply>)=>settle(data)
      worker.onerror=()=>settle({errors:[{row:null,message:'本地替换 Worker 未能运行，请重试。'}]})
      worker.onmessageerror=()=>settle({errors:[{row:null,message:'无法读取替换结果，请分段重试。'}]})
      setStatus('busy');worker.postMessage({source,rules})
    }catch{settle({errors:[{row:null,message:'无法启动本地 Worker，原文未改变。请重试。'}]})}
  }
  const result=reply&&'result' in reply?reply.result:null, errors=reply&&'errors' in reply?reply.errors:[]
  // 保持按钮和反馈节点稳定。反复挂载会触发长文本输入框的样式重算，阻塞取消和切换。
  const progress=status==='busy'?'正在本地计算，可取消或切换工具。':status==='done'?'':copy[status]
  const problems=errors.map(e=>(e.row===null?'':('第 '+(e.row+1)+' 条：'))+e.message)
  if(problems.length)problems.push('原文未改变。')
  const canRun=!inIme&&status!=='busy', canApply=!inIme&&result!==null&&result.text!==source
  function apply(){
    if(composing.current||!canApply||!result)return
    stop();setUndo(source);setSource(result.text);setReply(null);setStatus('applied');setHint('');feedback(copy.applied)
  }
  function restore(){
    if(composing.current||undo===null)return
    stop();setSource(undo);setUndo(null);setReply(null);setStatus('undone');setHint('');feedback(copy.undone)
  }
  return <div className="lab-fieldset lab-replace" onCompositionStart={()=>{composing.current=true;setInIme(true);invalidate()}} onCompositionEnd={()=>{composing.current=false;setInIme(false)}}>
    <JumpToResult targetId="lab-replace-result"/>
    <div className="lab-fields-split">
      <section className="lab-fields-panel"><h3><ListFilter aria-hidden="true"/>原文与规则</h3>
        <label>原文<textarea aria-label="待替换原文" value={source} onChange={e=>changeSource(e.target.value)} spellCheck={false} placeholder="粘贴要批量整理的文本…"/></label>
        <div className="lab-controls"><ImportText current={source} onChange={changeSource}/></div>
        <p className="lab-hint">从上往下执行，后一条读取前一条的结果。普通文本将 $ 和换行原样处理；正则支持 $1、$&lt;名称&gt;、$&amp;，$$ 表示一个 $。</p>
        {rules.map((rule,i)=>{
          const error=errors.find(e=>e.row===i), count=result?.counts[i]
          return <fieldset className="lab-replace-rule" key={rule.id}><legend>规则 {i+1}</legend>
            <div className="lab-controls">
              <label className="lab-diff-check"><input type="checkbox" checked={rule.enabled} onChange={e=>patch(i,{enabled:e.target.checked})}/>启用</label>
              <button aria-label={'规则 '+(i+1)+' 上移'} disabled={!i} onClick={()=>move(i,-1)}>上移</button>
              <button aria-label={'规则 '+(i+1)+' 下移'} disabled={i===rules.length-1} onClick={()=>move(i,1)}>下移</button>
              <button aria-label={'删除规则 '+(i+1)} onClick={()=>edit(rules.filter((_,j)=>j!==i))}>删除</button>
            </div>
            <label>匹配方式<select value={rule.mode} onChange={e=>patch(i,{mode:e.target.value as Rule['mode']})}><option value="literal">普通文本</option><option value="regex">正则表达式</option></select></label>
            <div className="lab-fields-pair">
              <label>查找<textarea aria-label={'规则 '+(i+1)+' 查找'} value={rule.find} spellCheck={false} maxLength={FIELD_LIMIT} onChange={e=>patch(i,{find:e.target.value})} aria-invalid={!!error} aria-describedby={error?'lab-rule-error-'+rule.id:undefined}/></label>
              <label>替换为<textarea aria-label={'规则 '+(i+1)+' 替换为'} value={rule.replacement} spellCheck={false} maxLength={FIELD_LIMIT} onChange={e=>patch(i,{replacement:e.target.value})} placeholder="留空表示删除命中内容"/></label>
            </div>
            <div className="lab-controls">
              <label className="lab-diff-check"><input type="checkbox" checked={rule.caseSensitive} onChange={e=>patch(i,{caseSensitive:e.target.checked})}/>区分大小写</label>
              <label className="lab-diff-check"><input type="checkbox" checked={rule.global} onChange={e=>patch(i,{global:e.target.checked})}/>全局替换（关闭时仅首个）</label>
            </div>
            {error&&<p id={'lab-rule-error-'+rule.id} className="lab-inline-error">第 {i+1} 条：{error.message}</p>}
            {count&&<p className="lab-hint">{rule.enabled?'命中 '+count.hits+' 次，实际替换 '+count.changed+' 次':'未启用'}</p>}
          </fieldset>
        })}
        <div className="lab-controls"><button disabled={rules.length>=RULE_LIMIT} onClick={()=>edit([...rules,newRule(Math.max(0,...rules.map(r=>r.id))+1)])}>添加规则</button>
          <button className="lab-primary-action" disabled={!canRun} onClick={preview}>预览替换</button>
          <button hidden={status!=='busy'} onClick={()=>{stop();setStatus('cancelled')}}>取消预览</button>
        </div>
        <small>仅在本次实验室处理。最多 {RULE_LIMIT} 条规则，每个查找或替换框最多 {FIELD_LIMIT} 个 UTF-16 码元。输入及每步输出最多 {TEXT_LIMIT} 个码元，合计最多 {MATCH_LIMIT} 次匹配，超时 {TIME_LIMIT_MS/1000} 秒。</small>
      </section>
      <section className="lab-fields-panel" id="lab-replace-result" tabIndex={-1}><h3><Replace aria-hidden="true"/>替换预览</h3>
        {hint&&<p role="alert" className="lab-inline-error">{hint}</p>}
        {/* 隐藏时也保留文本节点，避免超时与重试时增删节点触发长原文的样式重算。 */}
        <p role="status" hidden={!progress} className="lab-hint">{progress || ' '}</p>
        <div role="alert" hidden={!problems.length} className="lab-inline-error">{problems.join('\n') || ' '}</div>
        {result&&<>
          <p role="status">共命中 {result.hits} 次，实际替换 {result.changed} 次。{result.text===source?'最终文本与原文相同。':''}</p>
          {result.delta.lines.length>0&&<div className="lab-diff-grid" tabIndex={0} aria-label="替换前后差异">{result.delta.lines.map((line,i)=><div key={i} className="lab-replace-delta lab-diff-row" data-kind={line.side==='+'?'added':'removed'}><span className="lab-diff-kind">{line.side==='+'?'＋ 增加':'− 删除'} · 第 {line.line} 行</span><span className="lab-diff-line">{line.text}</span></div>)}</div>}
          {result.delta.abbreviated&&<small>仅展示差异片段，请在完整结果中核对长文本。</small>}
          <label>完整结果<textarea aria-label="替换完整结果" value={result.text} readOnly spellCheck={false}/></label>
          <div className="lab-controls"><button className="lab-primary-action" disabled={!canApply} onClick={apply}>确认替换原文</button><CopyText text={result.text} label="复制替换结果"/><DownloadText name="替换结果.txt" text={result.text}/></div>
        </>}
        {undo!==null&&<button disabled={inIme} onClick={restore}>撤销上次替换</button>}
      </section>
    </div>
  </div>
}
