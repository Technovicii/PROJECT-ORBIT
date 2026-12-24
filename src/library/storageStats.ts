// A catalog-only view: no original Blob, IndexedDB connection, or codec is needed here.
import type { LibraryEntry } from './libraryCatalog'
import { acceptedMimeForExtension, maxFileMiB } from './filePolicy'

const bytes = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
export const validDeletedAt = (v: unknown): v is number => bytes(v) && v <= 8_640_000_000_000_000
export const validFingerprint = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/u.test(v)

// A missing storage summary is the known V1 raw representation. Never manufacture a codec
// or count broken V2 metadata as zero in either side of the savings calculation.
export function measureEntry(entry: LibraryEntry) {
  const { size, storage } = entry
  if (!bytes(size) || size > maxFileMiB * 1024 ** 2 || (entry.deletedAt !== undefined && !validDeletedAt(entry.deletedAt))) return null
  if (storage === undefined) {
    if (entry.payloadRevision !== undefined || (entry.fingerprint !== undefined && !validFingerprint(entry.fingerprint))) return null
    return { storedBytes: size, savedBytes: 0, estimated: true }
  }
  if (!storage || !validFingerprint(storage.sha256) || !bytes(storage.storedSize)
    || (storage.codec !== 'raw' && storage.codec !== 'gzip')
    || (size > 0 && storage.storedSize === 0) || storage.storedSize > size
    || (storage.codec === 'raw' && size !== storage.storedSize)) return null
  return { storedBytes: storage.storedSize, savedBytes: size - storage.storedSize, estimated: false }
}

function typeLabel(entry: LibraryEntry) {
  const ext = typeof entry.name === 'string' ? /\.([a-z\d]+)$/iu.exec(entry.name)?.[1].toLowerCase() ?? '' : ''
  if (typeof entry.type !== 'string' || !acceptedMimeForExtension(ext, entry.type)) return '其他'
  if (ext === 'zip') return '压缩包'
  if (ext === 'pdf') return 'PDF'
  if (['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx'].includes(ext)) return '办公文档'
  if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'avif', 'heic'].includes(ext)) return '图片'
  if (['wav', 'mp3', 'mp4', 'webm'].includes(ext)) return '音视频'
  return '文本与代码'
}

export function summarizeStorage(entries: readonly LibraryEntry[]) {
  let activeCount = 0, trashCount = 0, activeOriginalBytes = 0, activeStoredBytes = 0, trashStoredBytes = 0
  let estimatedCount = 0, unverifiedCount = 0, unfingerprintedCount = 0
  const largest: { entry: LibraryEntry, storedBytes: number, savedBytes: number }[] = []
  const typeBytes = new Map<string, number>(), groups = new Map<string, LibraryEntry[]>()
  for (const entry of entries) {
    const trash = entry.deletedAt !== undefined
    if (trash) trashCount++
    else activeCount++
    const m = measureEntry(entry)
    if (!m || !Number.isSafeInteger(activeStoredBytes + trashStoredBytes + m.storedBytes)
      || (!trash && !Number.isSafeInteger(activeOriginalBytes + entry.size))) { unverifiedCount++; continue }
    if (m.estimated) {
      estimatedCount++
      if (!validFingerprint(entry.fingerprint)) unfingerprintedCount++
    }
    const hash = entry.storage?.sha256 ?? entry.fingerprint
    if (validFingerprint(hash)) {
      const key = entry.size + ':' + hash
      const group = groups.get(key)
      if (group) group.push(entry)
      else groups.set(key, [entry])
    }
    if (trash) { trashStoredBytes += m.storedBytes; continue }
    activeOriginalBytes += entry.size
    activeStoredBytes += m.storedBytes
    largest.push({ entry, storedBytes: m.storedBytes, savedBytes: m.savedBytes })
    const label = typeLabel(entry)
    typeBytes.set(label, (typeBytes.get(label) ?? 0) + m.storedBytes)
  }
  const savedBytes = activeOriginalBytes - activeStoredBytes
  return { activeCount, trashCount, activeOriginalBytes, activeStoredBytes, trashStoredBytes,
    totalStoredBytes: activeStoredBytes + trashStoredBytes, savedBytes,
    savedPercent: activeOriginalBytes ? 100 * savedBytes / activeOriginalBytes : null,
    estimatedCount, unverifiedCount, unfingerprintedCount,
    largest: largest.sort((a, b) => b.storedBytes - a.storedBytes || a.entry.id.localeCompare(b.entry.id)),
    types: [...typeBytes].map(([label, value]) => ({ label, bytes: value })).sort((a, b) => b.bytes - a.bytes),
    duplicateGroups: [...groups.values()].filter(group => group.length > 1),
  }
}

export function formatStorageBytes(n: number) {
  if (!bytes(n)) return '—'
  if (n < 1024) return n + ' B'
  const i = n < 1024 ** 2 ? 1 : n < 1024 ** 3 ? 2 : 3
  return (n / 1024 ** i).toFixed(1) + ' ' + ['', 'KiB', 'MiB', 'GiB'][i]
}

export const QUOTA_THRESHOLDS = { warning: 80, critical: 95 } as const
export type QuotaSample = {
  usage: number, quota: number, remaining: number, percent: number, sampledAt: number,
  level: 'normal' | 'warning' | 'critical',
}
export async function sampleQuota(estimate?: () => Promise<StorageEstimate>, now = Date.now): Promise<QuotaSample | null> {
  try {
    const data = estimate ? await estimate() : await globalThis.navigator?.storage?.estimate?.()
    if (!data || !bytes(data.usage) || !bytes(data.quota) || !data.quota) return null
    const { usage, quota } = data, percent = usage / quota * 100
    return { usage, quota, remaining: Math.max(0, quota - usage), percent, sampledAt: now(),
      level: percent >= QUOTA_THRESHOLDS.critical ? 'critical' : percent >= QUOTA_THRESHOLDS.warning ? 'warning' : 'normal' }
  } catch { return null }
}
