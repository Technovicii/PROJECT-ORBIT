import { acceptedMimeForExtension } from '../filePolicy'
import { ZIP_LIMITS } from './zipLimits'

/** Bounds apply only to a read-only preview; import, download and backup keep their own contracts. */
const MiB = 1024 ** 2
export const PREVIEW_LIMITS = {
  text: 2 * MiB, json: MiB, markdown: 256 * 1024, pdf: 24 * MiB, image: 24 * MiB,
  audio: 64 * MiB, video: 64 * MiB, zip: ZIP_LIMITS.archiveBytes, unknown: 0,
  imagePixels: 16_000_000, imageSide: 16384, imageHeader: 256 * 1024,
  canvasPixels: 4_000_000, pdfPages: 1000, markdownNodes: 2400,
} as const
export type PreviewKind = 'image' | 'text' | 'json' | 'markdown' | 'pdf' | 'audio' | 'video' | 'zip' | 'unknown'
const extensions: Record<string, [PreviewKind, string[]]> = {
  jpg: ['image',['image/jpeg']], jpeg:['image',['image/jpeg']], png:['image',['image/png']], webp:['image',['image/webp']],
  pdf:['pdf',['application/pdf']], md:['markdown',['text/markdown','text/plain','text/x-markdown']], markdown:['markdown',['text/markdown','text/plain']],
  json:['json',['application/json','text/json','text/plain']], zip:['zip',['application/zip','application/x-zip-compressed']],
  wav:['audio',['audio/wav','audio/wave','audio/x-wav','audio/vnd.wave']], mp3:['audio',['audio/mpeg','audio/mp3']],
  mp4:['video',['video/mp4']], webm:['video',['video/webm']],
}
const sourceExt = new Set('txt log csv py js mjs cjs ts tsx jsx c cpp cc h hpp cs java go rs sh bash rb kt css html htm xml svg yaml yml toml ini sql swift vue jsonc'.split(' '))
export function extension(name: string) { return /\.([a-z\d]+)$/i.exec(name)?.[1].toLowerCase() ?? '' }
export function previewKind(name: string, mime = ''): PreviewKind {
  const ext = extension(name), type = mime.split(';')[0].trim().toLowerCase()
  const any = !type || type === 'application/octet-stream'
  if (Object.hasOwn(extensions, ext)) {
    const [kind, allowed] = extensions[ext]
    return any || allowed.includes(type) ? kind : 'unknown'
  }
  // A ZIP member outside the import list is text-only and must declare no type or plain text.
  if (sourceExt.has(ext) && (acceptedMimeForExtension(ext,type) || (!acceptedMimeForExtension(ext,'') && (any || type==='text/plain')))) return 'text'
  return 'unknown'
}
export function previewByteLimit(kind: PreviewKind) { return PREVIEW_LIMITS[kind] }
export function displayMime(name: string) { const e=extension(name);return Object.hasOwn(extensions,e)?extensions[e][1][0]:'text/plain' }
export function byteGuard(blob: Blob, kind: PreviewKind) {
  if (!blob.size) throw Error('文件为空，没有可预览的内容。')
  if (blob.size > previewByteLimit(kind)) throw Error('超过此格式的预览大小限制，请下载原件查看。')
}
