// Only bundled tool definitions are accepted. No remote registry or script loader.
export interface ToolInfo {
  id: string; name: string; category: string; keywords: readonly string[]
  description: string; order: number; tabs: readonly { id: string; name: string }[]
}

export function orderedCatalog<T extends ToolInfo>(entries: readonly T[]) {
  const ids = new Set<string>()
  for (const tool of entries) {
    if (ids.has(tool.id) || !tool.id || !tool.tabs.length ||
        new Set(tool.tabs.map(tab => tab.id)).size !== tool.tabs.length) {
      throw new Error('工具注册信息重复或不完整')
    }
    ids.add(tool.id)
  }
  return [...entries].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
}
export const findTool = <T extends ToolInfo>(entries: readonly T[], id: string) =>
  entries.find(tool => tool.id === id)
const normalize = (s: string) => s.normalize('NFKC').toLowerCase()
export function searchTools<T extends ToolInfo>(entries: readonly T[], query: string) {
  const words = normalize(query.trim()).split(/\s+/u)
  return entries.filter(tool => {
    const value = normalize([tool.id, tool.name, tool.category, tool.description, ...tool.keywords,
      ...tool.tabs.map(tab => tab.name)].join(' '))
    return words.every(word => value.includes(word))
  })
}

export type AngleMode = 'DEG' | 'RAD'
export interface LabPreferences { version: 1; favorites: string[]; recent: string[]; angleMode: AngleMode }
export const preferencesKey = 'orbit.laboratory.preferences.v1'
export function sanitizePreferences(candidate: unknown, ids: readonly string[]): LabPreferences {
  const empty: LabPreferences = {version: 1, favorites: [], recent: [], angleMode: 'DEG'}
  if (!candidate || typeof candidate !== 'object' || !('version' in candidate) || candidate.version !== 1) return empty
  const pick = (value: unknown, limit: number) => Array.isArray(value)
    ? [...new Set<string>(value.filter((id): id is string => typeof id === 'string' && ids.includes(id)))].slice(0, limit) : []
  return {version: 1, favorites: pick('favorites' in candidate && candidate.favorites, ids.length),
    recent: pick('recent' in candidate && candidate.recent, 6),
    angleMode: 'angleMode' in candidate && candidate.angleMode === 'RAD' ? 'RAD' : 'DEG'}
}
export function readPreferences(ids: readonly string[]) {
  try {
    const stored = localStorage.getItem(preferencesKey)
    return sanitizePreferences(stored && stored.length <= 8192 ? JSON.parse(stored) : null, ids)
  }
  catch { return sanitizePreferences(null, ids) }
}
export function writePreferences(value: LabPreferences, ids: readonly string[]) {
  try { localStorage.setItem(preferencesKey, JSON.stringify(sanitizePreferences(value, ids))) }
  catch { /* All tools still work in memory when browser storage is unavailable. */ }
}
