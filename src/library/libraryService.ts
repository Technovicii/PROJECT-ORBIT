import Dexie, { liveQuery, type Table } from 'dexie'
import { inspectFile } from './filePolicy'
import { BACKUP_LIMITS, checkBackupAbort, type BackupOptions, type LibraryBackupData } from './backupTypes'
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

const reservedNames = new Set(['全部资料', '未分类', ...DEFAULT_SECTIONS.map(section => section.name)].map(catalogKey))

async function createSection(input: string): Promise<LibrarySection> {
  const name = input.trim()
  const nameKey = catalogKey(name)
  if (!nameKey) throw new CatalogInputError('请输入板块名称。')
  if (reservedNames.has(nameKey)) {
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

async function backupTransaction<T>(mode: 'r' | 'rw', signal: AbortSignal | undefined, operation: () => Promise<T>) {
  checkBackupAbort(signal)
  let abort: (() => void) | undefined
  try {
    return await db.transaction(mode, sections, entries, originals, async tx => {
      checkBackupAbort(signal)
      abort = () => {
        // 在最后一个请求与事务完成事件之间仍可取消。若浏览器已经开始提交，以完成事件为准。
        try { tx.idbtrans.abort() } catch (error) {
          if (!(error instanceof DOMException && error.name === 'InvalidStateError')) throw error
        }
      }
      signal?.addEventListener('abort', abort, { once: true })
      return await operation()
    })
  } finally {
    if (abort) signal?.removeEventListener('abort', abort)
  }
}

function invalidCatalog(): never {
  throw new CatalogInputError('资料目录或原件不完整，操作已停止。')
}

function checkCount(fileCount: number, sectionCount: number) {
  if (fileCount > BACKUP_LIMITS.files || sectionCount > BACKUP_LIMITS.sections) {
    throw new CatalogInputError('资料或自定义板块数量超过备份上限。')
  }
}

function addFileSize(totalBytes: number, size: number) {
  if (!Number.isSafeInteger(size) || size < 1) invalidCatalog()
  if (size > BACKUP_LIMITS.fileBytes || totalBytes + size > BACKUP_LIMITS.totalBytes) {
    throw new CatalogInputError('原件大小超过单文件或总备份容量上限。')
  }
  return totalBytes + size
}

// 浏览器交给服务的是不可变 Blob；不在事务中解压、读取 ArrayBuffer 或计算摘要。
async function backupSnapshot(options: BackupOptions = {}): Promise<LibraryBackupData> {
  return backupTransaction('r', options.signal, async () => {
    const [fileCount, sectionCount, originalCount] = await Promise.all([entries.count(), sections.count(), originals.count()])
    checkCount(fileCount, sectionCount)
    if (originalCount !== fileCount) invalidCatalog()

    const snapshot: LibraryBackupData = { sections: [], files: [] }
    const sectionIds = new Set(DEFAULT_SECTIONS.map(section => section.id))
    let metadataChars = 0, totalBytes = 0
    const boundMetadata = (length: number) => {
      // 字符数只是 JSON 字节数的保守下界；编码器还会检查实际 UTF-8 清单大小。
      metadataChars += length
      if (metadataChars > BACKUP_LIMITS.manifestBytes) throw new CatalogInputError('资料清单超过备份大小上限。')
    }
    await sections.toCollection().each(({ id, name, nameKey }) => {
      checkBackupAbort(options.signal)
      if (typeof name !== 'string' || typeof id !== 'string') invalidCatalog()
      boundMetadata(name.length + id.length)
      if (sectionIds.has(id) || catalogKey(name) !== nameKey || reservedNames.has(nameKey)) invalidCatalog()
      sectionIds.add(id)
      snapshot.sections.push({ id, name }) // 包括没有资料引用的自定义板块。
    })
    const metadata: LibraryEntry[] = []
    await entries.toCollection().each(entry => {
      checkBackupAbort(options.signal)
      if (entry.sectionId !== null && !sectionIds.has(entry.sectionId)) invalidCatalog()
      totalBytes = addFileSize(totalBytes, entry.size)
      if (typeof entry.name !== 'string' || typeof entry.displayName !== 'string'
        || typeof entry.type !== 'string' || !Array.isArray(entry.tags)) invalidCatalog()
      boundMetadata(entry.name.length + entry.displayName.length + entry.type.length + entry.tags.length)
      for (const tag of entry.tags) {
        if (typeof tag !== 'string') invalidCatalog()
        boundMetadata(tag.length)
      }
      metadata.push(entry)
    })
    for (const entry of metadata) {
      checkBackupAbort(options.signal)
      snapshot.files.push({ entry, data: await readOriginal(entry) })
      options.onProgress?.('读取原件', snapshot.files.length, fileCount)
    }
    checkBackupAbort(options.signal)
    return snapshot
  })
}

// 只能在同时涵盖三张表的事务中判断空库；内置板块不存入 sections 表。
async function checkRestoreTarget() {
  const counts = await Promise.all([entries.count(), originals.count(), sections.count()])
  if (counts.some(count => count !== 0)) {
    throw new CatalogInputError('仅支持恢复到空资料库：目标已有资料、原件或自定义板块，未覆盖任何内容。')
  }
}
function requireEmptyForRestore() {
  return db.transaction('r', sections, entries, originals, checkRestoreTarget)
}

async function restoreBackup(snapshot: LibraryBackupData, options: BackupOptions = {}) {
  // 调用方传入已通过格式、哈希、大小预检且用户已确认的备份。复制可变元数据，不复制原件字节。
  checkBackupAbort(options.signal)
  checkCount(snapshot.files.length, snapshot.sections.length)
  const sectionIds = new Set(DEFAULT_SECTIONS.map(section => section.id))
  const custom = snapshot.sections.map(({ id, name }) => {
    const nameKey = catalogKey(name)
    if (!nameKey || reservedNames.has(nameKey) || sectionIds.has(id)) invalidCatalog()
    sectionIds.add(id)
    return { id, name, nameKey }
  })
  let totalBytes = 0
  const files = snapshot.files.map(({ entry, data }) => {
    if (entry.sectionId !== null && !sectionIds.has(entry.sectionId)) invalidCatalog()
    if (!(data instanceof Blob) || data.size !== entry.size) invalidCatalog()
    totalBytes = addFileSize(totalBytes, data.size)
    return { entry: { ...entry, tags: [...entry.tags] }, data: data.slice(0, data.size, entry.type) }
  })

  return backupTransaction('rw', options.signal, async () => {
    await checkRestoreTarget() // 再次判断，并与随后的所有写入共享同一个跨表写事务。
    for (const section of custom) {
      checkBackupAbort(options.signal)
      await sections.add(section)
    }
    let done = 0
    for (const { entry, data } of files) {
      checkBackupAbort(options.signal)
      await entries.add(entry)
      await originals.add({ id: entry.id, format: 'raw-v1', data })
      options.onProgress?.('写入资料', ++done, files.length)
    }
    checkBackupAbort(options.signal)
  }) // 只在数据库确认提交后兑现；不要在此再次根据 signal 将成功改判为取消。
}

export const libraryService = {
  importFile, watchEntries, watchSections, createSection, updateMetadata, readOriginal, remove,
  backupSnapshot, requireEmptyForRestore, restoreBackup,
}
