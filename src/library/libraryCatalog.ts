export type LogicalEntry = {
  id: string
  name: string // 原文件名；改显示名称不影响原件下载。
  displayName: string
  type: string
  size: number
  importedAt: number
  sectionId: string | null
  tags: string[]
}

// Only these logical fields may enter a V1 manifest. Storage summaries are IDB metadata.
export function logicalEntry({ id, name, displayName, type, size, importedAt, sectionId, tags }: LogicalEntry): LogicalEntry {
  return { id, name, displayName, type, size, importedAt, sectionId, tags: Array.isArray(tags) ? [...tags] : tags }
}

export type LibraryEntry = LogicalEntry & {
  // Local catalog fields only. Never serialize these into a V1/V2 backup.
  deletedAt?: number
  trashRevision?: string // Identifies this one move, even if a clock repeats a millisecond.
  payloadRevision?: string // Fresh on each new pair, including restore with a preserved logical ID.
  fingerprint?: string // Optional legacy raw-v1 fingerprint, not a v2 storage baseline.
  storage?: { codec: 'raw' | 'gzip', storedSize: number, sha256: string }
}

export type LibrarySection = { id: string, name: string }

export const DEFAULT_SECTIONS: readonly LibrarySection[] = [
  { id: 'learning', name: '学习资源' },
  { id: 'transcripts', name: '成绩单' },
  { id: 'policies', name: '学校政策与通知' },
  { id: 'activities', name: '活动证明' },
  { id: 'awards', name: '获奖证书' },
]

// 只在比较时折叠全角/半角与大小写，保留用户输入的展示形式。
export function catalogKey(text: string) {
  return text.normalize('NFKC').trim().toLowerCase()
}

export function normalizeTags(input: readonly string[]): string[] {
  const seen = new Set<string>()
  return input.map(tag => tag.trim()).filter(tag => {
    const key = catalogKey(tag)
    if (!key || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

// undefined 表示全部；null 精确匹配未分类；其余值精确匹配一个板块。
export function filterLibraryEntries(
  entries: readonly LibraryEntry[], scope: string | null | undefined, query: string,
): LibraryEntry[] {
  const needle = catalogKey(query)
  return entries.filter(entry => entry.deletedAt === undefined && (scope === undefined || entry.sectionId === scope)
    && (!needle || [entry.displayName, entry.name, ...entry.tags].some(value => catalogKey(value).includes(needle))))
}
