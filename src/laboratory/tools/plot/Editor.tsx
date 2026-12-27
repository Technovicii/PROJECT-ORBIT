import type {AngleMode} from '../math/calculator'
import {useNotebook} from '../math/useNotebook'
import {COLORS,MAX_CURVES,checkParam,normalize,parameterDefault,type Curve,type Param,type PlotResult} from './model'
type Props={curves:Curve[];angle:AngleMode;setAngle:(m:AngleMode)=>void;params:Record<string,Param>;setParam:(n:string,p:Param)=>void;names:string[][];result?:PlotResult;
  edit:(id:string,p:Partial<Curve>)=>void;add:()=>void;copy:(c:Curve)=>void;remove:(id:string)=>void}
export default function Editor({curves,angle,setAngle,params,setParam,names,result,edit,add,copy,remove}:Props){
  const notebook=useNotebook()
  return <section className="lp-editor" aria-label="曲线编辑器">
    <header><b>表达式列表</b><small>{curves.length} / {MAX_CURVES}</small></header>
    <label className="lp-angle">三角函数角度单位<select aria-label="绘图角度单位" value={angle} onChange={e=>setAngle(e.target.value as AngleMode)}><option value="DEG">DEG · 度</option><option value="RAD">RAD · 弧度</option></select></label>
    {curves.map((row,i)=>{const index=i+1,id=row.id,polar=row.kind==='polar',out=result?.rows.find(r=>r.id===id),err=out?.error
      return <fieldset key={id} className="lp-row" style={{borderInlineStartColor:row.color}}>
        <legend>曲线 {index}</legend><div className="lp-pair">
        <select aria-label={'坐标类型 '+index} value={row.kind} onChange={e=>{const kind=e.target.value as Curve['kind'];edit(id,{kind,expr:kind==='polar'?'1+cos(θ)':'x^2',min:'',max:''})}}><option value="explicit">显函数 y=f(x)</option><option value="polar">极坐标 r=f(θ)</option></select>
        <label><input type="checkbox" checked={row.visible} onChange={e=>edit(id,{visible:e.target.checked})}/>显示</label></div>
        <label className="lp-formula">{polar?'r =':'y ='} <input aria-label={'表达式 '+index} value={row.expr} maxLength={512} autoCapitalize="off" autoComplete="off" spellCheck={false} onChange={e=>edit(id,{expr:e.target.value})}/></label>
        <small>解析输入：{normalize(row.expr)||'（空）'} · {polar?'θ = theta，'+angle:'自变量 x'}</small>
        {out?.note&&<small>{out.note}</small>}
        {err&&<span role="alert">第 {index} 行：{err}</span>}
        <details><summary>区间与样式</summary>
          <div className="lp-pair"><label>区间起点<input aria-label={'区间起点 '+index} value={row.min} maxLength={80} placeholder={polar?'0':'随视图'} onChange={e=>edit(id,{min:e.target.value})}/></label>
          <label>区间终点<input aria-label={'区间终点 '+index} value={row.max} maxLength={80} placeholder={polar?(angle==='DEG'?'360':'2π'):'随视图'} onChange={e=>edit(id,{max:e.target.value})}/></label></div>
          <div className="lp-pair"><label>颜色<input type="color" aria-label={'曲线颜色 '+index} value={row.color} onChange={e=>edit(id,{color:e.target.value})}/></label>
          <label>线型<select value={row.dash?'dash':'solid'} onChange={e=>edit(id,{dash:e.target.value==='dash'})}><option value="solid">实线</option><option value="dash">虚线</option></select></label></div>
          {!!notebook.book.formulas.length&&<label>使用收藏公式<select aria-label={'收藏公式 '+index} value="" onChange={e=>{const f=notebook.book.formulas.find(f=>f.id===e.target.value);if(f){edit(id,{expr:f.expression});setAngle(f.angle)}}}><option value="">选择公式及其角度单位</option>{notebook.book.formulas.map(f=><option key={f.id} value={f.id}>{f.name} · {f.angle}</option>)}</select></label>}
          <div className="lp-actions"><button disabled={curves.length>=MAX_CURVES} onClick={()=>copy(row)}>复制曲线 {index}</button><button onClick={()=>remove(id)}>移除曲线 {index}</button></div>
        </details>
        {names[i].map(n=>{if(names.slice(0,i).some(row=>row.includes(n)))return <small key={n}>参数 {n} 与上方曲线共享</small>
          const p=Object.hasOwn(params,n)?params[n]:parameterDefault
          let valid=true;try{checkParam(p)}catch{valid=false}
          return <div className="lp-parameter" key={n}><b>共享参数 {n}</b><label><input aria-label={'参数 '+n+' 滑杆'} type="range" min={p.min} max={p.max} step={p.step} value={p.value} disabled={!valid} onChange={e=>setParam(n,{...p,value:e.target.value})}/></label>
            <div className="lp-param-fields">{(['value','min','max','step'] as const).map((key,j)=><label key={key}>{['当前值','最小','最大','步长'][j]}<input aria-label={'参数 '+n+' '+['当前值','最小','最大','步长'][j]} value={p[key]} maxLength={30} onChange={e=>setParam(n,{...p,[key]:e.target.value})}/></label>)}</div>
          </div>
        })}
      </fieldset>
    })}
    <button onClick={add} disabled={curves.length>=Math.min(MAX_CURVES,COLORS.length)}>＋ 添加曲线</button>
    <p>乘法请写 * 或 ×；支持 π、^、√、ln、log、sin、cos、tan。同名参数在本工作台所有曲线中共享。</p>
  </section>
}
