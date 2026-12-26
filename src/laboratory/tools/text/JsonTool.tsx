import {useState} from 'react'
import {Braces} from 'lucide-react'
import {CopyText,JumpToResult,useToolValue} from '../../runtime'
import {formatJson} from './jsonFormat'
import {FILE_LIMIT_NOTE,TEXT_LIMIT} from './textModel'
import {DownloadText,ImportText} from './TextFile'
export default function JsonTool(){
  const [s,set]=useToolValue('json-source','',true),[indent,setIndent]=useToolValue<2|4>('indent',2)
  const [answer,setAnswer]=useState<{text:string|null;duplicates:number;status:string}|null>(null),[error,setError]=useState('')
  function clear(){setAnswer(null);setError('')}
  function change(v:string){if(v.length>TEXT_LIMIT){setAnswer(null);setError('输入超过上限，请分段粘贴。');return}set(v);clear()}
  function run(mode:'validate'|'compact'|'format'){
    try{const {text,duplicates}=formatJson(s,mode==='format'?indent:0);setAnswer({text:mode==='validate'?null:text,duplicates,status:mode==='validate'?'语法有效。':mode==='format'?'格式化完成。':'压缩完成。'});setError('')}
    catch(e){setAnswer(null);setError((e as Error).message)}
  }
  return <div className="lab-fieldset"><JumpToResult targetId="lab-json-result"/><div className="lab-fields-split"><section className="lab-fields-panel">
  <h3><Braces aria-hidden="true"/>JSON 工作台</h3><label>JSON 原文<textarea aria-label="JSON 原文" className="lab-mono" value={s} spellCheck={false} onChange={e=>change(e.target.value)} placeholder={'{"name":"ORBIT"}'}/></label>
  <div className="lab-controls"><ImportText current={s} onChange={change}/></div><label>缩进<select aria-label="缩进" value={indent} onChange={e=>{setIndent(Number(e.target.value) as 2|4);clear()}}><option value={2}>2 空格</option><option value={4}>4 空格</option></select></label>
  <div className="lab-controls"><button disabled={!s} className="lab-primary-action" onClick={()=>run('format')}>格式化</button><button disabled={!s} onClick={()=>run('compact')}>压缩</button><button disabled={!s} onClick={()=>run('validate')}>校验语法</button></div><p className="lab-hint">{FILE_LIMIT_NOTE} 仅改变结构空白，保留数字、字符串和键的原始写法；不覆盖原文。</p>
  </section><section className="lab-fields-panel" id="lab-json-result" tabIndex={-1}><h3>JSON 结果</h3>
  {error?<p role="alert" className="lab-inline-error">{error} 原文未改变。</p>:answer?<><p role="status">{answer.status}</p>{answer.duplicates>0&&<p className="lab-inline-error">发现 {answer.duplicates} 处重复键，已原样保留。其他程序读取时可能只保留最后一项。</p>}
  {answer.text!==null&&<><textarea className="lab-mono" readOnly aria-label="JSON 输出" value={answer.text}/><div className="lab-controls"><CopyText text={answer.text} label="复制 JSON"/><DownloadText text={answer.text} name="内容.json"/></div></>}</>:<p className="lab-hint">校验或排版后在这里查看结果。</p>}</section></div></div>
}
