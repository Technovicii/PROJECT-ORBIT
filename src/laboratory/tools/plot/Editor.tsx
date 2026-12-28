import {useMemo} from 'react'
import type {AngleMode} from '../math/calculator'
import {useNotebook} from '../math/useNotebook'
import {MAX_CURVES,checkParam,curvePreview,parameterDefault,type Curve,type Param,type PlotResult} from './model'
import FormulaField,{FormulaPanelProvider} from './FormulaField'
import {curveLabels,planeExamples,polarExamples,type PlaneExample,type PlaneMode} from './planePresentation'

type Props={
  mode:PlaneMode;curves:Curve[];angle:AngleMode;setAngle:(m:AngleMode)=>void
  params:Record<string,Param>;setParam:(n:string,p:Param)=>void;names:string[][];result?:PlotResult
  edit:(id:string,p:Partial<Curve>)=>void;add:(example?:PlaneExample)=>void;copy:(c:Curve)=>void;remove:(id:string)=>void
}
export default function Editor({mode,curves,angle,setAngle,params,setParam,names,result,edit,add,copy,remove}:Props){
  const notebook=useNotebook(),full=curves.length>=MAX_CURVES
  const previews=useMemo(()=>curves.map(c=>{try{return curvePreview(c,angle)}catch{return null}}),[curves,angle])
  return <FormulaPanelProvider><section className="lp-editor" aria-label="曲线编辑器">
    <header><b>表达式列表</b><small>{curves.length} / {MAX_CURVES}</small></header>
    <label className="lp-angle">三角函数角度单位<select aria-label="绘图角度单位" value={angle} onChange={e=>setAngle(e.target.value as AngleMode)}><option value="DEG">DEG · 度</option><option value="RAD">RAD · 弧度</option></select></label>
    <details className="lp-examples"><summary>使用示例</summary>
      <small>{full?'已达曲线数上限，请先移除一条。':'点击后添加为新曲线，不覆盖当前输入。'}</small>
      <div className="lp-sample-buttons">{(mode==='polar'?polarExamples:planeExamples).map(ex=><button key={ex.name} type="button"
        title={ex.draft.expr+(ex.draft.exprY?'，'+ex.draft.exprY:'')} disabled={full} onClick={()=>add(ex)}>{ex.name}</button>)}</div>
    </details>
    {curves.map((row,i)=>{
      const index=i+1,id=row.id,info=curveLabels[row.kind],parameterized=row.kind==='polar'||row.kind==='parametric'
      const out=result?.rows.find(r=>r.id===id),rowAngle=row.angle??angle
      return <fieldset key={id} className="lp-row" style={{borderInlineStartColor:row.color}}>
        <legend>曲线 {index}</legend><div className="lp-pair">
        {mode==='plane'?<select aria-label={'坐标类型 '+index} value={row.kind}
          onChange={e=>edit(id,{kind:e.target.value as Curve['kind']})}>
          {(Object.keys(curveLabels) as Curve['kind'][]).map(k=><option value={k} key={k}>{curveLabels[k].type}</option>)}</select>:<b>极坐标 r=f(θ)</b>}
        <label><input type="checkbox" checked={row.visible} onChange={e=>edit(id,{visible:e.target.checked})}/>显示</label></div>
        <FormulaField label={'表达式 '+index} prefix={info.prefix} value={row.expr} onChange={expr=>edit(id,{expr})}/>
        {row.kind==='parametric'&&<FormulaField label={'参数 y 表达式 '+index} prefix="y(t) =" value={row.exprY??''} onChange={exprY=>edit(id,{exprY})}/>}
        <small className="lp-axis-label">{info.axis} · {rowAngle==='RAD'?'RAD 弧度':'DEG 度'}{row.kind==='implicit'?' · 当前有限视窗':''}</small>
        {previews[i]&&<small className="lp-parse">解析预览：<code>{previews[i]}</code></small>}
        {out?.note&&<small>{out.note}</small>}
        {out?.error&&<span role="alert">第 {index} 行：{out.error}</span>}
        <details><summary>区间与样式</summary>
          <div className="lp-pair">
            <label>{row.kind==='implicit'?'x 区间起点':'区间起点'}<input aria-label={'区间起点 '+index} value={row.min} maxLength={80} placeholder={parameterized?'0':'随视图'} onChange={e=>edit(id,{min:e.target.value})}/></label>
            <label>{row.kind==='implicit'?'x 区间终点':'区间终点'}<input aria-label={'区间终点 '+index} value={row.max} maxLength={80} placeholder={parameterized?(rowAngle==='DEG'?'360':'2π'):'随视图'} onChange={e=>edit(id,{max:e.target.value})}/></label></div>
          <label>本行角度单位<select aria-label={'本行角度单位 '+index} value={row.angle??''} onChange={e=>edit(id,{angle:(e.target.value||undefined) as Curve['angle']})}>
            <option value="">跟随绘图角度单位</option><option value="RAD">RAD · 弧度</option><option value="DEG">DEG · 度</option></select></label>
          <label>采样质量<select aria-label={'采样质量 '+index} value={row.quality??'standard'} onChange={e=>edit(id,{quality:e.target.value as Curve['quality']})}>
            <option value="low">快速</option><option value="standard">标准</option><option value="high">精细</option></select></label>
          <div className="lp-pair"><label>颜色<input type="color" aria-label={'曲线颜色 '+index} value={row.color} onChange={e=>edit(id,{color:e.target.value})}/></label>
          <label>线型<select value={row.dash?'dash':'solid'} onChange={e=>edit(id,{dash:e.target.value==='dash'})}><option value="solid">实线</option><option value="dash">虚线</option></select></label></div>
          {!!notebook.book.formulas.length&&<label>使用收藏公式<select aria-label={'收藏公式 '+index} value="" onChange={e=>{const f=notebook.book.formulas.find(f=>f.id===e.target.value);if(f){edit(id,{expr:f.expression,angle:f.angle})}}}><option value="">选择公式及其角度单位</option>{notebook.book.formulas.map(f=><option key={f.id} value={f.id}>{f.name} · {f.angle}</option>)}</select></label>}
          <div className="lp-actions"><button disabled={full} onClick={()=>copy(row)}>复制曲线 {index}</button><button onClick={()=>remove(id)}>移除曲线 {index}</button></div>
        </details>
        {names[i].map(n=>{if(names.slice(0,i).some(r=>r.includes(n)))return <small key={n}>参数 {n} 与上方曲线共享</small>
          const p=Object.hasOwn(params,n)?params[n]:parameterDefault
          let valid=true;try{checkParam(p)}catch{valid=false}
          return <div className="lp-parameter" key={n}><b>共享参数 {n}</b><label><input aria-label={'参数 '+n+' 滑杆'} type="range" min={p.min} max={p.max} step={p.step} value={p.value} disabled={!valid} onChange={e=>setParam(n,{...p,value:e.target.value})}/></label>
            <div className="lp-param-fields">{(['value','min','max','step'] as const).map((k,j)=><label key={k}>{['当前值','最小','最大','步长'][j]}<input aria-label={'参数 '+n+' '+['当前值','最小','最大','步长'][j]} value={p[k]} maxLength={30} onChange={e=>setParam(n,{...p,[k]:e.target.value})}/></label>)}</div>
          </div>
        })}
      </fieldset>
    })}
    <button onClick={()=>add()} disabled={full}>＋ 添加曲线</button>
    <small>等式或右侧表达式均可用于显函数和极坐标。变量相乘如 a×b 请明确写出；公式不会自动改写。</small>
  </section></FormulaPanelProvider>
}
