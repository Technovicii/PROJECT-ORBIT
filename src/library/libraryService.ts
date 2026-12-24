import Dexie, { liveQuery, type Table } from 'dexie'
import { inspectFile } from './filePolicy'
import { catalogKey, DEFAULT_SECTIONS, normalizeTags, type LibraryEntry, type LibrarySection } from './libraryCatalog'

export { DEFAULT_SECTIONS, filterLibraryEntries, type LibraryEntry, type LibrarySection } from './libraryCatalog'

type StoredSection = LibrarySection & { nameKey: string }
type MetadataEdit = Pick<LibraryEntry, 'displayName' | 'sectionId' | 'tags'>
class CatalogInputError extends Error {}

type Original = {
  id: string
  format: 'raw-v1'
  data: Blob
}

const db = new Dexie('orbit.library')
db.version(1).stores({ entries: 'id, importedAt', originals: 'id' })
// V1 中每份资料均未分类。原位补上列表字段，升级事务不读写 originals。
db.version(2).stores({ sections: 'id, &nameKey' }).upgrade(tx =>
  tx.table<LibraryEntry, string>('entries').toCollection().modify(entry => {
    entry.displayName = entry.name
    entry.tags = []
  }),
)
const sections: Table<StoredSection, string> = db.table('sections')
const entries: Table<LibraryEntry, string> = db.table('entries')
const originals: Table<Original, string> = db.table('originals')

export function storageMessage(error: unknown) {
  if (error instanceof CatalogInputError) return error.message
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

function newId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')
}

async function importFile(file: File) {
  const { error, ...metadata } = inspectFile(file)
  if (error) throw new TypeError(error)

  // 在事务外读取独立副本，避免依赖磁盘文件或在读取期间保持事务。
  const bytes = await file.arrayBuffer()
  if (bytes.byteLength !== file.size) throw new DOMException('', 'NotReadableError')
  const data = new Blob([bytes], { type: metadata.type })
  const id = newId()
  const entry: LibraryEntry = {
    ...metadata, id, displayName: metadata.name, importedAt: Date.now(), sectionId: null, tags: [],
  }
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

function watchSections(next: (list: LibrarySection[]) => void, error: (reason: unknown) => void) {
  const subscription = liveQuery(async () => {
    const custom = await sections.orderBy('nameKey').toArray()
    return [...DEFAULT_SECTIONS, ...custom.map(({ id, name }) => ({ id, name }))]
  }).subscribe({ next, error })
  return () => subscription.unsubscribe()
}

async function createSection(input: string): Promise<LibrarySection> {
  const name = input.trim()
  const nameKey = catalogKey(name)
  if (!nameKey) throw new CatalogInputError('请输入板块名称。')
  if (['全部资料', '未分类', ...DEFAULT_SECTIONS.map(section => section.name)].some(value => catalogKey(value) === nameKey)) {
    throw new CatalogInputError('这个名称已被现有板块或视图使用。')
  }
  const section: LibrarySection = { id: newId(), name }
  // 唯一索引同时防止两个浏览器标签页创建同名板块。
  try {
    await sections.add({ ...section, nameKey })
  } catch (reason) {
    if (reason instanceof Error && reason.name === 'ConstraintError') {
      throw new CatalogInputError('已存在同名板块。')
    }
    throw reason
  }
  return section
}

async function updateMetadata(id: string, edit: MetadataEdit): Promise<void> {
  const displayName = edit.displayName.trim()
  if (!displayName) throw new CatalogInputError('请输入显示名称。')
  const { sectionId } = edit
  const tags = normalizeTags(edit.tags)
  await db.transaction('rw', entries, sections, async () => {
    if (sectionId !== null && !DEFAULT_SECTIONS.some(section => section.id === sectionId)
      && !await sections.get(sectionId)) {
      throw new CatalogInputError('板块不存在，请重新选择。')
    }
    // 仅按编号更新可编辑字段；不打开 originals，也不修改原件身份。
    if (await entries.update(id, { displayName, sectionId, tags }) === 0) {
      throw new CatalogInputError('这份资料已不存在。')
    }
  })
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

export const libraryService = { importFile, watchEntries, watchSections, createSection, updateMetadata, readOriginal, remove }
