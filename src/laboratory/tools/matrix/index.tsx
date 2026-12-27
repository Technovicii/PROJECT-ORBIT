import {useState} from 'react'
import {CopyText,JumpToResult,useToolValue,useToolFeedback} from '../../runtime'
import {GridEditor} from './GridEditor'
import {compute,identity,inputId,ops,rule,strings,tsv,type Answer,type Grid,type Op,type Slot} from './model'
import '../math/fields.css'
import './matrix.css'

const initialA=[['1','2'],['3','4']],initialB=identity(2)
export default function MatrixTool(){
  const [a,setA]=useToolValue<Grid>('matrix-a',initialA,true),[b,setB]=useToolValue<Grid>('matrix-b',initialB,true)
  const [op,setOp]=useToolValue<Op>('matrix-operation','ab'),[k,setK]=useToolValue('matrix-k','2',true)
  const [precision,setPrecision]=useToolValue<number|'full'>('matrix-digits',13)
  const [answer,setAnswer]=useToolValue<Answer|null>('matrix-result',null)
  const [undo,setUndo]=useToolValue<{slot:Slot;before:Grid}|null>('matrix-writeback-undo',null)
  const [error,setError]=useState(''),feedback=useToolFeedback()
  const set=(slot:Slot,g:Grid)=>(slot==='A'?setA:setB)(g)
  function invalidate(){setAnswer(null);setError('')}
  function change(slot:Slot,g:Grid){
    if(undo?.slot===slot)setUndo(null)
    set(slot,g);invalidate()
  }
  function calculate(){
    try {const result=compute(op,a,b,k);setAnswer(result);setError('')}
    catch(e){
      const msg=(e as Error).message;setAnswer(null);setError(msg)
      const cell=/^([AB]) 第 (\d+) 行第 (\d+) 列/.exec(msg)
      if(cell)document.getElementById(inputId(cell[1] as Slot,Number(cell[2])-1,Number(cell[3])-1))?.focus()
    }
  }
  function write(slot:Slot){
    if(!answer)return
    setUndo({slot,before:slot==='A'?a:b});set(slot,strings(answer.values));invalidate()
    feedback('完整精度结果已写回 '+slot+'；可撤销本次覆盖。')
  }
  const shown=answer?strings(answer.values,precision):[]
  return <div className="lab-fieldset lab-matrix"><JumpToResult targetId="lab-matrix-result"/>
    <p className="mat-intro">从示例 A 和单位阵 B 开始，也可在任一格粘贴表格数据。方向键移动，Tab 换格；每边最多 10 格。网格只保留在本次实验室会话。</p>
    <div className="mat-inputs"><GridEditor slot="A" grid={a} change={g=>change('A',g)} reject={setError}/><GridEditor slot="B" grid={b} change={g=>change('B',g)} reject={setError}/></div>
    <section className="lab-fields-panel mat-operations"><h3>选择运算</h3><div className="mat-action-row"><label>矩阵运算<select aria-label="矩阵运算" value={op} onChange={e=>{setOp(e.target.value as Op);invalidate()}}>{Object.entries(ops).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
    {op.startsWith('scale')&&<label>标量 k<input aria-label="标量 k" value={k} autoComplete="off" onChange={e=>{if(e.target.value.length>64){setError('标量 k 超过 64 个字符。');return}setK(e.target.value);invalidate()}}/></label>}
    <button type="button" className="lab-primary-action" onClick={calculate}>计算矩阵</button></div>
    <p className="lab-hint">{rule(op)}</p>
    {error&&<p role="alert" className="lab-inline-error">{error}</p>}
    {undo&&<button type="button" onClick={()=>{set(undo.slot,undo.before);setUndo(null);invalidate();feedback('已还原写回前的矩阵 '+undo.slot+'。')}}>撤销写回 {undo.slot}</button>}</section>
    <section className="lab-fields-panel mat-result" id="lab-matrix-result" aria-label="矩阵结果" tabIndex={-1}><header><h3>矩阵结果</h3>{answer&&<small>{answer.scalar?'标量 · ':''}{shown.length} × {shown[0].length}</small>}</header>
    {answer?<><p className="mat-formula">{answer.formula}</p>{answer.warning&&<p role="status" className="mat-warning">{answer.warning}</p>}
    <div className="mat-scroll"><table aria-label="矩阵计算结果"><tbody>{shown.map((row,i)=><tr key={i}>{row.map((x,j)=><td key={j}>{x}</td>)}</tr>)}</tbody></table></div>
    <label className="mat-round">显示精度<select aria-label="矩阵显示精度" value={precision} onChange={e=>setPrecision(e.target.value==='full'?'full':Number(e.target.value))}>
    {[3,5,8,13,16].map(n=><option key={n} value={n}>{n} 位有效数字</option>)}<option value="full">完整精度</option></select></label>
    <p className="lab-hint">舍入仅用于显示，复制和写回均使用完整计算精度。</p>
    <div className="lab-controls"><CopyText text={tsv(strings(answer.values))} label="复制 TSV"/>{(['A','B'] as const).map(s=><button key={s} onClick={()=>write(s)}>写回 {s}</button>)}</div>
    {answer.steps.length>0&&<details className="lab-fields-details"><summary>查看计算过程（完整精度）</summary><ol>{answer.steps.map((s,i)=><li key={i}>{s}</li>)}</ol></details>}</>:<p className="lab-hint">选好运算后点击「计算矩阵」。修改输入后需要重新计算。</p>}</section>
  </div>
}
