import {useEffect,useState} from 'react'
import {ListOrdered} from 'lucide-react'
import StatsWorker from './stats.worker?worker&inline'
import {CopyText,JumpToResult,useToolFeedback,useToolValue} from '../../runtime'
import {cleanActions,cleanText,FILE_LIMIT_NOTE,TEXT_LIMIT,textStats,type CleanAction} from './textModel'
import {DownloadText,ImportText} from './TextFile'

const labels={characters:'字符数',withoutSpace:'不含空白',han:'汉字',words:'英文单词',lines:'行数',bytes:'UTF-8 字节'}
export default function CleanText(){
  const [s,set]=useToolValue('clean-source','',true),[action,setAction]=useToolValue<CleanAction>('clean-action','trim')
  const [undo,setUndo]=useToolValue<string|null>('clean-undo',null,true),[preview,setPreview]=useState<{s:string;action:CleanAction;text:string}|null>(null)
  const [stats,setStats]=useState<{s:string;v:ReturnType<typeof textStats>}|null>(null),[error,setError]=useState(''),feedback=useToolFeedback()
  const [statsFailure,setStatsFailure]=useState<string|null>(null)
  useEffect(()=>{
    if(s.length>TEXT_LIMIT)return
    let live=true,w:Worker|undefined
    const fail=()=>{if(live)setStatsFailure(s);w?.terminate()}
    const t=window.setTimeout(()=>{
      if(s.length<=8192){setStats({s,v:textStats(s)});return}
      try{
        w=new StatsWorker()
        w.onmessage=({data}:MessageEvent<{value?:ReturnType<typeof textStats>}>)=>{
          if(live&&data.value){setStats({s,v:data.value});setStatsFailure(null)}else if(live)fail()
          w?.terminate()
        }
        w.onerror=fail;w.postMessage(s)
      }catch{fail()}
    },s.length>4096?180:0)
    return()=>{live=false;clearTimeout(t);w?.terminate()}
  },[s])
  function change(v:string){if(v.length>TEXT_LIMIT){setPreview(null);setError('输入超过上限，保留之前的原文。请分段粘贴。');return}set(v);setUndo(null);setPreview(null);setError('')}
  const result=preview&&preview.s===s&&preview.action===action?preview:null, metrics=stats?.s===s?stats.v:null
  return <div className="lab-fieldset"><JumpToResult targetId="lab-clean-result"/><div className="lab-fields-split">
  <section className="lab-fields-panel"><h3><ListOrdered aria-hidden="true"/>统计与整理</h3>
    <label>原文<textarea aria-label="原文" value={s} onChange={e=>change(e.target.value)} placeholder="粘贴比赛说明或待整理的文本…" spellCheck={false}/></label>
    <div className="lab-controls"><ImportText current={s} onChange={change}/>{s&&<DownloadText text={s} name="原文.txt"/>}</div>
    <label>整理方式<select aria-label="整理方式" value={action} onChange={e=>{setAction(e.target.value as CleanAction);setPreview(null);setError('')}}>{Object.entries(cleanActions).map(([key,val])=><option key={key} value={key}>{val}</option>)}</select></label>
    <div className="lab-controls"><button className="lab-primary-action" disabled={!s||s.length>TEXT_LIMIT} onClick={()=>{try{const text=cleanText(s,action);if(text.length>TEXT_LIMIT)throw new Error('整理结果超过输入上限，请将原文分段后处理。');setPreview({s,action,text});setError('')}catch(e){setError((e as Error).message)}}}>预览整理</button>{undo!==null&&<button onClick={()=>{set(undo);setUndo(null);setPreview(null);feedback('已撤销替换。')}}>撤销替换</button>}</div>
    <p className="lab-hint">{FILE_LIMIT_NOTE} 去重、删空行、排序使用原文首个换行样式，保留末尾换行。</p>
  </section><section className="lab-fields-panel" id="lab-clean-result" tabIndex={-1}><h3>文本统计</h3>
    {s.length>TEXT_LIMIT?<p role="alert" className="lab-inline-error">内容超过上限，请分段处理。</p>:metrics?<><dl className="lab-text-stats">{Object.entries(labels).map(([key,label])=><div key={key}><dt>{label}</dt><dd>{metrics[key as keyof typeof labels]}</dd></div>)}</dl><p className="lab-hint">{metrics.counting} 空文本为 0 行；末尾换行计一个空行。英文单词按连续字母计，词内撇号连写。</p></>:statsFailure===s?<p role="alert" className="lab-inline-error">无法启动本地大文本统计，请分段重试。</p>:<p role="status">正在更新统计…</p>}
    <h3>整理预览</h3>{error&&<p role="alert" className="lab-inline-error">{error}</p>}{result?<><textarea aria-label="整理预览结果" readOnly value={result.text}/><div className="lab-controls"><button disabled={result.text===s} onClick={()=>{setUndo(s);set(result.text);setPreview(null);feedback('已替换原文，可撤销。')}}>替换原文</button><CopyText text={result.text} label="复制整理结果"/><DownloadText text={result.text} name="整理结果.txt"/></div>{result.text===s&&<p>原文已符合此规则。</p>}</>:<p className="lab-hint">先预览，只有选择「替换原文」才会更改输入。</p>}</section>
  </div></div>
}
