import { useEffect, useMemo, useRef, useState } from 'react'
import { Scan, RefreshCw } from 'lucide-react'
import type { Board, CanvasView } from './model'
import { loadAsset, loadBoard, loadScene, subscribeBoard, type CanvasScene } from './storage'
import type { WorldBounds } from './nodeGeometry'
import type { SelectionKey } from './selectionGeometry'
import type { ExportScene,ExportScope } from './exportScene'
import { buildExportSceneAsync } from './exportSceneAsync'
import { planExportSize, renderRaster, renderSvg } from './exportRender'
import { CanvasPdfPreview } from './CanvasPdfPreview'
import { defaultPdfOptions, planPdf } from './exportPdfPlan'
import { canvasFilename, chooseCanvasSave, saveCanvasFile } from './exportSave'
import { CanvasFileDialog } from './CanvasFileDialog'
import { fileError, sizeLabel, useFileOperation } from './fileOperation'
import { CanvasCropOverlay } from './CanvasCropOverlay'

type Format='png'|'jpg'|'svg'|'pdf'
type Scope='whole'|'selection'|'region'
const token=(b:Board)=>b.contentRevision??b.revision
const staleText='画布内容已变化，请刷新预览后再导出。'
const readResult=<T,>(fn:()=>T)=>{try{return {ok:true as const,value:fn()}}catch(e){return {ok:false as const,error:fileError(e)}}}
const validColor=/^#[0-9a-f]{6}$/i

