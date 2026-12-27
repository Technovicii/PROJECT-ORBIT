import {useState,type Dispatch,type SetStateAction} from 'react'
import {CopyText,useToolValue} from '../../runtime'
import {applyFormula,displayNumber,EXPRESSION_LIMIT,formulaNames,type AngleMode} from './calculator'
import {numericInput} from './units'
import {configureHistory,emptyNotebook,HISTORY_MAX,NAME_MAX,sameCalculation,saveFormula,type Calculation,type SavedFormula} from './notebook'
import type {NotebookAccess} from './useNotebook'

type Draft=Omit<SavedFormula,'id'>&{id:string|null}
type Props={notebook:NotebookAccess;angle:AngleMode;session:Calculation[];setSession:Dispatch<SetStateAction<Calculation[]>>;reuse:(c:Calculation)=>void}
const emptyValues:Record<string,string>={}
export function NotebookDrawer({notebook:{book,error,update},angle,session,setSession,reuse}:Props){
  const [section,setSection]=useToolValue<'history'|'formulas'>('notebook-tab','history')
  const [draft,setDraft]=useToolValue<Draft|null>('formula-edit',null,true),[selected,select]=useToolValue<string|null>('formula-selected',null)
  const [values,setValues]=useToolValue('formula-inputs',emptyValues,true),[query,setQuery]=useState('')
  const [disabling,setDisabling]=useState(false),[editLimit,setEditLimit]=useState('')
  const saved=book.formulas.find(f=>f.id===selected),current=draft??saved
  // Session-only calculations made before opt-in aren't copied to the private store.
  const entries=book.enabled?[...session,...book.history.filter(h=>!session.some(old=>sameCalculation(h,old)))].slice(0,book.limit):session
  const replaceDraft=()=>!draft||window.confirm('放弃未保存的公式编辑？')
  function begin(f?:SavedFormula|Calculation){
    if(!replaceDraft())return
    setSection('formulas');setValues(emptyValues)
    setDraft({id:f&&'id'in f?f.id:null,name:f&&'name'in f?f.name:'',expression:f?.expression??'',angle:f?.angle??angle})
  }
  const visible=book.formulas.filter(f=>(f.name+' '+f.expression).toLowerCase().includes(query.trim().toLowerCase()))
  let names:string[]=[],parseError='',valueError='',preview:{raw:number;preview:string}|null=null
  if(current?.expression.trim()){
    try{names=formulaNames(current.expression)}catch(e){parseError=(e as Error).message}
    if(!parseError&&names.every(n=>values[n]?.trim())){
      try{preview=applyFormula(current.expression,current.angle,new Map(names.map(n=>[n,numericInput(values[n])])))}catch(e){valueError=(e as Error).message}
    }
  }
  async function save(){
    if(!draft)return
    // Generate a non-secret record identifier; saving works in offline HTTP contexts too.
    const id=draft.id??(globalThis.crypto?.randomUUID?.()||Date.now().toString(36)+'-'+Math.random().toString(36).slice(2))
    const f={...draft,id}
    if(await update(b=>saveFormula(b,f,!!draft.id),'公式已收藏到本机。')){setDraft(null);select(id)}
  }
  const eraseRow=async(item:Calculation)=>{
    if(book.enabled&&!(await update(b=>({...b,history:b.history.filter(h=>!sameCalculation(h,item))}))))return
    setSession(old=>old.filter(h=>!sameCalculation(h,item)))
  }
  async function clearHistory(){
    if(!window.confirm(book.enabled?'清空本次会话和本机已保存的全部计算记录？':'清空本次会话的计算记录？'))return
    if(book.enabled&&!(await update(b=>({...b,history:[]}), '已清空计算记录。')))return
    setSession([])
  }
  return <details className="lab-fields-details lab-notebook"><summary>历史 / 我的公式 · 本次计算记录（{entries.length}）</summary>
    <div className="lab-controls" aria-label="计算器抽屉"><button aria-pressed={section==='history'} onClick={()=>setSection('history')}>历史</button><button aria-pressed={section==='formulas'} onClick={()=>setSection('formulas')}>我的公式</button></div>
    {error&&<p role="alert" className="lab-inline-error">{error}</p>}
    {section==='history'?<>
      <p className="lab-hint">{book.enabled?'当前列表包含本次及已保存的记录；仅开启后的新计算写入本机。':'本次会话最多显示 24 条；离开实验室或刷新后清空。'}</p>
      {entries.length>0?<><ul className="lab-history">{entries.map(h=><li key={h.angle+':'+h.expression}>
        <button title="代回此表达式与角度模式" onClick={()=>reuse(h)}>{h.expression} = {displayNumber(h.raw)} <small>{h.angle}</small></button>
        <div className="lab-controls"><CopyText text={displayNumber(h.raw)} label="复制此结果"/><button onClick={()=>begin(h)}>收藏为公式</button><button onClick={()=>void eraseRow(h)}>删除此记录</button></div>
      </li>)}</ul><button onClick={()=>void clearHistory()}>清空计算记录</button></>:<p>尚无记录。</p>}
      <label className="lab-history-opt"><input type="checkbox" checked={book.enabled} onChange={e=>e.target.checked?void update(b=>configureHistory(b,b.limit,true),'已开启，仅记录此后的计算。'):setDisabling(true)}/>跨会话保存计算历史</label>
      {book.enabled&&<div className="lab-controls"><label>跨会话历史上限<input inputMode="numeric" type="number" min="1" max={HISTORY_MAX} value={editLimit||String(book.limit)} onChange={e=>setEditLimit(e.target.value)}/></label>
        <button onClick={()=>{const n=Number(editLimit||book.limit);if(n<book.history.length&&!window.confirm('降低上限会移除最早的记录，继续？'))return;void update(b=>configureHistory(b,n,b.enabled),'历史条数上限已更新。').then(ok=>{if(ok)setEditLimit('')})}}>应用上限</button></div>}
      {disabling&&book.enabled&&<div className="lab-notebook-box"><p>关闭后不再写入或显示旧的跨会话历史。要清除本机副本吗？</p>
        <div className="lab-controls">{[false,true].map(erase=><button key={String(erase)} onClick={()=>void update(b=>configureHistory(b,b.limit,false,erase),'跨会话历史已关闭。').then(ok=>{if(ok){setDisabling(false);if(erase)setSession([])}})}>{erase?'关闭并清除历史':'关闭，保留本机副本'}</button>)}<button onClick={()=>setDisabling(false)}>取消关闭</button></div></div>}
    </>:<>
      <div className="lab-notebook-tools"><label>搜索我的公式<input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="名称或表达式"/></label><button onClick={()=>begin()}>新建公式</button></div>
      <ul className="lab-formulas">{visible.map(f=><li key={f.id}><button aria-pressed={!draft&&selected===f.id} onClick={()=>{if(replaceDraft()){setDraft(null);select(f.id);setValues(emptyValues)}}}>{f.name} <small>{f.angle}</small></button></li>)}</ul>
      {!visible.length&&<p className="lab-hint">{query?'没有匹配的公式。':'尚未收藏公式。试试新建“圆截面积”：π×(d/2)^2。'}</p>}
      {current&&<div className="lab-notebook-box">{draft?<>
        <label>公式名称<input maxLength={NAME_MAX} value={draft.name} onChange={e=>setDraft({...draft,name:e.target.value})}/></label>
        <label>公式表达式<input maxLength={EXPRESSION_LIMIT} autoComplete="off" spellCheck={false} value={draft.expression} onChange={e=>setDraft({...draft,expression:e.target.value})} placeholder="π×(d/2)^2"/></label>
        <label>公式角度模式<select value={draft.angle} onChange={e=>setDraft({...draft,angle:e.target.value as AngleMode})}><option value="DEG">DEG · 角度</option><option value="RAD">RAD · 弧度</option></select></label>
        <p className="lab-hint">公式中的英文名称自动成为变量（最多 8 个，每个最多 16 个英文字母），π、e 和内置函数不可改写。只接受数值，不保存试算值。</p>
        <div className="lab-controls"><button onClick={()=>void save()}>保存公式</button><button onClick={()=>{setDraft(null);setValues(emptyValues)}}>取消编辑</button></div>
      </>:saved&&<><strong>{saved.name}</strong><code>{saved.expression}</code>
        <div className="lab-controls"><button onClick={()=>begin(saved)}>编辑公式</button><button onClick={()=>{if(window.confirm('从本机删除此收藏公式？'))void update(b=>({...b,formulas:b.formulas.filter(f=>f.id!==saved.id)}),'已删除公式。').then(ok=>{if(ok){select(null);setValues(emptyValues)}})}}>删除公式</button></div></>}
      <p className="lab-hint">试算模式：{current.angle}。{angle!==current.angle?'与计算器的 '+angle+' 不同；按公式自身的模式计算。':'与计算器角度模式一致。'} 不自动换算变量单位。</p>
      {parseError&&<p role="alert" className="lab-inline-error">{parseError}</p>}
      {names.map(n=><label key={n}>变量 {n}<input autoComplete="off" maxLength={64} value={values[n]??''} placeholder="请输入有限数字" onChange={e=>setValues({...values,[n]:e.target.value})}/></label>)}
      {valueError?<p role="alert" className="lab-inline-error">{valueError}</p>:preview?<><small>代入预览</small><code>{preview.preview}</code><output aria-label="公式试算结果" className="lab-big-number">{displayNumber(preview.raw)}</output><CopyText text={displayNumber(preview.raw)} label="复制试算结果"/></>:names.length>0&&<small>填写全部变量后显示代入预览与结果。</small>}
      </div>}
    </>}
    <details><summary>本机数据说明与清除</summary><p className="lab-hint">仅主动收藏的公式及开启后的计算历史保存在本浏览器的实验室专用存储，不上传，不含试算值、其他工具或资料库数据。保留的历史副本只会在重新开启后恢复。</p>
      <div className="lab-controls"><button onClick={()=>{if(window.confirm('清除本机计算历史，包括关闭时保留的副本？'))void update(b=>({...b,history:[]}),'已清除本机计算历史。').then(ok=>{if(ok)setSession([])})}}>清除本机历史</button>
      <button onClick={()=>{if(window.confirm('清除全部收藏公式和本机计算历史，并关闭跨会话保存？'))void update(emptyNotebook,'已清除本机计算器存储。',true).then(ok=>{if(ok){setSession([]);select(null);setDraft(null);setValues(emptyValues);setDisabling(false)}})}}>清除全部计算器存储</button></div></details>
  </details>
}
