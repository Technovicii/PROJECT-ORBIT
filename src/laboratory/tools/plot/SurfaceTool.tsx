import {useMemo,useState} from 'react'
import {useAngleMode,useToolValue} from '../../runtime'
import FormulaField,{FormulaPanelProvider} from './FormulaField'
import SurfaceView from './SurfaceView'
import {useSurfaceSampling} from './useSurfaceSampling'
import {checkBox,DEFAULT_BOX,MAX_SURFACES,type Box,type SurfaceSpec,type SurfaceQuality} from './surfaceMesh'
import './surface.css'

type Row=SurfaceSpec&{id:string;color:string;opacity:number;visible:boolean}
const paints=['#337fbc','#d9783e','#875bb4']
const samples:({name:string}&SurfaceSpec)[]=[
  {name:'抛物面',kind:'explicit',expr:'z=x^2+y^2'},
  {name:'球面',kind:'implicit',expr:'x^2+y^2+z^2=9'},
  {name:'圆柱面',kind:'implicit',expr:'x^2+y^2=4'},
  {name:'双曲柱面',kind:'implicit',expr:'x^2-2y^2=1'},
  {name:'双叶双曲面',kind:'implicit',expr:'x^2+3y^2-2z^2=-1'}
]
const defaultRows:Row[]=[{id:'sphere',kind:'implicit',expr:samples[1].expr,color:paints[0],opacity:.78,visible:true}]
const strBox=DEFAULT_BOX.map(String)
const rangeLabels=['x 起点','x 终点','y 起点','y 终点','z 起点','z 终点']

