import {useRef, useState} from 'react'
import {Calculator, ArrowRightLeft, Delete, Equal} from 'lucide-react'
import {CopyText, JumpToResult, useAngleMode, useToolFeedback, useToolValue, type ToolProps} from '../../runtime'
import {displayNumber, evaluate, EXPRESSION_LIMIT, type AngleMode} from './calculator'
import {convert,numericInput,unitGroups} from './units'
import './fields.css'

const keys = ['sin(','cos(','tan(','sqrt(','abs(','log(','ln(','^','(',')','π','e','7','8','9','÷','4','5','6','×','1','2','3','−','0','.','%','+']
type RecordItem = {expression:string; angle:AngleMode; raw:number}
function Scientific() {
  const [expr,setExpr]=useToolValue('expression','',true), [angle,setAngle]=useAngleMode()
  const [history,setHistory]=useToolValue<RecordItem[]>('history',[],true)
  const [result,setResult]=useToolValue<RecordItem|null>('answer',null), [error,setError]=useState('')
  const input=useRef<HTMLInputElement>(null), feedback=useToolFeedback()
  const active = result && expr===result.expression && angle===result.angle ? result : null
  function change(value:string) { if(value.length>EXPRESSION_LIMIT){setResult(null);setError('表达式最多 512 个字符；已保留原输入，请分段计算。');return}setExpr(value);setResult(null);setError('') }
  function calculate() {
    try {
      const raw=evaluate(expr,angle), item={expression:expr,angle,raw}
      setResult(item);setError('');setHistory(prev=>[item,...prev.filter(h=>h.expression!==expr||h.angle!==angle)].slice(0,24))
    } catch(e){setResult(null);setError((e as Error).message)}
  }
  function insert(s:string, remove=false) {
    const el=input.current;let begin=el?.selectionStart??expr.length;const end=el?.selectionEnd??begin
    if (remove && begin===end) begin=Math.max(0,begin-1)
    change(expr.slice(0,begin)+s+expr.slice(end))
    el?.focus()
    requestAnimationFrame(()=>el?.setSelectionRange(begin+s.length,begin+s.length))
  }
  function clearInput() { if (!expr||window.confirm('清空当前表达式？会话计算记录将保留。')) {change('');input.current?.focus()} }
  return <div className="lab-fieldset">
    <JumpToResult targetId="lab-calc-result"/>
    <div className="lab-fields-split"><section className="lab-fields-panel">
      <h3><Calculator aria-hidden="true"/>科学计算器</h3>
      <div className="lab-controls" aria-label="角度模式">{(['DEG','RAD'] as const).map(m=><button key={m} className="lab-chip" aria-pressed={angle===m} onClick={()=>{setAngle(m);setResult(null);setError('')}}>{m} · {m==='DEG'?'角度':'弧度'}</button>)}</div>
      <form onSubmit={e=>{e.preventDefault();calculate()}}><label>表达式<input aria-label="表达式" ref={input} className="lab-expression" value={expr} autoComplete="off" spellCheck={false} onChange={e=>change(e.target.value)} placeholder="例如 π × (12 ÷ 2)^2" onKeyDown={e=>{if(e.nativeEvent.isComposing&&e.key==='Enter')e.preventDefault()}}/></label>
      <div className="lab-keypad">{keys.map(k=><button type="button" key={k} onClick={()=>insert(k)}>{k==='sqrt('?'√':k.length>1&&k.endsWith('(')?k.slice(0,-1):k}</button>)}</div>
      <div className="lab-controls"><button type="button" disabled={!expr} onClick={clearInput}>清除输入</button><button type="button" disabled={!expr} onClick={()=>insert('',true)}><Delete aria-hidden="true"/>退格</button><button className="lab-primary-action" type="submit"><Equal aria-hidden="true"/>计算</button></div></form>
      <p className="lab-hint">% 表示除以 100。幂先于负号并从右向左计算，其次乘除，最后加减。函数用括号，乘法需写 ×。显示和复制最多 13 位有效数字，代入时保留计算精度。</p>
    </section><section className="lab-fields-panel" id="lab-calc-result" tabIndex={-1}><h3>计算结果</h3>
      {error?<p role="alert" className="lab-inline-error">{error}</p>:active?<><output className="lab-big-number" aria-label="计算结果">{displayNumber(active.raw)}</output><div className="lab-controls"><CopyText text={displayNumber(active.raw)} label="复制结果"/><button onClick={()=>{change(String(active.raw));input.current?.focus();feedback('已将结果代入表达式。')}}>代入结果</button></div></>:<p className="lab-hint">输入表达式并按 Enter 或「计算」。</p>}
      <details className="lab-fields-details"><summary>本次计算记录（{history.length}）</summary>{history.length>0?<><ul className="lab-history">{history.map(h=><li key={h.angle+':'+h.expression}><button onClick={()=>{setAngle(h.angle);setExpr(h.expression);setResult(h);setError('')}}>{h.expression} = {displayNumber(h.raw)} <small>{h.angle}</small></button></li>)}</ul><button onClick={()=>{if(window.confirm('清空本次会话的计算记录？'))setHistory([])}}>清空计算记录</button></>:<p>尚无记录。</p>}</details>
    </section></div>
  </div>
}

