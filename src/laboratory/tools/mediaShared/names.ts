import { MEDIA_LIMITS } from './limits.ts'

const encoder = new TextEncoder()
const key = (s: string) => s.normalize('NFKC').toUpperCase()
const illegal = new Set('<>:"/\\|?*')
// Preserve file extensions and UTF-8 boundaries (including astral characters).
function shorten(s: string, budget: number) {
  let str = '', n = 0
  for (const c of s) {
    const size = encoder.encode(c).length
    if (n + size > budget) break
    str += c; n += size
  }
  return str
}

function parts(name: string): [string, string] {
  const dot = name.lastIndexOf('.')
  return dot > 0 && /^\.[a-z\d]{1,12}$/i.test(name.substring(dot)) ?
    [name.substring(0, dot), name.substring(dot)] : [name, '']
}

function withSuffix(name: string, suffix: string) {
  const [stem, ext] = parts(name)
  const trimmed = shorten(stem, MEDIA_LIMITS.nameBytes - encoder.encode(suffix + ext).length).replace(/[.\s]+$/u,'')
  return (trimmed || '结果') + suffix + ext
}

/** A single safe component, never a path, on Windows, ZIP readers and mobile. */
export function safeOutputName(input: string): string {
  const leaf = input.normalize('NFKC').split(/[\\/]/u).at(-1) || ''
  let name = Array.from(leaf, c => {
    const u = c.codePointAt(0)!
    return illegal.has(c) || u < 32 || (u >= 0x7f && u <= 0x9f) || u === 0x061c ||
      (u >= 0x200b && u <= 0x200f) || (u >= 0x202a && u <= 0x202e) ||
      (u >= 0x2066 && u <= 0x2069) || u === 0xfeff ? '_' : c
  }).join('').replace(/^[.\s]+|[.\s]+$/gu, '')
  if (/^(?:con|nul|prn|aux|clock\$|conin\$|conout\$|com[1-9]|lpt[1-9])\s*(?:\.|$)/iu.test(key(name))) name = '_' + name
  return withSuffix(name, '')
}

export function conflictsWithSource(name: string, sources: readonly string[]): boolean {
  const wanted = key(safeOutputName(name))
  return sources.some(source => key(safeOutputName(source)) === wanted)
}

/** Number collisions in input order; preview and saved names use this same function. */
export function uniqueOutputNames(names: readonly string[], sourceNames: readonly string[] = []): string[] {
  const used = new Set(sourceNames.map(s => key(safeOutputName(s))))
  const next = new Map<string,number>()
  return names.map(raw => {
    const base = safeOutputName(raw)
    const k = key(base)
    let current = base, n = next.get(k) ?? 2
    while (used.has(key(current))) current = withSuffix(base, ' (' + (n++) + ')')
    next.set(k,n)
    used.add(key(current))
    return current
  })
}
