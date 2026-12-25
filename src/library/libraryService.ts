import Dexie, { liveQuery, type Table } from 'dexie'
import { CodecError, decodeOriginal, inspectOriginal, prepareOriginal, type PayloadOriginal, type StoredOriginal } from './originalCodec'
import { createDedup, DedupConflictError } from './importDedup'
import { inspectFile } from './filePolicy'
import { BACKUP_LIMITS, STREAM_BACKUP_LIMITS, checkBackupAbort, type BackupOptions, type LibraryBackupData } from './backupTypes'
import { catalogKey, DEFAULT_SECTIONS, logicalEntry, normalizeTags, type LibraryEntry, type LibrarySection } from './libraryCatalog'

import { canStageRestore, cleanupRestoreStage, openStage, StageError } from './restoreStage'
import type { StreamBackupSnapshot } from './streamBackup'

export { DEFAULT_SECTIONS, filterLibraryEntries, type LibraryEntry, type LibrarySection } from './libraryCatalog'

type StoredSection = LibrarySection & { nameKey: string }
type MetadataEdit = Pick<LibraryEntry, 'displayName' | 'sectionId' | 'tags'>
class CatalogInputError extends Error {}

export const IMPORT_COMMIT_PHASE = '写入资料'

// 单个页面只运行一个存储编码/解码任务。等待中的调用只持有 Blob 引用，可在排队时取消。
let codecBusy = false
const codecWaiters = new Set<() => void>()
async function withCodecSlot<T>(options: BackupOptions, work: () => Promise<T>): Promise<T> {
  const { signal } = options
  checkBackupAbort(signal)
  if (codecBusy) {
    options.onProgress?.('等待本页其他资料处理完成', 0, 1)
    checkBackupAbort(signal)
    await new Promise<void>((resolve, reject) => {
      const begin = () => {
        signal?.removeEventListener('abort', cancel)
        resolve()
      }
      const cancel = () => {
        codecWaiters.delete(begin)
        reject(new DOMException('操作已取消。', 'AbortError'))
      }
      codecWaiters.add(begin)
      signal?.addEventListener('abort', cancel, { once: true })
    })
  } else {
    codecBusy = true
  }
  try {
    checkBackupAbort(signal)
    return await work()
  } finally {
    const next = codecWaiters.values().next().value
    if (next) { codecWaiters.delete(next); next() } else { codecBusy = false }
  }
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
// Keep the identity and bytes of old records. Index creation touches catalog rows only;
// no Blob read, re-compression, unique constraint or eager fingerprint backfill.
db.version(3).stores({ entries: 'id, importedAt, size, [size+storage.sha256], [size+fingerprint], deletedAt' })
const openErrors = new Set<(reason: unknown) => void>()
let needsReload = false
db.on('blocked', () => {
  for (const error of openErrors) error(new CatalogInputError('资料库升级正等待其他标签页。请关闭同一站点的旧页面后重试；不要清除站点数据。'))
})
db.on('versionchange', () => {
  needsReload = true
  db.close()
  for (const error of openErrors) error(new CatalogInputError('其他标签页正在升级资料库，此页已停止写入。请刷新页面后继续。'))
})
const sections: Table<StoredSection, string> = db.table('sections')
const entries: Table<LibraryEntry, string> = db.table('entries')
const originals: Table<StoredOriginal, string> = db.table('originals')

export function storageMessage(error: unknown) {
  if (error instanceof DedupConflictError || error instanceof CatalogInputError || error instanceof CodecError || error instanceof StageError) return error.message
  switch (error instanceof Error ? error.name : '') {
    case 'QuotaExceededError':
      return '本地空间不足，请释放空间后重试。'
    case 'NotReadableError':
    case 'NotFoundError':
      return '无法读取文件，请检查文件后重新选择。'
    case 'VersionError':
    case 'DatabaseClosedError':
      return '当前页面与资料库版本不一致或连接已关闭。请刷新页面重试，不要清除站点数据。'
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

function storageSummary({ codec, storedSize, sha256 }: PayloadOriginal): NonNullable<LibraryEntry['storage']> {
  return { codec, storedSize, sha256 }
}

const dedup = createDedup({
  entries, originals, withCodecSlot, checkedRecord,
  transact: (mode, signal, work) => storageTransaction(mode, [entries, originals], signal, work),
})

async function importFileResult(file: File, options: BackupOptions = {}) {
  const { error, ...metadata } = inspectFile(file)
  if (error) throw new CatalogInputError(error)
  const id = newId()
  // prepareOriginal 读取独立副本；即便选择 raw，也不将磁盘 File 本身作为已保存的原件。
  const record = await withCodecSlot(options, () => prepareOriginal(id, file, options))
  const entry: LibraryEntry = {
    ...metadata, id, displayName: metadata.name, importedAt: Date.now(), sectionId: null, tags: [],
    storage: storageSummary(record), payloadRevision: newId(),
  }
  return dedup.commitImport(entry, record, file, options)
}

// Retain the programmatic single-file API without creating a second copy or reviving trash.
async function importFile(file: File, options: BackupOptions = {}) {
  const result = await importFileResult(file, options)
  if (result.kind === 'trashed') throw new CatalogInputError('此文件在回收站，请先恢复；未写入新副本。')
  return result.entry
}

function watchCatalog<T>(query: () => Promise<T>, next: (value: T) => void, error: (reason: unknown) => void) {
  if (needsReload) {
    error(new CatalogInputError('资料库版本已变化。请刷新此页面后继续，不要清除站点数据。'))
    return () => {}
  }
  openErrors.add(error)
  let disposed = false
  let stop: (() => void) | undefined
  // liveQuery intentionally ignores AbortError/DatabaseClosedError (routine reruns).
  // Open explicitly so an aborted schema upgrade is instead shown as a load failure, and retry can reopen.
  void db.open().then(() => {
    if (disposed) return
    const subscription = liveQuery(query).subscribe({ next, error })
    stop = () => subscription.unsubscribe()
  }).catch(reason => {
    if (!disposed) error(reason)
  })
  return () => {
    disposed = true
    openErrors.delete(error)
    stop?.()
  }
}

function watchEntries(next: (files: LibraryEntry[]) => void, error: (reason: unknown) => void) {
  return watchAllEntries(files => next(files.filter(file => file.deletedAt === undefined)), error)
}

function watchAllEntries(next: (files: LibraryEntry[]) => void, error: (reason: unknown) => void) {
  // Scan metadata only. Do not rely on a missing deletedAt key being represented in an IDB index.
  // A secondary importedAt index drops rows with a missing key: the management totals must
  // still include their payloads. Preserve the usual newest-first / reverse primary-key order.
  const time = (row: LibraryEntry) => Number.isFinite(row.importedAt) ? row.importedAt : -Infinity
  return watchCatalog(async () => (await entries.toArray()).sort((a, b) =>
    time(b) - time(a) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)), next, error)
}

function watchSections(next: (list: LibrarySection[]) => void, error: (reason: unknown) => void) {
  return watchCatalog(async () => {
    const custom = await sections.orderBy('nameKey').toArray()
    return [...DEFAULT_SECTIONS, ...custom.map(({ id, name }) => ({ id, name }))]
  }, next, error)
}

const reservedNames = new Set(['全部资料', '未分类', ...DEFAULT_SECTIONS.map(section => section.name)].map(catalogKey))

async function createSection(input: string): Promise<LibrarySection> {
  const name = input.trim()
  const nameKey = catalogKey(name)
  if (!nameKey) throw new CatalogInputError('请输入板块名称。')
  if (reservedNames.has(nameKey) || ['回收站', '存储管理'].includes(nameKey)) {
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
    const current = await entries.get(id)
    requireActive(current)
    // 仅按编号更新可编辑字段；不打开 originals，也不修改原件身份。
    if (await entries.update(id, { displayName, sectionId, tags }) === 0) {
      throw new CatalogInputError('这份资料已不存在。')
    }
  })
}

// The catalog summary supports metadata-only views. Never trust a conflicting or missing baseline.
function checkedRecord(entry: LibraryEntry, record: StoredOriginal | undefined): StoredOriginal {
  if (!record || record.id !== entry.id) invalidCatalog()
  const info = inspectOriginal(record, entry.size)
  const summary = entry.storage
  if (info.codec === 'legacy-raw' ? summary !== undefined
    : !summary || summary.codec !== info.codec || summary.storedSize !== info.storedSize || summary.sha256 !== info.sha256) {
    throw new CatalogInputError('原件与目录中的存储信息或 SHA-256 基准不一致，已停止读取，原记录未修改。可在另一空库从已验证的独立备份恢复。')
  }
  return record
}

async function readOriginal(entry: Pick<LibraryEntry, 'id' | 'type' | 'size' | 'name'>, options: BackupOptions = {}, previewLimit?: number) {
  // A stale view is not the source of truth. Capture the current pair together, then verify outside IDB.
  const { current, record } = await storageTransaction('r', [entries, originals], options.signal, async () => {
    const catalog = entries.get(entry.id)
    // Ordinary downloads still fetch both records in parallel. For previews, gate
    // even the payload lookup on the live catalog, before decoding or creating a URL.
    const payload = previewLimit === undefined ? originals.get(entry.id) : catalog.then(live => {
      requireActive(live)
      if (!Number.isSafeInteger(live.size) || live.size <= 0 || live.size > previewLimit
        || live.size !== entry.size || live.name !== entry.name || live.type !== entry.type) {
        throw new CatalogInputError('资料信息已变化或超过预览限制；请重新打开文件。')
      }
      return originals.get(entry.id)
    })
    const [current, original] = await Promise.all([catalog, payload])
    requireActive(current)
    return { current, record: checkedRecord(current, original) }
  })
  return withCodecSlot(options, () => decodeOriginal(record, current.size, current.type, options))
}

function requireActive(entry: LibraryEntry | undefined): asserts entry is LibraryEntry {
  if (!entry) throw new CatalogInputError('这份资料已不存在，请刷新列表。')
  if (entry.deletedAt !== undefined) throw new CatalogInputError('这份资料已移入回收站，请先恢复。')
}

export type TrashToken = { id: string, deletedAt: number, trashRevision: string }
export function trashToken(entry: LibraryEntry): TrashToken {
  const { id, deletedAt, trashRevision = '' } = entry
  if (typeof deletedAt !== 'number' || !Number.isSafeInteger(deletedAt) || deletedAt < 0 || !Number.isFinite(new Date(deletedAt).getTime())
    || typeof trashRevision !== 'string') throw new CatalogInputError('回收站记录状态无效，未修改资料。')
  return { id, deletedAt, trashRevision }
}

async function moveToTrash(id: string): Promise<TrashToken> {
  return db.transaction('rw', entries, async () => {
    const current = await entries.get(id)
    if (!current) throw new CatalogInputError('这份资料已不存在，未移入回收站。')
    if (current.deletedAt !== undefined) throw new CatalogInputError('这份资料已在回收站，无需重复移入。')
    const token = { id, deletedAt: Date.now(), trashRevision: newId() }
    await entries.update(id, { deletedAt: token.deletedAt, trashRevision: token.trashRevision })
    return token
  })
}

async function checkedTrash(tokens: readonly TrashToken[]): Promise<LibraryEntry[]> {
  if (!tokens.length || new Set(tokens.map(token => token.id)).size !== tokens.length) {
    throw new CatalogInputError('请选择有效且不重复的回收站资料。')
  }
  const items = await entries.bulkGet(tokens.map(token => token.id))
  return items.map((entry, i) => {
    if (!entry) throw new CatalogInputError('所选资料已被永久删除。已停止本次操作，请刷新。')
    if (entry.deletedAt === undefined) throw new CatalogInputError('所选资料已恢复。已停止本次操作，请刷新。')
    const actual = trashToken(entry), expected = tokens[i]
    if (actual.deletedAt !== expected.deletedAt || actual.trashRevision !== expected.trashRevision) {
      throw new CatalogInputError('资料的回收站状态已变化。已停止本次操作，请刷新后重新选择。')
    }
    return entry
  })
}

async function restoreFromTrash(input: readonly TrashToken[]) {
  // Copy the user's exact selection before awaiting the database.
  const tokens = input.map(token => ({ ...token }))
  return db.transaction('rw', entries, sections, originals, async () => {
    const items = await checkedTrash(tokens)
    if (await originals.where(':id').anyOf(items.map(entry => entry.id)).count() !== items.length) invalidCatalog()
    let unclassified = 0
    const valid = new Set(DEFAULT_SECTIONS.map(section => section.id))
    for (const { id, sectionId } of items) {
      if (sectionId && !valid.has(sectionId)) {
        if (await sections.get(sectionId)) valid.add(sectionId)
        else {
          await entries.update(id, { sectionId: null, deletedAt: undefined, trashRevision: undefined })
          unclassified++
          continue
        }
      }
      await entries.update(id, { deletedAt: undefined, trashRevision: undefined })
    }
    return { restored: items.length, unclassified }
  })
}

async function purgeTrash(input: readonly TrashToken[], scope: 'selected' | 'all') {
  const tokens = input.map(token => ({ ...token }))
  if (scope !== 'selected' && scope !== 'all') throw new CatalogInputError('永久删除范围无效，未删除任何资料。')
  return db.transaction('rw', entries, originals, async () => {
    const items = await checkedTrash(tokens)
    if (scope === 'all' && await entries.filter(entry => entry.deletedAt !== undefined).count() !== items.length) {
      throw new CatalogInputError('回收站集合已变化，未清空。请刷新并重新确认范围。')
    }
    const keys = items.map(entry => entry.id)
    // A matching primary key must exist in both tables. No original bytes are loaded.
    if (await originals.where(':id').anyOf(keys).count() !== keys.length) invalidCatalog()
    await entries.bulkDelete(keys)
    await originals.bulkDelete(keys)
    return keys.length
  })
}

async function storageTransaction<T>(mode: 'r' | 'rw', tables: Table[], signal: AbortSignal | undefined, operation: () => Promise<T>) {
  checkBackupAbort(signal)
  let abort: (() => void) | undefined
  try {
    return await db.transaction(mode, tables, async tx => {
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
  } catch (error) {
    checkBackupAbort(signal) // Map only a user-requested cancellation; a spontaneous IDB abort is a storage failure.
    throw error
  } finally {
    if (abort) signal?.removeEventListener('abort', abort)
  }
}

function invalidCatalog(): never {
  throw new CatalogInputError('资料目录或原件不完整，操作已停止，原记录未修改。可在另一空库从已验证的独立备份恢复。')
}

function checkCount(fileCount: number, sectionCount: number) {
  if (fileCount > BACKUP_LIMITS.files || sectionCount > BACKUP_LIMITS.sections) {
    throw new CatalogInputError('资料或自定义板块数量超过备份上限。')
  }
}

function addFileSize(totalBytes: number, size: number, maxTotal: number = BACKUP_LIMITS.totalBytes) {
  if (!Number.isSafeInteger(size) || size < 1) invalidCatalog()
  if (size > BACKUP_LIMITS.fileBytes || totalBytes + size > maxTotal) {
    throw new CatalogInputError(`超过备份上限：单件 100 MiB、原件总量 ${maxTotal / 1024 ** 2} MiB。操作已停止，不会截断资料。`)
  }
  return totalBytes + size
}

// Dexie 的 each 回调可能吞掉同步异常。显式保存第一个失败，在游标返回后重抛，
// 且以事务内计数防止漏读；不能因某一行无效而导出经过截断的资料库。
async function checkedEach<T>(table: Table<T, string>, expectedCount: number, accept: (row: T) => void) {
  let failure: { reason: unknown } | undefined
  let seen = 0
  await table.toCollection().each(row => {
    if (failure) return
    try {
      accept(row)
      seen++
    } catch (reason) {
      failure = { reason }
    }
  })
  if (failure) throw failure.reason
  if (seen !== expectedCount) invalidCatalog()
}

// 浏览器交给服务的是不可变 Blob；不在事务中解压、读取 ArrayBuffer 或计算摘要。
type CatalogSnapshot = StreamBackupSnapshot & { excludedTrash: { count: number, storedBytes: number } }

async function captureBackup(maxTotal: number, options: BackupOptions): Promise<CatalogSnapshot> {
  return storageTransaction('r', [sections, entries, originals], options.signal, async () => {
    const [fileCount, sectionCount, originalCount] = await Promise.all([entries.count(), sections.count(), originals.count()])
    checkCount(0, sectionCount) // The file limit applies to active records, not the entire physical catalog.
    if (originalCount !== fileCount) invalidCatalog()

    const capturedSections: LibrarySection[] = []
    const files: StreamBackupSnapshot['files'] = []
    const sectionIds = new Set(DEFAULT_SECTIONS.map(section => section.id))
    let metadataChars = 0, totalBytes = 0, storedBytes = 0
    const boundMetadata = (length: number) => {
      // 字符数只是 JSON 字节数的保守下界；编码器还会检查实际 UTF-8 清单大小。
      metadataChars += length
      if (metadataChars > BACKUP_LIMITS.manifestBytes) throw new CatalogInputError('资料清单超过备份大小上限。')
    }
    await checkedEach(sections, sectionCount, ({ id, name, nameKey }) => {
      checkBackupAbort(options.signal)
      if (typeof name !== 'string' || typeof id !== 'string') invalidCatalog()
      boundMetadata(name.length + id.length)
      if (sectionIds.has(id) || catalogKey(name) !== nameKey || reservedNames.has(nameKey)) invalidCatalog()
      sectionIds.add(id)
      capturedSections.push({ id, name }) // 包括没有资料引用的自定义板块。
    })
    const excludedTrash = { count: 0, storedBytes: 0 }
    // Count equality alone can hide a missing original plus one orphan. Verify every pair in
    // bounded primary-key batches, in this same read transaction, before accepting the snapshot.
    // No payload bytes are read here; only active originals are kept alive by the returned snapshot.
    let lastKey: string | undefined, seen = 0
    while (seen < fileCount) {
      checkBackupAbort(options.signal)
      const batch: LibraryEntry[] = await (lastKey === undefined ? entries.orderBy(':id')
        : entries.where(':id').above(lastKey)).limit(64).toArray()
      if (!batch.length) invalidCatalog()
      const records = await originals.bulkGet(batch.map(entry => entry.id))
      for (const [i, entry] of batch.entries()) {
        checkBackupAbort(options.signal)
        const record = checkedRecord(entry, records[i])
        seen++
        options.onProgress?.('固定原件快照', seen, fileCount)
        checkBackupAbort(options.signal)
        if (entry.deletedAt !== undefined) {
          trashToken(entry) // Fail closed for an invalid/ambiguous lifecycle state.
          excludedTrash.count++
          excludedTrash.storedBytes += record.data.size
          continue
        }
        checkCount(files.length + 1, sectionCount)
        if (entry.sectionId !== null && !sectionIds.has(entry.sectionId)) invalidCatalog()
        totalBytes = addFileSize(totalBytes, entry.size, maxTotal)
        if (typeof entry.name !== 'string' || typeof entry.displayName !== 'string'
          || typeof entry.type !== 'string' || !Array.isArray(entry.tags)) invalidCatalog()
        boundMetadata(entry.name.length + entry.displayName.length + entry.type.length + entry.tags.length)
        for (const tag of entry.tags) {
          if (typeof tag !== 'string') invalidCatalog()
          boundMetadata(tag.length)
        }
        const size = entry.size, type = entry.type
        storedBytes += record.data.size
        files.push({
          entry: logicalEntry(entry), storedSize: record.data.size, sha256: entry.storage?.sha256,
          read(readOptions: BackupOptions = options) {
            return withCodecSlot(readOptions, () => decodeOriginal(record, size, type, readOptions))
          },
        })
      }
      lastKey = batch[batch.length - 1].id
    }
    if (seen !== fileCount) invalidCatalog()
    checkBackupAbort(options.signal)
    return { sections: capturedSections, files, logicalBytes: totalBytes, storedBytes, excludedTrash }
  })
}

function streamingBackupSnapshot(options: BackupOptions = {}) {
  return captureBackup(STREAM_BACKUP_LIMITS.totalBytes, options)
}

// Preserve the V1 logical snapshot API and its original, lower capacity limit.
async function backupSnapshot(options: BackupOptions = {}): Promise<LibraryBackupData> {
  const captured = await captureBackup(BACKUP_LIMITS.totalBytes, options)
  const snapshot: LibraryBackupData = { sections: captured.sections, files: [] }
  for (const file of captured.files) {
    snapshot.files.push({ entry: file.entry, data: await file.read(options), sha256: file.sha256 })
    options.onProgress?.('读取原件', snapshot.files.length, captured.files.length)
  }
  checkBackupAbort(options.signal)
  return snapshot
}

// 只能在同时涵盖三张表的事务中判断空库；内置板块不存入 sections 表。
async function checkRestoreTarget() {
  const counts = await Promise.all([entries.count(), originals.count(), sections.count()])
  if (counts[0] > 0 && await entries.where('deletedAt').aboveOrEqual(0).count() === counts[0]) {
    throw new CatalogInputError('仅支持恢复到空资料库：当前回收站仍含资料，不会清空或覆盖。可先查看回收站，或在独立的空库恢复。')
  }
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
  const files = snapshot.files.map(({ entry, data, sha256 }) => {
    if (entry.sectionId !== null && !sectionIds.has(entry.sectionId)) invalidCatalog()
    if (!(data instanceof Blob) || data.size !== entry.size) invalidCatalog()
    totalBytes = addFileSize(totalBytes, data.size)
    return { entry: logicalEntry(entry), data: data.slice(0, data.size, entry.type), sha256 }
  })

  // Preserve the verified V1 digest; callers that supply a trusted logical snapshot without a digest
  // establish it from the same immutable Blob. Do not hold an IDB transaction across any codec work.
  const prepared: { entry: LibraryEntry, record: PayloadOriginal }[] = []
  for (const [index, { entry, data, sha256 }] of files.entries()) {
    const codecOptions = { signal: options.signal, expectedSha256: sha256,
      onProgress: (phase: string, done: number, total: number) =>
        options.onProgress?.(`准备原件 ${index + 1}/${files.length}：${phase}`, done, total) }
    const record = await withCodecSlot(codecOptions, () => prepareOriginal(entry.id, data, codecOptions))
    prepared.push({ entry: { ...entry, storage: storageSummary(record), payloadRevision: newId() }, record })
  }
  return storageTransaction('rw', [sections, entries, originals], options.signal, async () => {
    await checkRestoreTarget() // 再次判断，并与随后的所有写入共享同一个跨表写事务。
    for (const section of custom) {
      checkBackupAbort(options.signal)
      await sections.add(section)
    }
    let done = 0
    for (const { entry, record } of prepared) {
      checkBackupAbort(options.signal)
      await entries.add(entry)
      await originals.add(record)
      options.onProgress?.('写入资料', ++done, files.length)
    }
    checkBackupAbort(options.signal)
  }) // 只在数据库确认提交后兑现；不要在此再次根据 signal 将成功改判为取消。
}

type RestoredMember = Omit<LibraryBackupData['files'][number], 'sha256'> & { sha256: string }
type RestoreSummary = { sections: LibrarySection[], count: number, logicalBytes: number }

/** No codec, hash or external database awaits in the single target publication transaction. */
async function beginStagedRestore(options: BackupOptions = {}) {
  checkBackupAbort(options.signal)
  await requireEmptyForRestore()
  checkBackupAbort(options.signal)
  const stage = await openStage(options.signal)
  let count = 0, logicalBytes = 0, storedBytes = 0
  return {
    get storedBytes() { return storedBytes },
    add(file: RestoredMember, opts: BackupOptions = {}) {
      return stage.run(async table => {
        checkBackupAbort(opts.signal)
        const entry = logicalEntry(file.entry)
        if (++count > STREAM_BACKUP_LIMITS.files || !(file.data instanceof Blob) || entry.size !== file.data.size
          || typeof file.sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(file.sha256)) invalidCatalog()
        logicalBytes = addFileSize(logicalBytes, entry.size, STREAM_BACKUP_LIMITS.totalBytes)
        // Only this member's bytes: verify against manifest and choose a fresh #7 raw/gzip encoding.
        const codecOptions = { ...opts, expectedSha256: file.sha256 }
        const record = await withCodecSlot(codecOptions, () => prepareOriginal(entry.id, file.data, codecOptions))
        checkBackupAbort(opts.signal)
        await table.add({ id: entry.id, entry: { ...entry, storage: storageSummary(record), payloadRevision: newId() }, record })
        storedBytes += record.storedSize
        opts.onProgress?.('已验证并暂存原件', count, 0)
        checkBackupAbort(opts.signal)
      })
    },
    commit(summary: RestoreSummary, opts: BackupOptions = {}) {
      return stage.run(async table => {
        checkBackupAbort(opts.signal)
        if (summary.count !== count || summary.logicalBytes !== logicalBytes
          || summary.sections.length > STREAM_BACKUP_LIMITS.sections || await table.count() !== count) invalidCatalog()
        const sectionIds = new Set(DEFAULT_SECTIONS.map(section => section.id))
        const names = new Set(reservedNames)
        const custom = summary.sections.map(({ id, name }) => {
          const nameKey = catalogKey(name)
          if (!nameKey || sectionIds.has(id) || names.has(nameKey)) invalidCatalog()
          sectionIds.add(id)
          names.add(nameKey)
          return { id, name, nameKey }
        })
        // IDB returns immutable, already persisted Blob handles, not ArrayBuffers. Avoid keeping the
        // newly computed in-memory blobs for every member. Two separate databases cannot share a txn.
        const rows = await table.toArray()
        if (rows.length !== count) invalidCatalog()
        let capturedLogical = 0, capturedStored = 0
        for (const { id, entry, record } of rows) {
          checkBackupAbort(opts.signal)
          if (id !== entry.id || sectionIds.has(id)
            || (entry.sectionId !== null && !sectionIds.has(entry.sectionId))) invalidCatalog()
          checkedRecord(entry, record)
          capturedLogical = addFileSize(capturedLogical, entry.size, STREAM_BACKUP_LIMITS.totalBytes)
          capturedStored += record.storedSize
        }
        if (capturedLogical !== logicalBytes || capturedStored !== storedBytes) invalidCatalog()
        await storageTransaction('rw', [sections, entries, originals], opts.signal, async () => {
          await checkRestoreTarget()
          for (const section of custom) {
            checkBackupAbort(opts.signal)
            await sections.add(section)
          }
          let done = 0
          for (const { entry, record } of rows) {
            checkBackupAbort(opts.signal)
            await entries.add(entry)
            await originals.add(record)
            opts.onProgress?.('写入资料', ++done, count)
          }
          checkBackupAbort(opts.signal)
        })
      }, true)
    },
    dispose: stage.dispose,
  }
}

export const libraryService = {
  importFile, importFileResult, scanLegacy: dedup.scanLegacy, watchEntries, watchAllEntries, watchSections, createSection, updateMetadata, readOriginal,
  moveToTrash, restoreFromTrash, purgeTrash, remove: moveToTrash,
  backupSnapshot, requireEmptyForRestore, restoreBackup,
  streamingBackupSnapshot, beginStagedRestore, canStageRestore, cleanupRestoreStage,
}
