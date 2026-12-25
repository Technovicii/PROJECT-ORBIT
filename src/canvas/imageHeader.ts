/** Header-only format and size validation. Never invoke an image decoder until
 * the actual container, dimensions, and animation status have been checked. */
export const maxCanvasImageBytes = 20 * 1024 ** 2
export const maxCanvasImagePixels = 32_000_000
export type CanvasImageMime = 'image/png' | 'image/jpeg' | 'image/webp'
export type ImageHeader = { mime: CanvasImageMime; width: number; height: number }

const bad = () => new Error('图片文件已损坏或格式不受支持。请使用静态 PNG、JPEG 或 WebP。')
const animated = () => new Error('暂不支持动画图片，请先转换为静态 PNG、JPEG 或 WebP。')
const dimensions = (mime: CanvasImageMime, width: number, height: number): ImageHeader => {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) throw bad()
  if (width * height > maxCanvasImagePixels) throw new Error('图片超过 3200 万像素限制，未解码。请先缩小图片。')
  return { mime, width, height }
}
const str = (b: Uint8Array, p: number, n: number) => String.fromCharCode(...b.subarray(p, p + n))
const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  let c = i
  for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
function pngCrc(b: Uint8Array, start: number, end: number) {
  let c = 0xffffffff
  for (let i = start; i < end; i++) c = crcTable[(c ^ b[i]) & 255] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function png(b: Uint8Array, d: DataView) {
  let at = 8, header: ImageHeader | undefined, hasData = false
  while (at + 12 <= b.length) {
    const len = d.getUint32(at), type = str(b, at + 4, 4), end = at + 8 + len
    if (end + 4 > b.length || !/^[A-Za-z]{4}$/.test(type)) throw bad()
    if (type === 'acTL' || type === 'fcTL' || type === 'fdAT') throw animated()
    if (at === 8) {
      if (type !== 'IHDR' || len !== 13) throw bad()
      // Reject huge headers even before scanning data or CRC.
      header = dimensions('image/png', d.getUint32(at + 8), d.getUint32(at + 12))
    } else if (type === 'IHDR') throw bad()
    if (pngCrc(b, at + 4, end) !== d.getUint32(end)) throw bad()
    if (type === 'IDAT') hasData = true
    if (type === 'IEND') {
      if (!header || !hasData || len !== 0 || end + 4 !== b.length) throw bad()
      return header
    }
    at = end + 4
  }
  throw bad()
}

function jpeg(b: Uint8Array, d: DataView) {
  let at = 2, header: ImageHeader | undefined, inScan = false, seenScan = false
  while (at < b.length) {
    if (inScan) {
      // Skip entropy-coded bytes; FF00 is escaped data, RST markers stay in scan.
      if (b[at++] !== 0xff) continue
      while (at < b.length && b[at] === 0xff) at++
      if (at >= b.length) throw bad()
      const code = b[at]
      if (code === 0 || (code >= 0xd0 && code <= 0xd7)) { at++; continue }
      at--; inScan = false
    }
    if (b[at++] !== 0xff) throw bad()
    while (at < b.length && b[at] === 0xff) at++
    if (at >= b.length) throw bad()
    const code = b[at++]
    if (code === 0xd9) {
      if (!header || !seenScan) throw bad()
      return header
    }
    if (code === 0xd8 || code === 0 || (code >= 0xd0 && code <= 0xd7)) throw bad()
    if (code === 0x01) continue
    if (at + 2 > b.length) throw bad()
    const len = d.getUint16(at)
    if (len < 2 || at + len > b.length) throw bad()
    // SOF excludes DHT (C4), JPG (C8), DAC (CC); both baseline/progressive.
    if (code >= 0xc0 && code <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(code)) {
      if (len < 8 || header) throw bad()
      header = dimensions('image/jpeg', d.getUint16(at + 5), d.getUint16(at + 3))
    }
    if (code === 0xda) { if (!header || len < 6) throw bad(); seenScan = true; inScan = true }
    at += len
  }
  throw bad()
}

function webp(b: Uint8Array, d: DataView) {
  if (b.length < 20 || d.getUint32(4, true) + 8 !== b.length) throw bad()
  let at = 12, ext: ImageHeader | undefined, image: ImageHeader | undefined
  while (at + 8 <= b.length) {
    const type = str(b, at, 4), len = d.getUint32(at + 4, true), p = at + 8, end = p + len
    if (end + (len & 1) > b.length) throw bad()
    if (type === 'ANIM' || type === 'ANMF') throw animated()
    if (type === 'VP8X') {
      if (at !== 12 || len !== 10 || ext) throw bad()
      if (b[p] & 2) throw animated()
      const n24 = (i: number) => b[i] + (b[i + 1] << 8) + (b[i + 2] << 16)
      ext = dimensions('image/webp', 1 + n24(p + 4), 1 + n24(p + 7))
    } else if (type === 'VP8 ') {
      if (image || len < 10 || (b[p] & 1) || b[p + 3] !== 0x9d || b[p + 4] !== 0x01 || b[p + 5] !== 0x2a) throw bad()
      image = dimensions('image/webp', d.getUint16(p + 6, true) & 0x3fff, d.getUint16(p + 8, true) & 0x3fff)
    } else if (type === 'VP8L') {
      if (image || len < 5 || b[p] !== 0x2f) throw bad()
      const bits = d.getUint32(p + 1, true)
      if (bits >>> 29) throw bad()
      image = dimensions('image/webp', (bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1)
    }
    at = end + (len & 1)
  }
  if (at !== b.length || !image || (ext && (ext.width !== image.width || ext.height !== image.height))) throw bad()
  return ext ?? image
}

export function inspectCanvasImage(bytes: Uint8Array): ImageHeader {
  if (!bytes.length || bytes.length > maxCanvasImageBytes) throw new Error('图片必须非空且不超过 20 MiB。')
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length >= 8 && [137,80,78,71,13,10,26,10].every((v,i) => bytes[i] === v)) return png(bytes, d)
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return jpeg(bytes, d)
  if (bytes.length >= 12 && str(bytes,0,4) === 'RIFF' && str(bytes,8,4) === 'WEBP') return webp(bytes, d)
  throw bad()
}
