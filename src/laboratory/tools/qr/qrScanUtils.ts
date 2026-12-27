import { inspectCanvasImage } from '../../../canvas/imageHeader.ts'
import DecodeWorker from './decode.worker?worker&inline'

export const maxBytes = 10 * 1024 * 1024
export const maxPixels = 12_000_000
const aborted = () => new DOMException('已停止。', 'AbortError')
export const check = (signal: AbortSignal) => { if (signal.aborted) throw aborted() }

export function frame(source: CanvasImageSource, width: number, height: number, maxSide: number): ImageData {
  const ratio = Math.min(1, maxSide/Math.max(width,height))
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(width*ratio)); c.height = Math.max(1, Math.round(height*ratio))
  try {
    const ctx = c.getContext('2d', { willReadFrequently:true })
    if (!ctx) throw new Error('浏览器无法读取图片像素。')
    // Transparent quiet zones in pasted images are normally intended as white.
    ctx.fillStyle = '#fff'; ctx.fillRect(0,0,c.width,c.height)
    ctx.drawImage(source, 0,0,c.width,c.height)
    return ctx.getImageData(0,0,c.width,c.height)
  } finally { c.width = c.height = 1 }
}
function readFile(file:File, signal:AbortSignal) {
  return new Promise<ArrayBuffer>((resolve,reject) => {
    check(signal)
    const reader=new FileReader()
    const cancel=()=>reader.abort()
    const done=()=>signal.removeEventListener('abort',cancel)
    reader.onload=()=>{ done(); resolve(reader.result as ArrayBuffer) }
    reader.onerror=()=>{ done(); reject(new Error('无法读取本地图片，请重新选择。')) }
    reader.onabort=()=>{ done(); reject(aborted()) }
    signal.addEventListener('abort',cancel,{once:true})
    reader.readAsArrayBuffer(file)
  })
}
export async function imageFrame(file: File, signal: AbortSignal) {
  if (file.size > maxBytes) throw new Error('图片超过 10 MiB，未解码。请缩小图片。')
  if (!file.size) throw new Error('文件为空，请重新选择图片。')
  check(signal)
  const bytes = new Uint8Array(await readFile(file,signal))
  check(signal)
  // Reuse the pure header inspector, not the Canvas data layer. File names and MIME
  // labels are not evidence that an arbitrary blob is safe to pass to a decoder.
  const h = inspectCanvasImage(bytes)
  if (h.width*h.height > maxPixels || Math.max(h.width,h.height)>16384) throw new Error('图片像素超限。请将图片缩至 1200 万像素以内，最长边不超过 16384。')
  const url = URL.createObjectURL(file.slice(0, file.size, h.mime))
  const img = new Image()
  const stop = () => { img.removeAttribute('src'); URL.revokeObjectURL(url) }
  signal.addEventListener('abort', stop, { once:true })
  try {
    img.src = url
    try { await img.decode() }
    catch { check(signal); throw new Error('图片已损坏，浏览器无法读取，请重新导出。') }
    check(signal)
    const w = img.naturalWidth, height = img.naturalHeight
    if (!((w===h.width && height===h.height) || (w===h.height && height===h.width))) throw new Error('图片尺寸与文件头不符，未识别。')
    return frame(img, w, height, 1600)
  } finally {
    signal.removeEventListener('abort', stop); stop()
  }
}

/** One session owns at most one worker and one frame at a time. The caller aborts
 * the session on unmount, tab change, background, replacement, success or error. */
export function makeDecoder(signal: AbortSignal) {
  check(signal)
  const worker = new DecodeWorker()
  signal.addEventListener('abort', () => worker.terminate(), { once:true })
  return (img: ImageData) => new Promise<string|null>((resolve,reject) => {
    check(signal)
    let timer = 0
    const clean = () => {
      window.clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
      worker.onmessage = worker.onerror = worker.onmessageerror = null
    }
    const fail = (error: Error) => { clean(); reject(error) }
    const cancel = () => fail(aborted())
    signal.addEventListener('abort', cancel, { once:true })
    timer = window.setTimeout(() => fail(new Error('识别超时，请裁剪二维码或换一张清晰的图。')), 12_000)
    worker.onmessage = (e: MessageEvent<{ok:boolean;value:string|null}>) => {
      if (!e.data?.ok) return fail(new Error('识别失败，请换一张清晰的静态图片。'))
      clean(); resolve(e.data.value)
    }
    worker.onerror = worker.onmessageerror = () => fail(new Error('本地识别组件未能运行，请重试。'))
    try { worker.postMessage({ width:img.width, height:img.height, data:img.data }, [img.data.buffer]) }
    catch { fail(new Error('无法启动本地识别，请重试。')) }
  })
}
export function nextFrame(signal: AbortSignal, delay: number) {
  return new Promise<void>((resolve,reject) => {
    check(signal)
    const cancel = () => { clearTimeout(timer); reject(aborted()) }
    const timer = setTimeout(() => { signal.removeEventListener('abort',cancel); resolve() }, delay)
    signal.addEventListener('abort', cancel, {once:true})
  })
}
