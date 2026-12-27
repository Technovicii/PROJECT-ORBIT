import { useId } from 'react'
import { CopyText, useToolValue } from '../../runtime'
import { displayNumber } from '../math/calculator'
import { numericInput } from '../math/units'
import Diagram, { type Kind } from './Diagram'
import { convertLengthPower, lengthUnits, MAX_STAGES, powerLabel, shaft, spurGear, train, type LengthUnit, type Power } from './mechanics'
import './engineering.css'

const modes = {gear:'标准直齿圆柱齿轮', train:'多级传动比', shaft:'圆轴截面'} as const
const assumptions = {
  gear:'外齿、无变位、标准全齿高渐开线直齿圆柱齿轮。齿顶高系数 1，顶隙系数 0.25。α 为分度圆压力角。',
  train:'仅计算定轴串联外啮合齿轮副；中间同轴齿轮刚性相连。不含内啮合、行星机构或滑动。传动比取大小 i = |n入/n出|，转向另列。',
  shaft:'同心圆截面；实心取 d = 0。I 绕形心直径轴 x 或 y，J 绕过形心且垂直截面的 z 轴。W 为弹性抗弯截面系数，只取决于几何。',
} as const
const disclaimer='仅供课程学习与方案估算，不判断承载能力、强度安全或可制造性。'
const example = {gear:{module:'2', teeth:'20', pressure:'20'}, shaft:{outer:'20',inner:'0'},
  train:{rpm:'1200', pairs:[{id:1,driver:'20',driven:'40'},{id:2,driver:'15',driven:'45'}], nextId:3}}
type Row = {label:string; value:string; formula:string; worked:string}
type Details = {rows:Row[]; diameters?: ReturnType<typeof spurGear>; hollow?:number}