export function CanvasExportDialog({board,keys,surface,view,close}:{
  board:Board;keys:SelectionKey[];surface:HTMLElement;view:CanvasView;close():void
}){
  // Inputs describe the selection and viewport at entry, never a mutable editor draft.
  const [scope,setScope]=useState<Scope>(keys.length?'selection':'whole'),[format,setFormat]=useState<Format>('png')
  const [snapshot,setSnapshot]=useState<CanvasScene|null>(null),[current,setCurrent]=useState<Board|null>(null),[reload,setReload]=useState(0)
  const [loadError,setLoadError]=useState(''),[watchError,setWatchError]=useState('')
  const [crop,setCrop]=useState<WorldBounds|null>(null),[cropping,setCropping]=useState(false),[step,setStep]=useState(0)
  const [margin,setMargin]=useState('16'),[scale,setScale]=useState('1'),[custom,setCustom]=useState('1600')
  const [grid,setGrid]=useState(false),[solid,setSolid]=useState(false),[color,setColor]=useState('#ffffff')
  const [quality,setQuality]=useState(90),[pdf,setPdf]=useState(defaultPdfOptions),[filename,setFilename]=useState(board.title)
  const [progress,setProgress]=useState(''),[error,setError]=useState(''),[success,setSuccess]=useState('')
  const activeRef=useFileOperation(), previewKey=useRef(0)
  const [preview,setPreview]=useState<{url:string;identity:object}|null>(null),[previewError,setPreviewError]=useState('')
  useEffect(()=>{
    let live=true
    const stop=subscribeBoard(board.id,b=>{if(live){setCurrent(b??null);setWatchError(b?'':'画布已不存在。')}},e=>{if(live)setWatchError(fileError(e))})
    loadScene(board.id).then(s=>{if(!live)return;if(s.board.lifecycle!==board.lifecycle)throw new Error('画布状态已变化，请从列表重新打开。');setSnapshot(s);setLoadError('')}).catch(e=>{if(live)setLoadError(fileError(e))})
    return()=>{live=false;stop()}
  },[board.id,board.lifecycle,reload])
  const stale=!!snapshot&&!!current&&(current.deletedAt!==undefined||current.lifecycle!==snapshot.board.lifecycle||token(current)!==token(snapshot.board))
  const hasExtensions=useMemo(()=>snapshot?.nodes.some(n=>n.kind==='geometry'&&(n.geometryKind==='line'||n.geometryKind==='ray')),[snapshot])
  const extensionMargin=hasExtensions&&scope!=='region'&&Number.isFinite(+margin)&&+margin>=0&&+margin<=1000?+margin:0
  const sceneInput=useMemo(()=>({snapshot,scope,keys,crop,extensionMargin}),[snapshot,scope,keys,crop,extensionMargin])
  const [built,setBuilt]=useState<{input:typeof sceneInput;ok:true;value:ExportScene}|{input:typeof sceneInput;ok:false;error:string}|null>(null)
  useEffect(()=>{
    if(!snapshot)return
    const controller=new AbortController()
    const choice:ExportScope=scope==='whole'?{kind:'whole',extensionMargin}:scope==='selection'?{kind:'selection',keys,extensionMargin}:{kind:'region',bounds:crop!}
    buildExportSceneAsync(snapshot,choice,controller.signal).then(value=>{if(!controller.signal.aborted)setBuilt({input:sceneInput,ok:true,value})},
      e=>{if(!controller.signal.aborted)setBuilt({input:sceneInput,ok:false,error:fileError(e)})})
    return()=>controller.abort()
  },[snapshot,scope,keys,crop,sceneInput,extensionMargin])
  const scene=built?.input===sceneInput?built:null
  const background=(format==='jpg'||format==='pdf'||solid)&&validColor.test(color)?color:null
  const layout=useMemo(()=>{
    if(!scene?.ok)return null
    return readResult(()=>{
      if(scope!=='region'&&(!margin.trim()||!Number.isFinite(+margin)||+margin<0||+margin>1000))throw new Error('留白须在 0 至 1000 之间。')
      const p=scope==='region'||scene.value.extensionClip?0:+margin,b=scene.value.bounds
      const bounds={left:b.left-p,top:b.top-p,right:b.right+p,bottom:b.bottom+p}
      const w=bounds.right-bounds.left,h=bounds.bottom-bounds.top
      const thumbScale=Math.min(1,760/w,510/h)
      const thumb={width:Math.max(1,Math.ceil(w*thumbScale)),height:Math.max(1,Math.ceil(h*thumbScale))}
      return {bounds,thumb}
    })
  },[scene,scope,margin])
  const display=useMemo(()=>{
    if(!layout?.ok)return null
    return readResult(()=>{
      if(format==='pdf'){const p=planPdf(layout.value.bounds,pdf);return {text:p.pages.length+' 页 · '+p.cols+' 列 × '+p.rows+' 行',bytes:p.workingBytes,width:0,height:0}}
      const p=planExportSize(layout.value.bounds,scale==='custom'?{width:+custom}:{scale:+scale})
      return {text:p.width+' × '+p.height+' px',bytes:p.workingBytes,width:p.width,height:p.height}
    })
  },[layout,format,scale,custom,pdf])
  const printable=useMemo(()=>({scene,layout,background,grid,format,quality}),[scene,layout,background,grid,format,quality])
  useEffect(()=>{
    const id=++previewKey.current,c=new AbortController()
    let url=''
    async function draw(){
      setPreview(null);setPreviewError('')
      if(!scene?.ok||!layout?.ok||stale||!snapshot)return
      try{
        const options={...layout.value.thumb,bounds:layout.value.bounds,background,grid,quality:quality/100,signal:c.signal}
        const asset=(id:string)=>loadAsset(id,board.id,board.lifecycle)
        const blob=await renderRaster(scene.value,asset,options,format==='jpg'?'jpg':'png')
        c.signal.throwIfAborted()
        const latest=(await loadBoard(board.id)).board;c.signal.throwIfAborted()
        if(latest.lifecycle!==board.lifecycle||token(latest)!==token(snapshot.board))throw new Error(staleText)
        if(previewKey.current===id){url=URL.createObjectURL(blob);setPreview({url,identity:printable})}
      }catch(e){if(!c.signal.aborted)setPreviewError(fileError(e))}
    }
    const timer=window.setTimeout(()=>void draw(),75)
    return()=>{clearTimeout(timer);c.abort();if(url)URL.revokeObjectURL(url)}
  },[scene,layout,board.id,board.lifecycle,background,grid,format,quality,snapshot,stale,printable])
  const previewReady=!!preview&&preview.identity===printable&&!stale
  const problem=loadError||watchError||(stale?staleText:'')||(scene&&!scene.ok?scene.error:'')||(layout&&!layout.ok?layout.error:'')||(display&&!display.ok?display.error:'')||previewError
  function refresh(){setSnapshot(null);setPreview(null);setError('');setWatchError('');setLoadError('');setSuccess('');setReload(n=>n+1)}
  function cancel(){if(activeRef.current)activeRef.current.abort();else close()}
  async function save(){
    if(activeRef.current||problem||!snapshot||!scene?.ok||!layout?.ok||!display?.ok||!previewReady)return
    const c=new AbortController();activeRef.current=c;setProgress('准备：选择保存位置…');setError('');setSuccess('')
    async function check(){
      c.signal.throwIfAborted()
      const b=(await loadBoard(board.id)).board
      if(!snapshot||b.lifecycle!==board.lifecycle||token(b)!==token(snapshot.board))throw new Error(staleText)
      c.signal.throwIfAborted()
    }
    try{
      const name=canvasFilename(filename,format),target=await chooseCanvasSave(name,format,c.signal)
      if(!target){setSuccess('已取消保存，可重新尝试。');return}
      await check()
      const read=(id:string)=>loadAsset(id,board.id,board.lifecycle)
      const onProgress=(f:number)=>{if(!c.signal.aborted)setProgress('渲染与编码 '+Math.round(Math.min(1,Math.max(0,f))*100)+'%')}
      const options={width:display.value.width,height:display.value.height,bounds:layout.value.bounds,background,grid,signal:c.signal,onProgress,quality:quality/100}
      setProgress('渲染与编码…')
      const blob=format==='pdf'?await (await import('./exportPdf')).renderPdf({...scene.value,bounds:layout.value.bounds},read,pdf,{background,grid,signal:c.signal,onProgress}):
        format==='svg'?await renderSvg(scene.value,read,options):await renderRaster(scene.value,read,options,format)
      await check();setProgress('保存：正在交付文件…')
      const result=await saveCanvasFile(blob,name,c.signal,target)
      if(activeRef.current===c)setSuccess((result.kind==='saved'?'已写入文件：':'已生成下载：')+result.filename+' · '+sizeLabel(blob.size))
    }catch(e){if(activeRef.current===c)setError(c.signal.aborted?'已取消本次导出，可重试。':fileError(e))}
    finally{if(activeRef.current===c){activeRef.current=null;setProgress('')}}
  }
  if(cropping)return <CanvasCropOverlay view={view} surface={surface} initial={crop} cancel={()=>setCropping(false)} confirm={b=>{setCrop(b);setScope('region');setCropping(false);setStep(0);setSuccess('')}}/>
  return <CanvasFileDialog title="导出作品" eyebrow="作品交付 / EXPORT" wide close={cancel} step={step}>
    <div className="cx-step" aria-label="导出步骤">第 {step+1} 步，共 2 步 · {step===0?'设置作品':'预览并保存'}</div>
    <div className="cx-columns"><section className="cx-preview" aria-label="作品预览">
      <div className="cx-section-head"><span>作品预览</span><small>{format.toUpperCase()}</small></div>
      {format==='pdf'&&layout?.ok?<CanvasPdfPreview mode="pages" bounds={layout.value.bounds} previewUrl={previewReady?preview?.url:null} options={pdf} onChange={setPdf} disabled={!!progress}/>:
      <div className="cx-sheet" data-transparent={!background}>
        {previewReady?<img src={preview.url} alt="当前范围的作品预览"/>:<span role="status">{problem?'预览不可用':'正在准备预览…'}</span>}</div>}
      <small>仅输出所选范围，不含编辑工具或选框。{display?.ok&&' '+display.value.text}</small>
    </section><section className="cx-settings" aria-label="导出设置"><fieldset disabled={!!progress}>
      <label className="cx-field">导出范围<select aria-label="导出范围" value={scope} onChange={e=>{const v=e.target.value as Scope;if(v==='region')setCropping(true);else setScope(v);setSuccess('')}}>
        <option value="whole">全部可见内容</option><option value="selection" disabled={!keys.length}>当前选中</option><option value="region">框选区域</option></select></label>
       {scene?.ok&&scene.value.extensionClip&&<p className="cx-tip">直线／射线在以下世界坐标范围截取：{(['left','top','right','bottom'] as const).map(k=>+scene.value.extensionClip![k].toFixed(2)).join('，')}（左、上、右、下）。可改用框选区域。</p>}
      {scope==='region'&&<button type="button" onClick={()=>setCropping(true)}><Scan/>调整框选区域</button>}
      <label className="cx-field">文件格式<select aria-label="文件格式" value={format} onChange={e=>{setFormat(e.target.value as Format);setSuccess('')}}>{(['png','jpg','svg','pdf'] as const).map(f=><option value={f} key={f}>{f.toUpperCase()}</option>)}</select></label>
      {scope!=='region'&&<label className="cx-field">边缘留白（画布单位）<input aria-label="边缘留白" type="number" min="0" max="1000" value={margin} onChange={e=>setMargin(e.target.value)}/></label>}
      <div className="cx-checks"><label><input type="checkbox" checked={grid} onChange={e=>setGrid(e.target.checked)}/>包含网格</label>
        {(format==='png'||format==='svg')&&<label><input type="checkbox" checked={solid} onChange={e=>setSolid(e.target.checked)}/>使用实色底</label>}</div>
      {(format==='jpg'||format==='pdf'||solid)&&<label className="cx-field">合成底色<input aria-label="合成底色" type="color" value={color} onChange={e=>setColor(e.target.value)}/></label>}
      {format!=='pdf'&&<><label className="cx-field">输出倍率<select aria-label="输出倍率" value={scale} onChange={e=>setScale(e.target.value)}>
        {['1','2','3','custom'].map(s=><option key={s} value={s}>{s==='custom'?'自定目标宽度':s+'×'}</option>)}</select></label>
        {scale==='custom'&&<label className="cx-field">目标宽度（px）<input aria-label="目标宽度" type="number" min="1" value={custom} onChange={e=>setCustom(e.target.value)}/><small>按作品比例自动计算高度</small></label>}</>}
      {format==='jpg'&&<><label className="cx-field">JPG 质量预设<select aria-label="JPG 质量预设" value={[65,85,95].includes(quality)?quality:'custom'} onChange={e=>{if(e.target.value!=='custom')setQuality(+e.target.value)}}>
        <option value="custom">自定义</option><option value="65">小文件 · 65%</option><option value="85">标准 · 85%</option><option value="95">精细 · 95%</option></select></label>
        <label className="cx-field">JPG 质量 {quality}%<input aria-label="JPG 质量" type="range" min="1" max="100" value={quality} onChange={e=>setQuality(+e.target.value)}/></label></>}
      {format==='pdf'&&layout?.ok&&<CanvasPdfPreview mode="settings" bounds={layout.value.bounds} previewUrl={previewReady?preview?.url:null} options={pdf} onChange={setPdf} disabled={!!progress}/>}
      {format==='svg'&&<p className="cx-tip">SVG 字体随设备替换，复杂裁切处会局部栅格化；需要固定字形时请选择 PNG。</p>}
      <p className="cx-tip">展示文件不能还原编辑结构。SVG/PDF 中可见对象可能被提取；分享遮挡过的敏感资料建议使用扁平 PNG/JPG。</p>
    </fieldset></section></div>
    <footer className="cx-export-footer"><div className="cx-output"><label className="cx-field">文件名<input aria-label="文件名" value={filename} onChange={e=>setFilename(e.target.value)} disabled={!!progress} maxLength={200}/></label>
      <div><strong>{display?.ok?display.value.text:'暂不可导出'}</strong><small>{display?.ok?'预计工作内存上限 '+sizeLabel(display.value.bytes)+'（含解码预留，不是文件大小）。':''}</small></div></div>
      {(problem||error)&&<div className="cx-alert" role="alert">{problem||error} <button disabled={!!progress} onClick={refresh}><RefreshCw/>刷新预览</button></div>}
      {(success||progress)&&<p className="cx-status" role="status">{progress||success}</p>}
      <div className="cx-actions"><button onClick={cancel}>{progress?'取消导出':'关闭'}</button>
      <button className="cx-mobile-prev" disabled={!!progress} onClick={()=>setStep(0)}>返回设置</button><button className="cx-mobile-next" disabled={!!progress} onClick={()=>setStep(1)}>下一步：预览</button>
      <button type="button" className="cx-primary cx-generate" disabled={!!progress||!!problem||!previewReady||!display?.ok||!filename.trim()} onClick={()=>void save()}>导出作品</button></div>
    </footer>
  </CanvasFileDialog>
}
