import { useMemo } from 'react'
import type { WorldBounds } from './nodeGeometry'
import { planPdf, type PdfOptions, type PdfPage, type PdfPlan } from './exportPdfPlan'
import './canvasPdfPreview.css'

type Props={bounds:WorldBounds;previewUrl?:string|null;options:PdfOptions;onChange:(next:PdfOptions)=>void;disabled?:boolean;mode?:'settings'|'pages'|'both'}
function PageCard({p,plan,bounds,url}:{p:PdfPage;plan:PdfPlan;bounds:WorldBounds;url?:string|null}){
  const W=plan.paperWidthPt,H=plan.paperHeightPt,w=bounds.right-bounds.left,h=bounds.bottom-bounds.top
  const pw=p.bounds.right-p.bounds.left,ph=p.bounds.bottom-p.bounds.top
  const box={left:p.xPt/W*100+'%',top:(H-p.yPt-p.heightPt)/H*100+'%',width:p.widthPt/W*100+'%',height:p.heightPt/H*100+'%'}
  const img={width:w/pw*100+'%',height:h/ph*100+'%',left:(bounds.left-p.bounds.left)/pw*100+'%',top:(bounds.top-p.bounds.top)/ph*100+'%'}
  return <figure className="canvas-pdf-page-card" data-pdf-page={p.number} aria-label={`第 ${p.number} 页，第 ${p.row} 行第 ${p.column} 列`}>
    <div className="canvas-pdf-paper" style={{aspectRatio:`${W} / ${H}`}}>
      <div className="canvas-pdf-print" style={box}>{url?<img alt="" src={url} style={img} draggable={false}/>:<span>预览</span>}</div>
    </div>
    <figcaption>第 {p.number} 页 · {p.row}/{p.column}</figcaption>
  </figure>
}
export function CanvasPdfPreview({bounds,previewUrl,options,onChange,disabled,mode='both'}:Props){
  const result=useMemo(()=>{try{return {plan:planPdf(bounds,options),error:''}}catch(e){return {plan:null,error:e instanceof Error?e.message:'PDF 分页计划失败。'}}},[bounds,options])
  const plan=result.plan
  const patch=(p:Partial<PdfOptions>)=>onChange({...options,...p})
  return <section className="canvas-pdf-settings" aria-label={mode==='settings'?'PDF 设置':mode==='pages'?'PDF 分页预览':'PDF 设置与分页预览'} data-pdf-plan-valid={!!plan}>
    {mode!=='pages'&&<><fieldset disabled={disabled} className="canvas-pdf-fields">
      <label><span>纸张</span><select aria-label="纸张" value={options.paper} onChange={e=>patch({paper:e.target.value as PdfOptions['paper']})}><option value="A4">A4 · 210 × 297 mm</option><option value="A3">A3 · 297 × 420 mm</option></select></label>
      <label><span>页面方向</span><select aria-label="页面方向" value={options.orientation} onChange={e=>patch({orientation:e.target.value as PdfOptions['orientation']})}><option value="landscape">横版</option><option value="portrait">竖版</option></select></label>
      <label><span>页边距 (mm)</span><input aria-label="页边距" type="number" min={0} max={40} step={1} value={options.marginMm} onChange={e=>{const n=e.currentTarget.valueAsNumber;if(Number.isFinite(n))patch({marginMm:Math.max(0,Math.min(40,n))})}}/></label>
      <label><span>分页方式</span><select aria-label="分页方式" value={options.mode} onChange={e=>patch({mode:e.target.value as PdfOptions['mode']})}><option value="fit">单页适应</option><option value="tile">按比例多页平铺</option></select></label>
      {options.mode==='tile'&&<label><span>平铺比例</span><select aria-label="平铺比例" value={options.scale} onChange={e=>patch({scale:Number(e.target.value)})}>{[.25,.5,.75,1,1.5,2,3,4].map(x=><option key={x} value={x}>{x*100}%</option>)}</select></label>}
      <label><span>输出分辨率</span><select aria-label="输出分辨率" value={options.dpi} onChange={e=>patch({dpi:Number(e.target.value) as PdfOptions['dpi']})}><option value={144}>144 DPI</option><option value={200}>200 DPI</option><option value={300}>300 DPI</option></select></label>
    </fieldset>
    <p className="canvas-pdf-note">PDF 优先保留安全的纯图形/连线矢量页面；含文字、图片、透明笔迹或跨页裁切时使用高分辨率栅格，不嵌入未经授权的字体。文字不可搜索、不可单独编辑；裁切外内容不会被藏在纸张外。</p></>}
    {result.error&&<p role="alert" className="canvas-pdf-warning">{result.error}</p>}
    {plan&&<>
      {plan.warning&&<p role="status" className="canvas-pdf-warning">{plan.warning}</p>}
      <p className="canvas-pdf-summary" data-pdf-page-count={plan.pages.length}>{plan.pages.length} 页 · {plan.rows} 行 × {plan.cols} 列 · 保守工作内存预算约 {Math.ceil(plan.workingBytes/1048576)} MiB（非实际文件大小）</p>
      {mode!=='settings'&&<div className="canvas-pdf-pages" aria-label="按从左到右、从上到下排列的分页预览">{plan.pages.map(p=><PageCard p={p} plan={plan} bounds={bounds} url={previewUrl} key={p.number}/>)}</div>}
    </>}
  </section>
}
