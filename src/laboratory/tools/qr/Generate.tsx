import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ClipboardCopy, Download, QrCode } from 'lucide-react'
import { JumpToResult, useToolFeedback, useToolValue } from '../../runtime'
import { gradientContrast, encodeQr, layout, levels, sizes, utf8Length, type Level, type Size } from './model'

import { defaults, payload, templates, type Fields, type Template } from './templates'
import TemplateFields from './TemplateFields'
import { art, artworkBlob, artworkPng, type ArtStyle, defaultArt } from './artwork'
import QrDrawing from './QrDrawing'
import { localLogo } from './logo'
import { useReadback } from './useReadback'

export default function Generate() {
  const [mode,setMode] = useToolValue<Template>('qr-mode','text')
  const [draft,setDraft] = useToolValue<Partial<Fields>|null>('qr-draft-'+mode,null,true)
  const f=useMemo(()=>({...defaults,...draft}),[draft])
  function change<K extends keyof Fields>(key:K,v:Fields[K]){
    setDraft(prev=>{
      const next={...prev,[key]:v}; if(v===defaults[key])delete next[key]
      return Object.keys(next).length?next:null
    })
  }
  const [pixels, setPixels] = useToolValue<Size>('qr-size',512)
  const [level, setLevel] = useToolValue<Level>('qr-level','M')
  const [fg, setFg] = useToolValue('qr-fg','#13232d')
  const [bg, setBg] = useToolValue('qr-bg','#ffffff')
  const [style,setStyle]=useToolValue<ArtStyle>('qr-art',defaultArt)
  const [logo,setLogo]=useToolValue<string|null>('qr-logo',null,true)
  const [logoError,setLogoError]=useState(''), [loadingLogo,setLoadingLogo]=useState(false)
  const logoToken=useRef(0)
  useEffect(()=>()=>{logoToken.current++},[])
  function clearLogo(){logoToken.current++;setLoadingLogo(false);setLogoError('');setLogo(null)}
  async function chooseLogo(file:File){
    const token=++logoToken.current;setLoadingLogo(true);setLogoError('');setLogo(null)
    try{const data=await localLogo(file);if(token===logoToken.current)setLogo(data)}
    catch(err){if(token===logoToken.current)setLogoError(err instanceof Error&&!(err instanceof DOMException)&&/[\u4e00-\u9fff]/u.test(err.message)?err.message:'Logo 图片无法解码，请改用静态图片。')}
    finally{if(token===logoToken.current)setLoadingLogo(false)}
  }
  function resetStyle(){clearLogo();setStyle(defaultArt);setFg('#13232d');setBg('#ffffff')}
  const [format, setFormat] = useToolValue<'png'|'svg'>('qr-format','png')
  const feedback = useToolFeedback()
  const encoded=useMemo(()=>{
    try{return {value:payload(mode,f)}}
    catch(err){return {value:'',error:err instanceof URIError?'内容含不完整的 Unicode 字符，请替换后重试。':err instanceof Error?err.message:'模板内容无效。'}}
  },[mode,f])
  const bytes = useMemo(() => utf8Length(encoded.value), [encoded.value])
  const effectiveLevel=logo?'H':level
  const matrix = useMemo(() => {
    if (!encoded.value) return {error:encoded.error}
    try { return { grid: encodeQr(encoded.value,'text',effectiveLevel) } }
    catch (err) { return { error: err instanceof Error ? err.message : '编码失败，请调整输入。' } }
  }, [encoded,effectiveLevel])
  const drawing = useMemo(() => matrix.grid && !loadingLogo && !logoError ? art(layout(matrix.grid,pixels,fg,bg),{...style,logo}) : null, [matrix,pixels,fg,bg,style,logo,loadingLogo,logoError])
  const verified=useReadback(drawing,encoded.value)
  const con=useMemo(()=>gradientContrast(fg,style.to,bg),[fg,style.to,bg])
  // No stale asynchronous download or feedback if inputs change before PNG serialization.
  const display = useMemo(() => ({ drawing, format }), [drawing,format])
  const [action,setAction] = useState<{display:typeof display;busy:boolean;error:string}|null>(null)
  const busy = action?.display===display && action.busy
  const actionError = action?.display===display ? action.error : ''
  const current = useRef<{valid:boolean}|null>(null), urls = useRef(new Map<string, number>())
  useLayoutEffect(() => {
    const token = { valid:true }; current.current=token
    return () => { token.valid=false }
  },[display])
  useEffect(() => {
    const issued = urls.current
    return () => { for (const [u,timer] of issued) { clearTimeout(timer); URL.revokeObjectURL(u) } issued.clear() }
  },[])
  const copyable = globalThis.isSecureContext && typeof ClipboardItem !== 'undefined' && !!navigator.clipboard?.write &&
    (!ClipboardItem.supports || ClipboardItem.supports('image/png'))
  async function output(copy:boolean) {
    if (!drawing || busy) return
    const token = current.current
    if (!token?.valid) return
    setAction({display,busy:true,error:''})
    try {
      if (copy) {
        // Keep transient user activation even in browsers requiring the clipboard
        // call synchronously in the click handler. Reject outdated pending images.
        const blob = artworkPng(drawing).then(b => { if (!token.valid) throw new Error('输入已更改'); return b })
        await navigator.clipboard.write([new ClipboardItem({ 'image/png':blob })])
        if (token.valid) feedback('二维码 PNG 已复制。')
      } else {
        const blob = format==='svg' ? artworkBlob(drawing) : await artworkPng(drawing)
        if (!token.valid) return
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url; a.download = `ORBIT-QR-${pixels}.${format}`
        document.body.append(a); a.click(); a.remove()
        const timer = window.setTimeout(() => { URL.revokeObjectURL(url); urls.current.delete(url) },1200)
        urls.current.set(url,timer)
        feedback(`已生成 ${pixels} × ${pixels} 的 ${format.toUpperCase()} 下载。`)
      }
      if (token.valid) setAction(null)
    } catch {
      if (token.valid) setAction({display,busy:false,error:copy ? '浏览器未允许复制图片。可使用「下载二维码」保存，或选中左侧原文手动复制。' : '无法生成文件，请重试或切换输出格式。'})
    }
  }
  return <div className="qr-workbench">
    <section className="qr-panel" aria-labelledby="qr-input-h">
      <div className="qr-eyebrow">01 · 输入</div><h3 id="qr-input-h">编码内容</h3>
      <JumpToResult targetId="qr-generate-result"/>
      <div className="qr-fields">
        <label>内容类型<select aria-label="内容类型" value={mode} onChange={e=>setMode(e.target.value as Template)}>{Object.entries(templates).map(([k,label])=><option key={k} value={k}>{label}</option>)}</select></label>
        <label>纠错级别<select aria-label="纠错级别" disabled={!!logo} value={effectiveLevel} onChange={e=>setLevel(e.target.value as Level)}>{levels.map(l=><option key={l} value={l}>{l} · {{L:'低',M:'标准',Q:'较高',H:'高'}[l]}</option>)}</select></label>
      </div>
      <TemplateFields key={mode} mode={mode} f={f} change={change}/>
      <button type="button" disabled={!draft} onClick={()=>setDraft(null)}>清空当前模板</button>
      <small className="qr-count">{bytes.toLocaleString('zh-CN')} UTF-8 字节 · 保留原文，不上传</small>
      {matrix.error && <p className="qr-error" role="alert">{matrix.error}</p>}
      <div className="qr-fields">
        <label>输出尺寸<select aria-label="输出尺寸" value={pixels} onChange={e=>setPixels(Number(e.target.value) as Size)}>{sizes.map(s=><option key={s} value={s}>{s} × {s} px</option>)}</select></label>
        <label>文件格式<select aria-label="文件格式" value={format} onChange={e=>setFormat(e.target.value as 'png'|'svg')}><option value="png">PNG 图片</option><option value="svg">SVG 矢量图</option></select></label>
      </div>
      <details className="qr-advanced"><summary>高级样式</summary><div className="qr-advanced-body">
        <details className="qr-style-group"><summary>Logo</summary><div><label>选择本地 Logo<input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{const selected=e.target.files?.[0];e.target.value='';if(selected)void chooseLogo(selected)}}/></label>
        <small>静态 PNG / JPEG / WebP，≤ 2 MiB、200 万像素、最长边 2048。仅在本机缩略处理。</small>
        {logo&&<label>Logo 边长占比：{style.percent}%<input aria-label="Logo 边长占比" type="range" min="8" max="20" value={style.percent} onChange={e=>setStyle({...style,percent:Number(e.target.value)})}/></label>}
        {(logo||loadingLogo||logoError)&&<button type="button" onClick={clearLogo}>移除 Logo</button>}</div></details>
        <details className="qr-style-group"><summary>颜色</summary><div><label>填充方式<select value={style.to?'gradient':'solid'} onChange={e=>setStyle({...style,to:e.target.value==='solid'?null:'#13586a'})}><option value="solid">纯色</option><option value="gradient">双色渐变</option></select></label>
        <div className="qr-fields"><label>前景颜色<input type="color" aria-label="前景颜色" value={fg} onChange={e=>setFg(e.target.value)}/></label>
        <label>背景颜色<input type="color" aria-label="背景颜色" value={bg} onChange={e=>setBg(e.target.value)}/></label>
        {style.to&&<label>渐变终点<input type="color" value={style.to} onChange={e=>setStyle({...style,to:e.target.value})}/></label>}</div></div></details>
        <details className="qr-style-group"><summary>圆角</summary><div><label className="qr-check"><input type="checkbox" checked={style.rounded} onChange={e=>setStyle({...style,rounded:e.target.checked})}/>模块圆角</label></div></details>
        <button type="button" onClick={resetStyle}>恢复默认样式</button>
      </div></details>
      {logo&&<small>Logo 模式使用 H 高纠错，容量降至 1273 UTF-8 字节。定位和校正图案不被遮挡。</small>}
      {logoError&&<p role="alert" className="qr-error">{logoError}</p>}
      {con.ratio<4.5 ? <p className="qr-warning" role="status">对比不足（{con.ratio.toFixed(1)}:1），可能难以识别。建议深色前景搭配浅色背景。</p>
        : con.inverse && <p className="qr-warning">反色二维码可能不适合所有扫描器，建议深色前景搭配浅色背景。</p>}
    </section>
    <section id="qr-generate-result" tabIndex={-1} className="qr-panel qr-output" aria-labelledby="qr-preview-h">
      <div className="qr-eyebrow">02 · 输出</div><h3 id="qr-preview-h">二维码预览</h3>
      <div className="qr-stage">
        {drawing ? <QrDrawing a={drawing}/>
          : <div className="qr-stage-empty"><QrCode aria-hidden="true"/><span>{loadingLogo?'正在读取本地 Logo…':matrix.error||logoError?'更正输入后重新生成':'输入内容后生成二维码'}</span></div>}
      </div>
      <p role="status" className="qr-readback">{verified===null?'尚未验证':verified?'本地回读通过':'本地回读未通过'}</p>
      {verified===false&&<small>草稿已保留。请减小 Logo、调高对比度或恢复默认样式后重试。</small>}
      {drawing && matrix.grid && <small className="qr-count">{pixels} × {pixels} px · {matrix.grid.size} × {matrix.grid.size} 模块 · 不保证所有设备均可识别</small>}
      <div className="qr-actions"><button disabled={!drawing || busy} onClick={()=>void output(false)}><Download/>下载二维码</button>
        {copyable && <button disabled={!drawing || busy} onClick={()=>void output(true)}><ClipboardCopy/>复制 PNG 图片</button>}</div>
      {actionError && <p role="alert" className="qr-error">{actionError}</p>}
    </section>
  </div>
}
