import { useEffect, useRef, useState } from 'react'
import { Camera, ExternalLink, ImagePlus, ScanLine, Square } from 'lucide-react'
import { CopyText, JumpToResult, useToolValue } from '../../runtime'
import { check, frame, imageFrame, makeDecoder, nextFrame } from './qrScanUtils'
import { webLink } from './model'

type Phase = 'idle'|'file'|'request'|'camera'
type Session = { ctl:AbortController; stream?:MediaStream }
const stopTracks = (s:MediaStream) => { for(const track of s.getTracks()) track.stop() }

export default function QrScanner() {
  const [result,setResult] = useToolValue<string|null>('qr-read',null,true)
  const [phase,setPhase] = useState<Phase>('idle'), [status,setStatus] = useState(''), [error,setError] = useState<{source:'file'|'camera';text:string}|null>(null)
  const active = useRef<Session|null>(null), video = useRef<HTMLVideoElement>(null), fileInput = useRef<HTMLInputElement>(null)
  const fileHandler = useRef<(file: File) => Promise<void>>(async()=>{})
  // Dispose without setState: permission requests may resolve *after* unmount.
  const dispose = () => {
    const s=active.current
    if (!s) return
    active.current=null
    s.ctl.abort()
    if (s.stream) stopTracks(s.stream)
    if (video.current) video.current.srcObject=null
  }
  const stop = (message:string) => {
    dispose(); setPhase('idle'); setStatus(message)
  }
  const begin = (next:Phase) => {
    dispose()
    const s:Session={ctl:new AbortController()}
    active.current=s; setError(null); setStatus(''); setResult(null); setPhase(next)
    return s
  }
  function finish(s:Session) {
    if (active.current===s) { dispose(); setPhase('idle') }
  }
  async function scanFile(file: File) {
    const s=begin('file'), signal=s.ctl.signal
    try {
      const img=await imageFrame(file, signal)
      check(signal)
      const value=await makeDecoder(signal)(img)
      check(signal)
      if(value===null) throw new Error('未识别到二维码。请裁剪清晰的完整二维码，保留周围空白后重试。')
      setResult(value); setStatus('已从本地图片识别。')
    } catch(err) {
      if (!signal.aborted) setError({source:'file',text:err instanceof Error ? err.message : '图片读取失败，请换一张静态图片。'})
    } finally { finish(s) }
  }
  useEffect(()=>{ fileHandler.current=scanFile })
  useEffect(()=>{
    const paste = (e:ClipboardEvent) => {
      const dt=e.clipboardData
      if(!dt) return
      const file=dt.files[0] ?? Array.from(dt.items).find(i=>i.kind==='file')?.getAsFile()
      if (file) { e.preventDefault(); void fileHandler.current(file) }
    }
    const hidden = () => {
      if(document.hidden && active.current) stop('页面转到后台，识别已停止。')
    }
    const onHide = () => { if (active.current) stop('页面已隐藏，识别已停止。') }
    document.addEventListener('paste',paste); document.addEventListener('visibilitychange',hidden)
    window.addEventListener('pagehide',onHide)
    return () => {
      document.removeEventListener('paste',paste); document.removeEventListener('visibilitychange',hidden)
      window.removeEventListener('pagehide',onHide); dispose()
    }
  },[])
  const cameraAvailable = globalThis.isSecureContext && !!navigator.mediaDevices?.getUserMedia
  async function camera() {
    if (!cameraAvailable) return
    const s=begin('request'), signal=s.ctl.signal
    try {
      const stream=await navigator.mediaDevices.getUserMedia({
        video:{ facingMode:{ ideal:'environment' }, width:{ideal:1280}, height:{ideal:720} }, audio:false,
      })
      if (signal.aborted || document.hidden) { stopTracks(stream); return }
      s.stream=stream
      const el=video.current
      if(!el) throw new Error('无法打开相机画面。')
      const ended=()=>{ if (active.current===s) stop('摄像头已断开。') }
      for (const track of stream.getVideoTracks()) track.addEventListener('ended',ended, {once:true,signal})
      el.srcObject=stream; await el.play(); check(signal)
      setPhase('camera'); setStatus('请将完整二维码对准摄像头。')
      const decode=makeDecoder(signal)
      while(!signal.aborted) {
        if (el.readyState>=2 && el.videoWidth && el.videoHeight) {
          const data=frame(el, el.videoWidth, el.videoHeight, 800)
          const value=await decode(data)
          check(signal)
          if(value!==null) { setResult(value); setStatus('识别成功，摄像头已停止。'); break }
        }
        await nextFrame(signal,250)
      }
    } catch(err) {
      if (!signal.aborted) {
        const name=err instanceof Error ? err.name : ''
        setError({source:'camera',text:name==='NotAllowedError' || name==='SecurityError' ? '未获得摄像头权限。可在浏览器中授权重试，或选择本地图片。'
          : name==='NotFoundError' ? '未找到可用摄像头，请选择本地图片。'
          : '摄像头识别未能继续。请检查设备是否被占用，或选择本地图片。'})
        setStatus('')
      }
    } finally { finish(s) }
  }
  const link=result!==null ? webLink(result) : null
  return <div className="qr-workbench">
    <section className="qr-panel" aria-labelledby="qr-file-h">
      <div className="qr-eyebrow">01 · 识别来源</div><h3 id="qr-file-h">读取二维码</h3>
      <div className="qr-drop" onDragOver={e=>e.preventDefault()} onDrop={e=>{
        e.preventDefault()
        const f=e.dataTransfer.files[0]
        if(f) void scanFile(f)
      }}>
        <ImagePlus aria-hidden="true"/>
        <strong>从本地图片识别</strong><span>拖入文件，或在此页粘贴图片</span>
        <button type="button" onClick={()=>fileInput.current?.click()}>选择图片</button>
        <input ref={fileInput} type="file" hidden aria-label="选择二维码图片" accept="image/png,image/jpeg,image/webp" onChange={e=>{
          const file=e.target.files?.[0]; e.target.value=''; if(file) void scanFile(file)
        }}/>
      </div>
      <small>静态 PNG / JPEG / WebP，≤ 10 MiB、1200 万像素。图片不会离开本机。</small>
      {error?.source==='file' && <p role="alert" className="qr-error">{error.text}</p>}
      <div className="qr-camera">
        <strong><Camera aria-hidden="true"/>摄像头扫码</strong>
        <p>仅在你点击后申请权限。识别成功或离开页面即关闭。</p>
        <video ref={video} muted autoPlay playsInline hidden={phase!=='camera'} aria-label="摄像头扫描画面"/>
        {phase==='idle' ? <button type="button" disabled={!cameraAvailable} onClick={()=>void camera()}>开启摄像头</button>
          : <button type="button" onClick={()=>stop('识别已停止。')}><Square aria-hidden="true"/>{phase==='file' ? '停止识别' : '停止摄像头'}</button>}
        {error?.source==='camera' && <p role="alert" className="qr-error">{error.text}</p>}
        {!cameraAvailable && <small>当前环境不支持摄像头，请在 HTTPS 或本机环境中打开，或选择图片。</small>}
      </div>
      <JumpToResult targetId="qr-scan-result"/>
    </section>
    <section id="qr-scan-result" tabIndex={-1} className="qr-panel qr-output" aria-labelledby="qr-read-h">
      <div className="qr-eyebrow">02 · 读取内容</div><h3 id="qr-read-h">识别结果</h3>
      {result!==null ? <>
        <label>原始结果<textarea aria-label="二维码原始结果" readOnly value={result} rows={6} spellCheck={false}/></label>
        {link && <div className="qr-host">目标主机：<bdi>{link.host}</bdi></div>}
        <div className="qr-actions"><CopyText text={result} label="复制结果"/>
          {link && <a target="_blank" rel="noreferrer noopener" referrerPolicy="no-referrer" href={link.href}><ExternalLink/>打开网址</a>}</div>
      </> : <div className="qr-stage-empty qr-wait"><ScanLine aria-hidden="true"/><span>等待本地识别结果</span></div>}
      <small>仅展示内容。不会自动打开链接，也不会执行二维码中的指令。</small>
      <p role="status" className="qr-status">{phase==='request' ? '正在等待摄像头权限…' : phase==='file' ? '正在本地识别…' : status}</p>
    </section>
  </div>
}
