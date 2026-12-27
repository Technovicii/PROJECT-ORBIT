// Import only the matrix encoder, not the Node renderer, CLI, or PNG implementation.
import encoder from 'qrcode/lib/core/qrcode.js'

export const sizes = [256, 512, 1024] as const
export const levels = ['L', 'M', 'Q', 'H'] as const
export type Size = typeof sizes[number]
export type Level = typeof levels[number]
export type Mode = 'text' | 'url'
export type Grid = { size: number; data: Uint8Array; reservedBit?: Uint8Array }
export type Layout = { grid: Grid; pixels: Size; scale: number; offset: number; fg: string; bg: string }
const hexc = /^#[0-9a-f]{6}$/i
const encoderUtf8 = new TextEncoder()
const maxByteCapacity = { L: 2953, M: 2331, Q: 1663, H: 1273 } as const

/** Count the bytes without allocating a second large buffer for oversize pastes. */
export function utf8Length(value: string) {
  let n = 0
  for (const ch of value) {
    const cp = ch.codePointAt(0)!
    n += cp < 128 ? 1 : cp < 2048 ? 2 : cp < 65536 ? 3 : 4
  }
  return n
}
export function webLink(raw: string): URL | null {
  // No normalization of ambiguous relative/credentialed/control-character URLs.
  if (!/^https?:\/\/[^/?#]/i.test(raw) || /[\s\\]/u.test(raw)) return null
  for (const ch of raw) if (ch.charCodeAt(0)<32 || ch.charCodeAt(0)===127) return null
  try {
    const u = new URL(raw)
    return u.hostname && !u.username && !u.password ? u : null
  } catch { return null }
}
export function encodeQr(value: string, mode: Mode, level: Level): Grid {
  if (!value.length) throw new Error('请输入要编码的内容。')
  if (mode === 'url' && !webLink(value)) throw new Error('请输入完整的 HTTP 或 HTTPS 网址，不要包含空格或登录凭据。')
  if (!levels.includes(level)) throw new Error('请选择有效的纠错级别。')
  if (utf8Length(value) > maxByteCapacity[level]) throw new Error('内容超过当前纠错级别的容量。请缩短内容，或降低纠错级别；不会截断原文。')
  // Force one UTF-8 byte segment: byte count and capacity indicator match the encoded data.
  const bytes = encoderUtf8.encode(value)
  if (new TextDecoder('utf-8', { ignoreBOM:true }).decode(bytes) !== value) throw new Error('内容含不完整的 Unicode 字符，请替换后重试。')
  return encoder.create([{ mode: 'byte', data: bytes }], { errorCorrectionLevel: level }).modules
}
export function layout(grid: Grid, pixels: Size, fg: string, bg: string): Layout {
  if (!sizes.includes(pixels) || !hexc.test(fg) || !hexc.test(bg)) throw new Error('尺寸或颜色无效。')
  const scale = Math.floor(pixels / (grid.size + 8))
  if (!scale) throw new Error('输出尺寸不足，请选择更大尺寸。')
  return { grid, pixels, scale, offset: Math.floor((pixels - grid.size * scale) / 2), fg, bg }
}
function light(hex: string) {
  if (!hexc.test(hex)) throw new Error('颜色无效。')
  const [r,g,b] = [1,3,5].map(i => {
    const c = Number.parseInt(hex.slice(i, i+2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c+0.055)/1.055) ** 2.4
  })
  return 0.2126*r + 0.7152*g + 0.0722*b
}
export function contrast(fg: string, bg: string) {
  const f = light(fg), b = light(bg)
  return { ratio: (Math.max(f,b)+0.05)/(Math.min(f,b)+0.05), inverse: f > b }
}
/** Report the weakest sampled part of the actual sRGB gradient, not just either endpoint. */
export function gradientContrast(from:string, to:string|null, bg:string) {
  const first=contrast(from,bg)
  if(!to || to===from)return first
  const end=contrast(to,bg)
  const rgb=(hex:string)=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16))
  const left=rgb(from),right=rgb(to)
  let ratio=Math.min(first.ratio,end.ratio)
  for(let i=1;i<64;i++){
    const hex='#'+left.map((n,j)=>Math.round(n+(right[j]-n)*i/64).toString(16).padStart(2,'0')).join('')
    ratio=Math.min(ratio,contrast(hex,bg).ratio)
  }
  return {ratio,inverse:first.inverse||end.inverse}
}
/** Emit horizontal runs in final output pixels. All coordinates are integers. */
export function forRuns(l: Layout, draw: (x: number, y: number, w: number, h: number) => void) {
  const { grid, scale, offset } = l
  for (let y=0; y<grid.size; y++) {
    for (let x=0; x<grid.size;) {
      if (!grid.data[y*grid.size+x]) { x++; continue }
      const x0 = x++
      while (x<grid.size && grid.data[y*grid.size+x]) x++
      draw(offset+x0*scale, offset+y*scale, (x-x0)*scale, scale)
    }
  }
}
export function pathData(l: Layout) {
  const parts: string[] = []
  forRuns(l, (x,y,w,h) => parts.push(`M${x} ${y}h${w}v${h}h-${w}z`))
  return parts.join('')
}
export function svgBlob(l: Layout) {
  // Neither raw QR content nor other arbitrary user strings enter this document.
  const { pixels:p, fg, bg } = l
  if (!hexc.test(fg) || !hexc.test(bg) || !sizes.includes(p)) throw new Error('输出参数无效。')
  return new Blob([`<svg xmlns="http://www.w3.org/2000/svg" width="${p}" height="${p}" viewBox="0 0 ${p} ${p}" shape-rendering="crispEdges"><rect width="${p}" height="${p}" fill="${bg}"/><path fill="${fg}" d="${pathData(l)}"/></svg>`], { type:'image/svg+xml' })
}
export async function pngBlob(l: Layout) {
  const c = document.createElement('canvas')
  c.width = c.height = l.pixels
  try {
    const g = c.getContext('2d')
    if (!g) throw new Error('浏览器无法创建 PNG，请选择 SVG 下载。')
    g.fillStyle = l.bg; g.fillRect(0,0,l.pixels,l.pixels); g.fillStyle = l.fg
    forRuns(l, (x,y,w,h) => g.fillRect(x,y,w,h))
    return await new Promise<Blob>((resolve,reject) => c.toBlob(b => b ? resolve(b) : reject(new Error('PNG 生成失败，请重试。')), 'image/png'))
  } finally { c.width = c.height = 1 }
}