function Field({name,unit,value,change,integer=false}: {name:string;unit?:string;value:string;change:(s:string)=>void;integer?:boolean}) {
  return <label>{name}{unit?'（'+unit+'）':''}<input aria-label={name} value={value} inputMode={integer?'numeric':'decimal'} autoComplete="off" maxLength={64} onChange={e=>change(e.target.value)}/></label>
}
function Units({name,value,change}: {name:string;value:LengthUnit;change:(u:LengthUnit)=>void}) {
  return <label>{name}<select aria-label={name} value={value} onChange={e=>change(e.target.value as LengthUnit)}>{lengthUnits.map(u=><option key={u}>{u}</option>)}</select></label>
}
function read(s:string, name:string) {
  try { return numericInput(s) } catch { throw new Error(name+'：请输入有限的十进制数。') }
}
const fmt = displayNumber
function lengthRows(from:LengthUnit, to:LengthUnit) {
  return (label:string,formula:string,substitution:string,raw:number,pow:Power=1):Row=>{
    const src=from+powerLabel[pow], dest=to+powerLabel[pow], value=fmt(convertLengthPower(raw,from,to,pow))+' '+dest
    const factor=convertLengthPower(1,from,to,1)
    return {label,value,formula,worked:substitution+' ≈ '+fmt(raw)+' '+src+(from!==to?'；换算 × ('+fmt(factor)+')'+(pow===1?'':powerLabel[pow])+' ≈ '+value:'')}
  }
}
function calculate(kind:Kind, gear:typeof example.gear, transmission:typeof example.train, section:typeof example.shaft, from:LengthUnit,to:LengthUnit):Details {
  const row=lengthRows(from,to)
  if(kind==='gear'){
    const m=read(gear.module,'模数'),z=read(gear.teeth,'齿数'),a=read(gear.pressure,'压力角')
    const g=spurGear(m,z,a)
    return {diameters:g, rows:[
      row('分度圆直径 d','d = mz',m+' × '+z,g.d),row('齿顶圆直径 da','da = m(z + 2)',m+' × ('+z+' + 2)',g.da),
      row('齿根圆直径 df','df = m(z − 2.5)',m+' × ('+z+' − 2.5)',g.df),
      row('基圆直径 db','db = mz cos α',m+' × '+z+' × cos('+a+'°)',g.db),row('齿距 p','p = πm','π × '+m,g.p)]}
  }
  if(kind==='shaft'){
    const D=read(section.outer,'外径'),d=read(section.inner,'内径'),s=shaft(D,d)
    return {hollow:d/D,rows:[
      row('截面积 A','A = π(D² − d²)/4','π('+D+'² − '+d+'²) / 4',s.area,2),
      row('截面惯性矩 Ix = Iy','Ix = Iy = π(D⁴ − d⁴)/64','π('+D+'⁴ − '+d+'⁴) / 64',s.I,4),
      row('极惯性矩 J','J = Ix + Iy = π(D⁴ − d⁴)/32','π('+D+'⁴ − '+d+'⁴) / 32',s.J,4),
      row('抗弯截面系数 W','W = I/(D/2)',fmt(s.I)+' / ('+D+' / 2)',s.W,3)]}
  }
  const rpm=read(transmission.rpm,'输入转速')
  const pairs=transmission.pairs.map((p,i)=>({driver:read(p.driver,'第 '+(i+1)+' 级主动齿数'),driven:read(p.driven,'第 '+(i+1)+' 级从动齿数')}))
  const r=train(pairs,rpm),direction=r.same?'同向':'反向'
  return {rows:[
    ...pairs.map((p,i)=>({label:'第 '+(i+1)+' 级传动比',formula:'i'+(i+1)+' = z从 / z主',worked:p.driven+' / '+p.driver+' ≈ '+fmt(r.ratios[i]),value:fmt(r.ratios[i])})),
    {label:'总传动比 i',formula:'i = ∏ i级',worked:r.ratios.map(fmt).join(' × ')+' ≈ '+fmt(r.ratio),value:fmt(r.ratio)},
    {label:'输出转速',formula:'|n出| = n入 / i',worked:rpm+' / '+fmt(r.ratio)+' ≈ '+fmt(r.output)+' rpm',value:fmt(r.output)+' rpm'},
    {label:'相对输入方向',formula:'方向符号 = (−1)ᵏ，k 为啮合级数',worked:'(−1)^'+pairs.length+' = '+(r.same?'+1':'−1')+'（'+direction+'）',value:direction}]}
}
export default function Engineering(){
  const [kind,setKind]=useToolValue<Kind>('eng.kind','gear')
  const [gear,setGear]=useToolValue('eng.gear',example.gear,true)
  const [transmission,setTrain]=useToolValue('eng.train',example.train,true)
  const [section,setShaft]=useToolValue('eng.shaft',example.shaft,true)
  const [from,setFrom]=useToolValue<LengthUnit>('eng.'+kind+'.from','mm',true)
  const [to,setTo]=useToolValue<LengthUnit>('eng.'+kind+'.to','mm',true)
  const heading=useId()
  let result:Details|undefined, error=''
  try { result=calculate(kind,gear,transmission,section,from,to) }
  catch (e) { error=e instanceof Error?e.message:'输入无效。' }
  const setPair=(id:number,key:'driver'|'driven',value:string)=>setTrain(t=>({...t,pairs:t.pairs.map(p=>p.id===id?{...p,[key]:value}:p)}))
  const copy=result?[modes[kind],assumptions[kind],...(kind==='train'?[]:['输入长度单位：'+from+'；结果长度单位：'+to]),...result.rows.map(r=>r.label+'：'+r.value+'；'+r.formula+'；代入：'+r.worked),disclaimer].join('\n'):''
  return <section className="lab-engineering" aria-label="工程估算工作台">
    <div className="eng-switch" role="group" aria-label="选择工程计算">
      {(Object.entries(modes) as [Kind,string][]).map(([k,title])=><button key={k} type="button" className="lab-button" aria-pressed={kind===k} onClick={()=>setKind(k)}>{title}</button>)}
    </div>
    <div className="eng-layout">
      <section className="eng-pane" aria-labelledby={heading}><h3 id={heading}>{modes[kind]} · 输入</h3>
        {kind!=='train'&&<div className="eng-grid"><Units name="输入长度单位" value={from} change={setFrom}/><Units name="结果长度单位" value={to} change={setTo}/></div>}
        {kind==='gear'?<><div className="eng-grid"><Field name="模数 m" unit={from} value={gear.module} change={v=>setGear(g=>({...g,module:v}))}/>
          <Field name="齿数 z" unit="齿" value={gear.teeth} integer change={v=>setGear(g=>({...g,teeth:v}))}/>
          <Field name="压力角 α" unit="°" value={gear.pressure} change={v=>setGear(g=>({...g,pressure:v}))}/></div>
          <p className="eng-note">m 为正且不超过 10⁸（输入长度单位）；z 为 3–1000000 的整数；0° &lt; α &lt; 90°。</p></>:
        kind==='shaft'?<><div className="eng-grid"><Field name="外径 D" unit={from} value={section.outer} change={v=>setShaft(s=>({...s,outer:v}))}/>
          <Field name="内径 d" unit={from} value={section.inner} change={v=>setShaft(s=>({...s,inner:v}))}/></div>
          <p className="eng-note">0 &lt; D ≤ 10⁸（输入长度单位）；0 ≤ d &lt; D。</p></>:
        <><div className="eng-grid"><Field name="输入转速" unit="rpm" value={transmission.rpm} change={v=>setTrain(t=>({...t,rpm:v}))}/></div>
          <p className="eng-note">主动端输入 0 &lt; n ≤ 10⁹ rpm；每轮 1–1000000 齿，最多 {MAX_STAGES} 级。</p>
          {transmission.pairs.map((p,i)=><fieldset key={p.id} className="eng-stage"><legend>第 {i+1} 级外啮合</legend><div className="eng-grid">
            <Field name={'第 '+(i+1)+' 级主动齿数'} integer value={p.driver} change={v=>setPair(p.id,'driver',v)}/>
            <Field name={'第 '+(i+1)+' 级从动齿数'} integer value={p.driven} change={v=>setPair(p.id,'driven',v)}/></div>
            <button type="button" className="lab-button" disabled={transmission.pairs.length===1} onClick={()=>setTrain(t=>({...t,pairs:t.pairs.filter(x=>x.id!==p.id)}))}>移除第 {i+1} 级</button></fieldset>)}
          <button type="button" className="lab-button" disabled={transmission.pairs.length>=MAX_STAGES} onClick={()=>setTrain(t=>({...t,pairs:[...t.pairs,{id:t.nextId,driver:'',driven:''}],nextId:t.nextId+1}))}>添加一级</button></>}
      </section>
      <section className="eng-pane" aria-label="尺寸示意与条件"><h3>尺寸示意与条件</h3>
        <Diagram kind={kind} diameters={result?.diameters} hollow={result?.hollow}/><p className="eng-note">{assumptions[kind]}</p></section>
    </div>
    <section className="eng-results" aria-label="工程计算结果"><h3>计算结果</h3>
      {result?<><dl>{result.rows.map(r=><div key={r.label}><dt>{r.label}</dt><dd>{r.value}</dd></div>)}</dl>
        <details className="eng-details"><summary>查看公式与代入过程</summary>
          {kind!=='train'&&<small>代入长度单位：{from}。仅对显示值舍入，单位换算保留内部精度。</small>}
          <ol>{result.rows.map(r=><li key={r.label}><strong>{r.formula}</strong><br/>{r.worked}</li>)}</ol></details></>:
        <p role="alert">{error} 修正后将重新计算。</p>}
      <CopyText text={copy}/><p className="eng-note">{disclaimer}</p>
    </section>
  </section>
}
