import {useCallback,useEffect,useMemo,useRef,useState} from 'react'
import {CopyText,useAngleMode,useToolFeedback,useToolValue} from '../../runtime'
import Chart,{type Palette} from './Chart'
import Editor from './Editor'
import SurfaceTool from './SurfaceTool'
import {prepareSurfaceOffline} from './useSurfaceSampling'
import DraftControls from './DraftControls'
import {curveLegend,type PlaneMode,type StudioMode} from './planePresentation'
import {prepareOffline as preparePlaneOffline} from './usePlot'
import {COLORS,compileCurve,defaults,MAX_CURVES,newCurve,numberText,variableNames,type Curve,type Param,type Point,type PlotRequest} from './model'
import {cameraView,home,transform} from './view'
import {usePlot} from './usePlot'
import {renderFile,viewSvg,type Options} from './export'
import './plot.css'
export async function prepareOffline(){await Promise.all([preparePlaneOffline(),prepareSurfaceOffline()])}
const polarDefaults:Curve[]=[{...defaults[0],id:'polar-first',kind:'polar',expr:''}]
const colors=(dark:boolean):Palette=>dark?{bg:'#162234',grid:'#2b3b4c',axis:'#a0b1c6',ink:'#f0f6ff'}:{bg:'#fbfdff',grid:'#e0e8ed',axis:'#627489',ink:'#16304b'}
const allOpts:Options={grid:true,axes:true,legend:true,margin:true},emptyParams:Record<string,Param>={}
export default function PlotTool(){
  const [mode,setMode]=useToolValue<StudioMode>('plot-studio-mode','plane')
  return <div className="lp-work">
    <div className="lp-heading"><div><small>FUNCTION STUDIO</small><h3>函数绘图工作台</h3></div>
      <nav className="lp-mode-switch" aria-label="绘图模式">{([['plane','二维曲线'],['polar','极坐标'],['surface','三维曲面']] as const).map(([key,label])=>
        <button key={key} type="button" aria-pressed={mode===key} onClick={()=>setMode(key)}>{label}</button>)}</nav>
    </div>
    {mode==='surface'?<SurfaceTool/>:<PlaneTool key={mode} mode={mode}/>}
  </div>
}
function PlaneTool({mode}:{mode:PlaneMode}){
  const initial=mode==='plane'?defaults:polarDefaults
  const [curves,setCurves]=useToolValue<Curve[]>(mode==='plane'?'plot-curves':'polar-curves',initial,true)
  const [params,setParams]=useToolValue(mode==='plane'?'plot-params':'polar-params',emptyParams,true),[angle,setAngle]=useAngleMode()
  const [cam,setCam]=useToolValue(mode+'-plot-camera',home),[equal,setEqual]=useToolValue(mode+'-plot-equal',true)
  const [width,setWidth]=useState(600),[quick,setQuick]=useState(false),[desktopOpen,setDesktopOpen]=useState(true),[drawer,setDrawer]=useState(false)
  const [pairA,setA]=useState('first'),[pairB,setB]=useState('second'),[search,setSearch]=useState(false)
  const [cursor,setCursor]=useState<Point|null>(null),[theta,setTheta]=useState('0'),[polarChoice,setPolarChoice]=useState('')
  const [opts,setOpts]=useState(allOpts),[dark,setDark]=useState(()=>document.documentElement.dataset.theme==='dark')
  const [saving,setSaving]=useState(false),[notice,setNotice]=useState('')
  const frame=useRef<HTMLDivElement>(null),svg=useRef<SVGSVGElement>(null),delay=useRef<ReturnType<typeof setTimeout>|undefined>(undefined),exportJob=useRef<AbortController|null>(null)
  const downloads=useRef(new Map<string,ReturnType<typeof setTimeout>>()),feedback=useToolFeedback()
  useEffect(()=>{const observer=new ResizeObserver(([entry])=>{const n=Math.floor(entry.contentRect.width);if(n>0)setWidth(Math.max(160,Math.min(2200,n)))});if(frame.current)observer.observe(frame.current);return()=>observer.disconnect()},[])
  useEffect(()=>{const o=new MutationObserver(()=>setDark(document.documentElement.dataset.theme==='dark'));o.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});return()=>o.disconnect()},[])
  useEffect(()=>{const urls=downloads.current;return()=>{clearTimeout(delay.current);exportJob.current?.abort();for(const [url,timer] of urls){URL.revokeObjectURL(url);clearTimeout(timer)}urls.clear()}},[])
  const finish=useCallback(()=>{clearTimeout(delay.current);delay.current=setTimeout(()=>setQuick(false),100)},[])
  function preview(){setQuick(true);finish()}
  const h=Math.max(260,Math.min(480,Math.round(width*.72))),view=useMemo(()=>cameraView(cam,width,h,equal),[cam,width,h,equal])
  const move=(a:Point,b:Point,f:number)=>{preview();setCam(current=>transform(current,cameraView(current,width,h,equal),a,b,f))}
  const explicit=curves.filter(c=>c.visible&&c.kind==='explicit'),polars=curves.filter(c=>c.visible&&c.kind==='polar')
  const a=explicit.some(c=>c.id===pairA)?pairA:explicit[0]?.id??'',b=explicit.some(c=>c.id===pairB&&c.id!==a)?pairB:explicit.find(c=>c.id!==a)?.id??''
  const q=useMemo<PlotRequest>(()=>({curves,params,angle,view,quick,pair:search&&a&&b?[a,b]:null}),[curves,params,angle,view,quick,search,a,b])
  const {out,stop,stopped,resume}=usePlot(q),current=out?.request===q&&!stopped,ready=!!(current&&out?.result&&!quick)
  const display=!stopped&&out?.request.curves===curves&&out?.request.params===params&&out?.request.angle===angle?out.result:undefined
  const validResult=current?out?.result:undefined,names=useMemo(()=>curves.map(c=>{try{return variableNames(c,angle)}catch{return []}}),[curves,angle])
  const palette=colors(dark),polar=polars.find(c=>c.id===polarChoice)??polars[0]
  const read=useMemo(()=>{
    if(!polar||theta.trim()==='')return null
    const t=Number(theta);if(!Number.isFinite(t))return null
    try{const f=compileCurve(polar,angle,params,view);if(t<f.min||t>f.max)return null;const xy=f.at(t),r=f.val(t);return xy&&Number.isFinite(r)?{r,xy}:null}catch{return null}
  },[polar,theta,angle,params,view])
  const middle:Point=[view.width/2,view.height/2]
  const validRows=curves.filter(c=>c.visible&&validResult?.rows.some(r=>r.id===c.id&&!r.error))
  async function save(format:'png'|'svg'){
    if(!ready||!svg.current||!validRows.length||exportJob.current)return
    if(downloads.current.size>=4){setNotice('浏览器正在接收先前的下载，请稍后再试。');return}
    const controller=new AbortController();exportJob.current=controller;setSaving(true);setNotice('')
    try{
      const src=viewSvg(svg.current,opts,validRows.map(c=>({text:curveLegend(c)+' · '+(c.angle??angle)+names[curves.indexOf(c)].map(n=>' · '+n+'='+((Object.hasOwn(params,n)&&params[n]?.value)||'1')).join(''),color:c.color,dash:c.dash})),palette.bg,palette.ink)
      const blob=await renderFile(src,format,controller.signal);controller.signal.throwIfAborted()
      const url=URL.createObjectURL(blob),el=document.createElement('a');el.href=url;el.download='ORBIT-函数绘图.'+format
      const timer=setTimeout(()=>{URL.revokeObjectURL(url);downloads.current.delete(url)},30000);downloads.current.set(url,timer)
      document.body.append(el);try{el.click()}finally{el.remove()}
      feedback('已交给浏览器下载，请检查下载列表。')
    }catch(e){if(!controller.signal.aborted)setNotice(e instanceof Error?e.message:'图像导出失败。')}
    finally{if(!controller.signal.aborted)setSaving(false);exportJob.current=null}
  }
  const edit=(id:string,p:Partial<Curve>)=>setCurves(old=>old.map(c=>c.id===id?{...c,...p}:c))
  const setParam=(name:string,p:Param)=>{preview();setParams(old=>({...old,[name]:p}))}
  const state=stopped?'已取消计算。':current&&out?.error?out.error:ready?(validResult?.rows.some(r=>r.limited)?'已达到采样预算，部分曲线未绘完。':'视图已更新。'):quick?'交互预览，停止后细化。':'计算中…'
  const rootRows=validResult?.roots??[]
  return <div className="lp-work" data-sidebar={desktopOpen} data-drawer={drawer}>
    <div className="lp-subhead"><p>{mode==='plane'?'在同一坐标系叠加曲线，探索参数与交点。':'按当前角度单位计算 r=f(θ)，可直接输入右侧表达式。'}</p><button className="lp-wide-toggle" aria-expanded={desktopOpen} onClick={()=>setDesktopOpen(!desktopOpen)}>{desktopOpen?'收起表达式':'展开表达式'}</button></div>
    <div className="lp-layout">
      <div className="lp-sheet"><button className="lp-narrow-toggle" aria-expanded={drawer} onClick={()=>setDrawer(s=>!s)}>表达式与参数</button>
        <Editor mode={mode} curves={curves} angle={angle} setAngle={setAngle} params={params} names={names} result={validResult} edit={edit} setParam={setParam}
          add={example=>setCurves(old=>old.length<MAX_CURVES?[...old,{...newCurve(old.length),kind:mode==='polar'?'polar':'explicit',expr:'',...example?.draft}]:old)}
          copy={c=>setCurves(old=>old.length<MAX_CURVES?[...old,{...c,id:crypto.randomUUID(),color:COLORS[old.length],dash:!c.dash}]:old)}
          remove={id=>setCurves(old=>old.filter(c=>c.id!==id))}/>
      </div>
      <div className="lp-stage"><div className="lp-actions lp-nav"><b>绘图区</b><button aria-label="放大视图" onClick={()=>move(middle,middle,.8)}>＋</button><button aria-label="缩小视图" onClick={()=>move(middle,middle,1.25)}>−</button><button onClick={()=>{setCam(home);setCursor(null);setQuick(false)}}>复位视图</button>
        <label><input type="checkbox" checked={equal} onChange={e=>{setEqual(e.target.checked);setCam({...cam,sy:view.top-view.bottom})}}/>等比例</label></div>
        <div ref={frame} className="lp-frame"><Chart svgRef={svg} view={view} curves={curves} result={display} cursor={cursor} onCursor={setCursor} move={move} release={finish} ready={ready} palette={palette} polarPoint={read?.xy??null}/></div>
        <div className="lp-read"><span>{cursor?'十字读数　x = '+numberText(cursor[0])+'　y = '+numberText(cursor[1]):'x ∈ ['+numberText(view.left)+', '+numberText(view.right)+']　y ∈ ['+numberText(view.bottom)+', '+numberText(view.top)+']'}</span>
          <div className="lp-actions"><small role="status">{state}</small>{stopped||out?.error?<button onClick={resume}>重新计算</button>:<button onClick={stop}>取消计算</button>}</div></div>
        <small>拖动平移 · 滚轮或双指缩放 · 画布聚焦后可用方向键及 + / −</small>
        {polars.length>0&&<div className="lp-panel"><h4>极坐标读数</h4><div className="lp-actions"><select aria-label="极坐标读数曲线" value={polar.id} onChange={e=>setPolarChoice(e.target.value)}>{polars.map(c=><option key={c.id} value={c.id}>曲线 {curves.indexOf(c)+1}</option>)}</select><label>θ ({polar.angle??angle}) <input aria-label="极角 θ" value={theta} maxLength={36} onChange={e=>setTheta(e.target.value)}/></label></div>
          <output aria-label="极坐标读数">{read?'θ = '+numberText(Number(theta))+'　r = '+numberText(read.r)+'　x = '+numberText(read.xy[0])+'　y = '+numberText(read.xy[1]):'该角度不在定义区间或无有限读数。'}</output></div>}
        {mode==='plane'&&<section className="lp-panel"><h4>数值交点</h4><div className="lp-actions">
          <select aria-label="交点曲线 A" value={a} onChange={e=>{setA(e.target.value);setSearch(false)}}>{explicit.map(c=><option key={c.id} value={c.id}>曲线 {curves.indexOf(c)+1}</option>)}</select>
          <span>与</span><select aria-label="交点曲线 B" value={b} onChange={e=>{setB(e.target.value);setSearch(false)}}>{explicit.filter(c=>c.id!==a).map(c=><option key={c.id} value={c.id}>曲线 {curves.indexOf(c)+1}</option>)}</select>
          <button disabled={explicit.length<2||stopped} onClick={()=>setSearch(true)}>计算交点</button></div>
          {search&&<><p role="status">{validResult?.message||(!a||!b?'需要两条可见显函数。':'等待当前视图计算。')}</p>
            <ul aria-label="近似交点">{rootRows.map(([x,y])=><li key={x}>({numberText(x)}, {numberText(y)})</li>)}</ul>
            {!!rootRows.length&&<CopyText label="复制近似交点" text={rootRows.map(([x,y])=>'('+numberText(x)+', '+numberText(y)+')').join('\n')}/>}</>}
          <small>仅在当前可见范围内数值估算。断点不算交点；相切、重合、过密震荡或邻近根可能无法区分，不保证穷尽所有解。</small>
        </section>}
        <details className="lp-panel"><summary>导出图像</summary><p>仅输出当前有效曲线与绘图区，不包含输入框或十字浮层。</p>
          <div className="lp-actions">{(['grid','axes','legend','margin'] as const).map((k,i)=><label key={k}><input type="checkbox" checked={opts[k]} onChange={e=>setOpts({...opts,[k]:e.target.checked})}/>{['网格','坐标轴','图例','留白'][i]}</label>)}</div>
          <div className="lp-actions">{(['png','svg'] as const).map(fmt=><button key={fmt} disabled={!ready||!validRows.length||saving} onClick={()=>void save(fmt)}>导出 {fmt.toUpperCase()}</button>)}</div>
          {notice&&<p role="alert">{notice}</p>}</details>
      </div>
    </div>
    <DraftControls draft={{version:1,mode,curves,params,angle}} changed={curves!==initial||params!==emptyParams}
      restore={d=>{setCurves(d.curves);setParams(d.params);setAngle(d.angle)}}/>
    <p className="lp-note">每个模式最多 6 条曲线。有限采样不能替代符号推导；草稿默认仅在本次实验室会话中保留。</p>
  </div>
}