function Units() {
  const [group,setGroup]=useToolValue('unit-group','长度'),[from,setFrom]=useToolValue('unit-from','m'),[to,setTo]=useToolValue('unit-to','mm'),[input,setInput]=useToolValue('unit-input','',true)
  const units=(unitGroups.find(g=>g.name===group)??unitGroups[0]).units
  let n:number|null=null,error=''
  if(input.trim())try{n=convert(group,from,to,numericInput(input))}catch(e){error=(e as Error).message}
  const relation = group==='温度'?'温度按零点偏移后换算，不是简单相乘。':'1 '+from+' = '+displayNumber(convert(group,from,to,1))+' '+to
  const options=units.map(u=><option key={u.symbol} value={u.symbol}>{u.name} · {u.symbol}</option>)
  return <div className="lab-fieldset"><JumpToResult targetId="lab-unit-result"/><div className="lab-fields-split"><section className="lab-fields-panel">
    <h3><ArrowRightLeft aria-hidden="true"/>单位换算</h3><label>量纲<select aria-label="量纲" value={group} onChange={e=>{const g=unitGroups.find(g=>g.name===e.target.value)!;setGroup(g.name);setFrom(g.units[0].symbol);setTo(g.units[1].symbol)}}>{unitGroups.map(g=><option key={g.name}>{g.name}</option>)}</select></label>
    <label>换算数值<input aria-label="换算数值" autoComplete="off" inputMode="decimal" value={input} onChange={e=>setInput(e.target.value)} placeholder="输入数值"/></label>
    <div className="lab-fields-pair"><label>从单位<select aria-label="从单位" value={from} onChange={e=>setFrom(e.target.value)}>{options}</select></label><label>到单位<select aria-label="到单位" value={to} onChange={e=>setTo(e.target.value)}>{options}</select></label></div>
    <button onClick={()=>{setFrom(to);setTo(from);if(n!==null)setInput(String(n))}}><ArrowRightLeft aria-hidden="true"/>互换方向</button>
    <p className="lab-hint">常用目标单位</p><div className="lab-controls">{units.map(u=><button key={u.symbol} aria-pressed={to===u.symbol} onClick={()=>setTo(u.symbol)}>{u.symbol}</button>)}</div>
  </section><section className="lab-fields-panel" id="lab-unit-result" tabIndex={-1}><h3>换算结果</h3>
  {error?<p role="alert" className="lab-inline-error">{error}</p>:n!==null?<><output className="lab-big-number" aria-label="换算结果">{displayNumber(n)} <small>{to}</small></output><CopyText text={displayNumber(n)+' '+to} label="复制换算结果"/></>:<p>输入数值后显示结果。</p>}
  <p className="lab-hint">{relation}</p></section></div></div>
}
export default function MathTool({tab}:ToolProps){return tab==='units'?<Units/>:<Scientific/>}
