import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ClipboardCopy, Download, QrCode } from 'lucide-react'
import { JumpToResult, useToolFeedback, useToolValue } from '../../runtime'
import { contrast, encodeQr, layout, levels, pathData, pngBlob, sizes, svgBlob, utf8Length, type Level, type Mode, type Size } from './model'

export default function Generate() {
  const [value, setValue] = useToolValue('qr-text', '', true)
  const [mode,setMode] = useToolValue<Mode>('qr-mode','text')
  const [pixels, setPixels] = useToolValue<Size>('qr-size',512)
  const [level, setLevel] = useToolValue<Level>('qr-level','M')
  const [fg, setFg] = useToolValue('qr-fg','#13232d')
  const [bg, setBg] = useToolValue('qr-bg','#ffffff')
  const [format, setFormat] = useToolValue<'png'|'svg'>('qr-format','png')
  const feedback = useToolFeedback()
  const bytes = useMemo(() => utf8Length(value), [value])
  const matrix = useMemo(() => {
    if (!value) return {}
    try { return { grid: encodeQr(value,mode,level) } }
    catch (err) { return { error: err instanceof Error ? err.message : '编码失败，请调整输入。' } }
  }, [value,mode,level])
  const drawing = useMemo(() => matrix.grid ? layout(matrix.grid,pixels,fg,bg) : null, [matrix,pixels,fg,bg])
  const path = useMemo(() => drawing ? pathData(drawing) : '', [drawing])
  const con = contrast(fg,bg)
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
        const blob = pngBlob(drawing).then(b => { if (!token.valid) throw new Error('输入已更改'); return b })
        await navigator.clipboard.write([new ClipboardItem({ 'image/png':blob })])
        if (token.valid) feedback('二维码 PNG 已复制。')
      } else {
        const blob = format==='svg' ? svgBlob(drawing) : await pngBlob(drawing)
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
      <div className="qr-fields">
        <label>内容类型<select aria-label="内容类型" value={mode} onChange={e=>setMode(e.target.value as Mode)}><option value="text">纯文本</option><option value="url">网址</option></select></label>
        <label>纠错级别<select aria-label="纠错级别" value={level} onChange={e=>setLevel(e.target.value as Level)}>{levels.map(l=><option key={l} value={l}>{l} · {{L:'低',M:'标准',Q:'较高',H:'高'}[l]}</option>)}</select></label>
      </div>
      <label>{mode==='url' ? '需要编码的网址' : '需要编码的文本'}<textarea aria-label={mode==='url' ? '需要编码的网址' : '需要编码的文本'} value={value} rows={5} onChange={e=>setValue(e.target.value)} placeholder={mode==='url' ? 'https://example.org/registration' : '粘贴报名说明、链接或任意文字…'} spellCheck={false}/></label>
      <small className="qr-count">{bytes.toLocaleString('zh-CN')} UTF-8 字节 · 保留原文，不上传</small>
      {matrix.error && <p className="qr-error" role="alert">{matrix.error}</p>}
      <div className="qr-fields">
        <label>输出尺寸<select aria-label="输出尺寸" value={pixels} onChange={e=>setPixels(Number(e.target.value) as Size)}>{sizes.map(s=><option key={s} value={s}>{s} × {s} px</option>)}</select></label>
        <label>文件格式<select aria-label="文件格式" value={format} onChange={e=>setFormat(e.target.value as 'png'|'svg')}><option value="png">PNG 图片</option><option value="svg">SVG 矢量图</option></select></label>
      </div>
      <div className="qr-fields">
        <label>前景颜色<input type="color" aria-label="前景颜色" value={fg} onChange={e=>setFg(e.target.value)}/></label>
        <label>背景颜色<input type="color" aria-label="背景颜色" value={bg} onChange={e=>setBg(e.target.value)}/></label>
      </div>
      {con.ratio<4.5 ? <p className="qr-warning" role="status">对比不足（{con.ratio.toFixed(1)}:1），可能难以识别。建议深色前景搭配浅色背景。</p>
        : con.inverse && <p className="qr-warning">反色二维码可能不适合所有扫描器，建议深色前景搭配浅色背景。</p>}
      <JumpToResult targetId="qr-generate-result"/>
    </section>
    <section id="qr-generate-result" tabIndex={-1} className="qr-panel qr-output" aria-labelledby="qr-preview-h">
      <div className="qr-eyebrow">02 · 输出</div><h3 id="qr-preview-h">二维码预览</h3>
      <div className="qr-stage">
        {drawing ? <svg role="img" aria-label="生成的二维码" viewBox={`0 0 ${pixels} ${pixels}`} width={pixels} height={pixels} shapeRendering="crispEdges"><rect width={pixels} height={pixels} fill={bg}/><path d={path} fill={fg}/></svg>
          : <div className="qr-stage-empty"><QrCode aria-hidden="true"/><span>{matrix.error ? '更正输入后重新生成' : '输入内容后生成二维码'}</span></div>}
      </div>
      {drawing && <small className="qr-count">{pixels} × {pixels} px · {drawing.grid.size} × {drawing.grid.size} 模块 · 每模块 {drawing.scale} px</small>}
      <div className="qr-actions"><button disabled={!drawing || busy} onClick={()=>void output(false)}><Download/>下载二维码</button>
        {copyable && <button disabled={!drawing || busy} onClick={()=>void output(true)}><ClipboardCopy/>复制 PNG 图片</button>}</div>
      {actionError && <p role="alert" className="qr-error">{actionError}</p>}
    </section>
  </div>
}
