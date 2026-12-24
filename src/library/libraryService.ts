import Dexie, { liveQuery, type Table } from 'dexie'
import { inspectFile } from './filePolicy'

export type LibraryEntry = {
  id: string
  name: string
  type: string
  size: number
  importedAt: number
  sectionId: string | null
}

type Original = {
  id: string
  format: 'raw-v1'
  data: Blob
}

const db = new Dexie('orbit.library')
db.version(1).stores({ entries: 'id, importedAt', originals: 'id' })
const entries: Table<LibraryEntry, string> = db.table('entries')
const originals: Table<Original, string> = db.table('originals')

export function storageMessage(error: unknown) {
  switch (error instanceof Error ? error.name : '') {
    case 'QuotaExceededError':
      return '本地空间不足，请释放空间后重试。'
    case 'NotReadableError':
    case 'NotFoundError':
      return '无法读取文件，请检查文件后重新选择。'
    case 'SecurityError':
    case 'MissingAPIError':
      return '浏览器未开放本地存储，请检查站点权限。'
    default:
      return '本地存储操作失败，请重试。'
  }
}

async function importFile(file: File) {
  const { error, ...metadata } = inspectFile(file)
  if (error) throw new TypeError(error)

  // 在事务外读取独立副本，避免依赖磁盘文件或在读取期间保持事务。
  const bytes = await file.arrayBuffer()
  if (bytes.byteLength !== file.size) throw new DOMException('', 'NotReadableError')
  const data = new Blob([bytes], { type: metadata.type })
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')
  const entry: LibraryEntry = { ...metadata, id, importedAt: Date.now(), sectionId: null }
  await db.transaction('rw', entries, originals, async () => {
    await entries.add(entry)
    await originals.add({ id, format: 'raw-v1', data })
  })
  return entry
}

function watchEntries(next: (files: LibraryEntry[]) => void, error: (reason: unknown) => void) {
  const subscription = liveQuery(() => entries.orderBy('importedAt').reverse().toArray())
    .subscribe({ next, error })
  return () => subscription.unsubscribe()
}

async function readOriginal(entry: LibraryEntry) {
  const original = await originals.get(entry.id)
  if (original?.format !== 'raw-v1' || !(original.data instanceof Blob) || original.data.size !== entry.size) {
    throw new DOMException('', 'NotReadableError')
  }
  return original.data
}

async function remove(id: string) {
  await db.transaction('rw', entries, originals, async () => {
    await entries.delete(id)
    await originals.delete(id)
  })
}

export const libraryService = { importFile, watchEntries, readOriginal, remove }
