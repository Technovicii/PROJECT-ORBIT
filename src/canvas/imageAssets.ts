import { inspectCanvasImage, maxCanvasImageBytes, maxCanvasImagePixels, type CanvasImageMime } from './imageHeader.ts'

export type PreparedImage = { blob: Blob; preview: Blob; mime: CanvasImageMime; width: number; height: number; bytes: number }
const previewMax = 512
function checkAbort(signal?: AbortSignal) { if (signal?.aborted) throw new DOMException('图片导入已取消。', 'AbortError') }
const badDecode = () => new Error('浏览器无法完整解码这张图片，原画布未改动。')
/** Upload-free image decoding. The original remains an independent Blob; only
 * the small thumbnail is rendered to a canvas. */
export async function prepareCanvasImage(file: Blob, signal?: AbortSignal, expected?: {mime:CanvasImageMime;width:number;height:number}): Promise<PreparedImage> {
  checkAbort(signal)
  if (!file.size || file.size > maxCanvasImageBytes) throw new Error('图片必须非空且不超过 20 MiB。')
  const header = inspectCanvasImage(new Uint8Array(await file.arrayBuffer()))
  checkAbort(signal)
  // Do not start native decoding against a forged smaller manifest pixel budget.
  if(expected&&(expected.mime!==header.mime||!((expected.width===header.width&&expected.height===header.height)||
      (expected.width===header.height&&expected.height===header.width))))throw new Error('图片类型或像素与工程清单不一致。')
  // MIME follows the actual file bytes, not a misleading extension or paste descriptor.
  const blob = file.slice(0, file.size, header.mime)
  let bitmap: ImageBitmap | undefined, img: HTMLImageElement | undefined, url: string | undefined
  try {
    if (typeof createImageBitmap === 'function') {
      try { bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' }) }
      catch { checkAbort(signal) }
    }
    if (!bitmap) {
      // Some platforms lack ImageBitmap/options support. Native img decoding
      // also applies EXIF orientation; never give it an external URL.
      url = URL.createObjectURL(blob)
      img = new Image()
      img.src = url
      await img.decode().catch(() => { throw badDecode() })
    }
    checkAbort(signal)
    const width = bitmap?.width ?? img?.naturalWidth ?? 0, height = bitmap?.height ?? img?.naturalHeight ?? 0
    if (!width || !height || width * height > maxCanvasImagePixels ||
        !((width === header.width && height === header.height) || (width === header.height && height === header.width)))
      throw badDecode()
    const ratio = Math.min(1, previewMax / Math.max(width, height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(width * ratio)); canvas.height = Math.max(1, Math.round(height * ratio))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('浏览器无法生成图片预览，请重试。')
    ctx.drawImage(bitmap ?? img!, 0, 0, canvas.width, canvas.height)
    const preview = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(b => b && b.size ? resolve(b) : reject(new Error('生成图片预览失败，请重试。')), 'image/webp', .86))
    checkAbort(signal)
    return { blob, preview, mime: header.mime, width, height, bytes: blob.size }
  } finally {
    bitmap?.close()
    if (img) img.removeAttribute('src')
    if (url) URL.revokeObjectURL(url)
  }
}

export function imageSizeForView(width: number, height: number, viewport: { width: number; height: number }, scale: number) {
  if (![width,height,viewport.width,viewport.height,scale].every(n => Number.isFinite(n) && n > 0))
    throw new Error('画布视口或图片尺寸无效。')
  // World size that stays within the currently visible screen, maintaining ratio.
  const maxW = Math.max(1, viewport.width * .65) / scale, maxH = Math.max(1, viewport.height * .65) / scale
  const ratio = Math.min(1, maxW / width, maxH / height, 100_000 / Math.max(width,height))
  return { width: width * ratio, height: height * ratio }
}

/** Never follow URI list / HTML clipboard payloads. File-only extraction, including
 * images with absent MIME metadata (the real signature is validated later). */
export function localImageFiles(transfer: DataTransfer): File[] {
  const files = Array.from(transfer.files)
  if (files.length) return files
  return Array.from(transfer.items).flatMap(item => {
    if (item.kind !== 'file') return []
    const file = item.getAsFile(); return file ? [file] : []
  })
}
