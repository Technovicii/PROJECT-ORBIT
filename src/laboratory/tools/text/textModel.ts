export const TEXT_LIMIT = 131_072, FILE_LIMIT = 524_288
export const FILE_LIMIT_NOTE = '每份输入最多 131072 个 UTF-16 码元；UTF-8 文件最多 512 KiB。'
export function checkText(s: string) {
  if (s.length > TEXT_LIMIT) throw new Error('内容过长，请分段处理（最多 131072 个 UTF-16 码元）。')
}
export async function readTextFile(file: File): Promise<string> {
  if (file.size > FILE_LIMIT) throw new Error('文件超过 512 KiB，请分段导入。')
  let s: string
  try { s = new TextDecoder('utf-8', {fatal:true}).decode(await file.arrayBuffer()) }
  catch { throw new Error('无法读取 UTF-8，请将文件另存为 UTF-8 后重试。') }
  checkText(s)
  return s
}

const graphemes = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh', {granularity:'grapheme'}) : null
export function textStats(s: string) {
  checkText(s)
  let characters = 0, withoutSpace = 0
  if (graphemes) {
    for (const {segment} of graphemes.segment(s)) { ++characters; if (!/^\s+$/u.test(segment)) ++withoutSpace }
  } else {
    for (const point of s) { ++characters; if (!/\s/u.test(point)) ++withoutSpace }
  }
  return { characters, withoutSpace, han:(s.match(/\p{Script=Han}/gu) ?? []).length,
    words:(s.match(/[A-Za-z]+(?:['’][A-Za-z]+)*/g) ?? []).length,
    lines:s ? 1 + (s.match(/\r\n|[\r\n]/g) ?? []).length : 0, bytes:new TextEncoder().encode(s).length,
    counting:graphemes ? '按可见字素计数，组合 emoji 算一个；CRLF 是一个换行。' : '此浏览器按 Unicode 码点计数；组合 emoji 可能算多个。' }
}

export const cleanActions = { trim:'去除每行首尾空白', blank:'删除空行', unique:'逐行去重（保留首次）', upper:'英文转大写', lower:'英文转小写', sort:'按行排序', lf:'统一换行为 LF', crlf:'统一换行为 CRLF' } as const
export type CleanAction = keyof typeof cleanActions
export function cleanText(s: string, action: CleanAction): string {
  checkText(s)
  if (action === 'upper') return s.replace(/[a-z]/g, c => c.toUpperCase())
  if (action === 'lower') return s.replace(/[A-Z]/g, c => c.toLowerCase())
  if (action === 'lf' || action === 'crlf') return s.replace(/\r\n|[\r\n]/g, action === 'lf' ? '\n' : '\r\n')
  if (action === 'trim') return s.replace(/[^\r\n]+/g, line => line.trim())
  // Restructuring line operations use the first separator and preserve an existing final newline.
  const separator = s.match(/\r\n|[\r\n]/)?.[0] ?? '\n', finalNewline = /[\r\n]$/.test(s)
  let lines = s.split(/\r\n|[\r\n]/)
  if (finalNewline) lines.pop()
  if (action === 'sort') lines.sort()
  if (action === 'unique') lines = [...new Set(lines)]
  if (action === 'blank') lines = lines.filter(line => line.trim() !== '')
  return lines.join(separator) + (lines.length && finalNewline ? separator : '')
}