export default function SurfaceTool() {
  const [rows,setRows]=useToolValue<Row[]>('plot-surfaces',defaultRows,true),[angle,setAngle]=useAngleMode()
  const [range,setRange]=useToolValue('plot-volume',strBox)
  const [quality,setQuality]=useToolValue<SurfaceQuality>('plot-volume-quality','normal')
  const [drawer,setDrawer]=useState(false)
  const volume=useMemo(()=>{
    const box=range.map(s=>s.trim()?Number(s):NaN) as Box
    try{checkBox(box);return {box,error:''}}catch(e){return {box:DEFAULT_BOX,error:e instanceof Error?e.message:'空间范围无效。'}}
  },[range])
  const jobs=volume.error?[]:rows.filter(row=>row.visible).map(r=>({id:r.id,args:{kind:r.kind,expr:r.expr,box:volume.box,angle,quality}}))
  const plot=useSurfaceSampling(jobs)
  const layers=rows.flatMap(row=>{const m=plot.items.get(row.id)?.mesh;return row.visible&&m?[{color:row.color,opacity:row.opacity,mesh:m}]:[]})
  const anyError=rows.some(row=>!!plot.items.get(row.id)?.error)
  function add(spec:SurfaceSpec,opacity=.72){
    setRows(current=>current.length>=MAX_SURFACES?current:[...current,{...spec,id:crypto.randomUUID(),visible:true,opacity,
      color:paints.find(p=>!current.some(c=>c.color===p))??paints[current.length%paints.length]}])
  }
  function edit(id:string,patch:Partial<Row>){setRows(current=>current.map(r=>r.id===id?{...r,...patch}:r))}
  const full=rows.length>=MAX_SURFACES
  return <div className="lp-work s3-work" data-expanded={drawer}>
    <div className="s3-layout">
      <aside className="s3-side">
        <button className="s3-toggle" aria-expanded={drawer} onClick={()=>setDrawer(v=>!v)}>曲面与范围</button>
        <section className="s3-list" aria-label="曲面编辑器">
          <div className="s3-head"><b>曲面列表</b><small>{rows.length} / {MAX_SURFACES}</small></div>
          <label className="lp-angle">三角函数角度单位<select aria-label="曲面角度单位" value={angle} onChange={e=>setAngle(e.target.value as typeof angle)}><option value="RAD">RAD · 弧度</option><option value="DEG">DEG · 度</option></select></label>
          <FormulaPanelProvider>{rows.map((row,i)=>{
            const no=i+1,item=plot.items.get(row.id),note=item?.mesh?.fine.note
            return <fieldset key={row.id} className="lp-row" style={{borderInlineStartColor:row.color}}>
              <legend>曲面 {no}</legend>
              <div className="lp-pair"><select aria-label={'曲面类型 '+no} value={row.kind} onChange={e=>edit(row.id,{kind:e.target.value as Row['kind']})}>
                <option value="explicit">显式 z=f(x,y)</option><option value="implicit">隐式 F(x,y,z)=0</option></select>
                <label><input type="checkbox" aria-label={'显示曲面 '+no} checked={row.visible} onChange={e=>edit(row.id,{visible:e.target.checked})}/>显示</label></div>
              <FormulaField label={'曲面表达式 '+no} prefix={row.kind==='explicit'?'z':'F'} value={row.expr} onChange={expr=>edit(row.id,{expr})}/>
              <small>{row.kind==='implicit'?'自变量 x、y、z':'自变量 x、y'} · {angle} · 共用下方三轴范围</small>
              {item?.mesh&&<small className="s3-preview">解析输入：{item.mesh.normalized}</small>}
              {item?.error&&<span role="alert">曲面 {no}：{item.error}</span>}{note&&<small>{note}</small>}
              <label className="s3-opacity">透明度 <output>{Math.round((1-row.opacity)*100)}%</output><input aria-label={'曲面透明度 '+no} type="range" min="0" max="100" step="1" value={Math.round((1-row.opacity)*100)} onChange={e=>edit(row.id,{opacity:1-Number(e.target.value)/100})}/></label>
              <div className="s3-row-tools"><label>颜色 <input aria-label={'曲面颜色 '+no} type="color" value={row.color} onChange={e=>edit(row.id,{color:e.target.value})}/></label>
                <button aria-label={'复制曲面 '+no} disabled={full} onClick={()=>add({kind:row.kind,expr:row.expr},row.opacity)}>复制</button>
                <button aria-label={'移除曲面 '+no} onClick={()=>setRows(old=>old.filter(x=>x.id!==row.id))}>移除</button></div>
            </fieldset>
          })}</FormulaPanelProvider>
          <button disabled={full} onClick={()=>add({kind:'explicit',expr:''})}>添加曲面</button>
          {full&&<small>最多同时管理 3 张曲面；移除一张后可继续添加。</small>}
          <details className="s3-panel"><summary>三维使用示例</summary><small>选择后新增曲面，已有表达式不变。</small>
            <div className="lp-actions">{samples.map(s=><button key={s.name} disabled={full} onClick={()=>add({kind:s.kind,expr:s.expr})}>{s.name}</button>)}</div></details>
          <details className="s3-panel"><summary>坐标范围与网格质量</summary>
            <div className="s3-ranges">{rangeLabels.map((key,j)=><label key={key}>{key}<input aria-label={'三维范围 '+key} value={range[j]} maxLength={22} onChange={e=>setRange(v=>v.map((s,k)=>k===j?e.target.value:s))}/></label>)}</div>
            <label>采样质量 <select aria-label="曲面采样质量" value={quality} onChange={e=>setQuality(e.target.value as SurfaceQuality)}><option value="low">快速</option><option value="normal">均衡</option><option value="high">精细</option></select></label>
          </details>
          {volume.error&&<span role="alert">{volume.error}</span>}
        </section>
      </aside>
      <div className="s3-main"><SurfaceView box={volume.box} layers={layers} ready={!volume.error&&plot.ready} stopped={plot.stopped} error={anyError} invalidRange={!!volume.error}
        stop={plot.stop} resume={plot.resume}/>
        <div className="s3-legend" aria-label="曲面图例">{rows.map((r,i)=><span key={r.id} data-visible={r.visible}><i style={{background:r.color}}/>曲面 {i+1} · {r.visible?'可见':'隐藏'}</span>)}
          {!rows.length&&<span>暂无曲面。请添加表达式或载入示例。</span>}</div>
      </div>
    </div>
  </div>
}
