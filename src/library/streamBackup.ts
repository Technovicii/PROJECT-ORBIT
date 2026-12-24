// Local ZIP32 streaming. A target sees partial bytes before the manifest can be trusted:
// the caller must abort on failure and commit/advertise a result ONLY after this function resolves.
import { BlobReader, Reader, ZipReader, ZipWriter, type CreateReadableOptions, type FileEntry } from '@zip.js/zip.js/lib/zip-core-custom.js'
import { version } from '../../package.json'
import { BackupHash } from './backupHash'
import { BoundedArchiveReader, directoryBounds, extract, guard, physicalEnd, rawMatches, validPath } from './backupArchive'
import { validateStreamManifest, type BackupManifest } from './backupManifest'
import { BACKUP_LIMITS as V1, STREAM_BACKUP_LIMITS as L, BackupError, checkBackupAbort, requireBackup,
  type BackupOptions } from './backupTypes'
import { logicalEntry, type LibrarySection, type LogicalEntry } from './libraryCatalog'

export type StreamBackupSnapshot = {
  sections: LibrarySection[]
  files: { entry: LogicalEntry, storedSize: number, sha256?: string, read: (options?: BackupOptions) => Promise<Blob> }[]
  logicalBytes: number
  storedBytes: number
}
export type StreamBackupFile = { entry: LogicalEntry, data: Blob, sha256: string }
export type StreamBackupInfo = {
  formatVersion: 1 | 2, sections: LibrarySection[], count: number, logicalBytes: number, archiveBytes: number
}
export type StreamBackupResult = {
  logicalBytes: number, storedBytes: number, archiveBytes: number, deflated: number, stored: number
}
const MANIFEST = 'manifest.json'
const SAMPLE = 16 * 1024
const utf8 = new TextEncoder()

// Hash exactly the same bounded, sequential slices delivered to the ZIP writer.
// A wrong persisted SHA discovered at the end aborts the incomplete destination;
// the cleartext manifest and central directory are never finalized in that case.
class HashedOriginalReader extends Reader<Blob> {
  readonly data: Blob
  readonly hash: BackupHash
  constructor(data: Blob, signal?: AbortSignal) {
    super(data)
    this.data = data
    this.size = data.size
    this.hash = new BackupHash(data.size, signal)
  }
  override createReadable(options?: CreateReadableOptions) {
    return super.createReadable({ ...options, chunkSize: 256 * 1024 })
  }
  override async readUint8Array(offset: number, length: number) {
    requireBackup(offset === this.hash.bytes && length >= 0 && length <= 256 * 1024,
      'ZIP 原件读取顺序或分块大小无效。')
    const end = Math.min(this.size, offset + length)
    checkBackupAbort(this.hash.signal)
    const bytes = new Uint8Array(await this.data.slice(offset, end).arrayBuffer())
    requireBackup(bytes.length === end - offset, '原件读取不完整。')
    await this.hash.update(bytes)
    return bytes
  }
}

function byteProgress(options: BackupOptions, label: string, total: number) {
  let lastTime = -Infinity, lastDone = -1
  return (done: number, force = false) => {
    checkBackupAbort(options.signal)
    const now = performance.now()
    if ((force || now - lastTime >= 100 || done === total) && done !== lastDone) {
      lastDone = done; lastTime = now
      options.onProgress?.(label, done, total)
      checkBackupAbort(options.signal)
    }
  }
}

// Trial one representative, bounded sample. The selected method is a cost heuristic,
// not a promise that the rest of the original compresses equally well.
async function shouldDeflate(data: Blob, type: string, options: BackupOptions) {
  if (data.size < 4096 || typeof CompressionStream !== 'function') return false
  const middle = Math.floor((data.size - SAMPLE) / 2)
  const sample = data.size <= SAMPLE * 3 ? data :
    new Blob([data.slice(0, SAMPLE), data.slice(middle, middle + SAMPLE), data.slice(-SAMPLE)])
  let codec: CompressionStream
  try { codec = new CompressionStream('deflate-raw') } catch { return false }
  try {
    const trial = await new Response(sample.stream().pipeThrough(codec, { signal: options.signal })).arrayBuffer()
    checkBackupAbort(options.signal)
    const packed = /^(image\/(jpeg|png|webp|avif|heic)|application\/(zip|x-zip-compressed|vnd\.openxmlformats-))/iu.test(type)
    return trial.byteLength <= sample.size * (packed ? .85 : .92)
  } catch {
    checkBackupAbort(options.signal)
    // This was only an optional sample. Re-read and validate the full original regardless.
    return false
  }
}

function manifestBytes(manifest: BackupManifest<1 | 2>) {
  const json = JSON.stringify(manifest)
  requireBackup(json.length <= L.manifestBytes, '备份清单超过 2 MiB。')
  const bytes = utf8.encode(json)
  requireBackup(bytes.length <= L.manifestBytes, '备份清单超过 2 MiB。')
  return bytes
}

/** Every downstream write is awaited. Closing/aborting the actual file belongs to the caller. */
export async function writeStreamBackup(snapshot: StreamBackupSnapshot, target: WritableStream<Uint8Array<ArrayBuffer>>,
  options: BackupOptions = {}): Promise<StreamBackupResult> {
  return guard(options, async () => {
    requireBackup(snapshot.files.length <= L.files && snapshot.sections.length <= L.sections, '资料或板块数量超限。')
    const manifest = validateStreamManifest({ formatVersion: 2, appVersion: version,
      exportedAt: new Date().toISOString(), sections: snapshot.sections.map(({ id, name }) => ({ id, name })),
      files: snapshot.files.map(({ entry }) => ({ ...logicalEntry(entry), path: 'files/' + entry.id, sha256: '0'.repeat(64) })),
    })
    manifestBytes(manifest) // Fixed-size hash placeholders give the final size before taking the writable.
    const logicalBytes = manifest.files.reduce((s, f) => s + f.size, 0)
    const storedBytes = snapshot.files.reduce((sum, f) => {
      requireBackup(Number.isSafeInteger(f.storedSize) && f.storedSize > 0 && f.storedSize <= f.entry.size,
        '快照载荷大小无效。')
      return sum + f.storedSize
    }, 0)
    requireBackup(snapshot.logicalBytes === logicalBytes && snapshot.storedBytes === storedBytes, '快照统计与目录不一致。')
    const output = target.getWriter()
    let archiveBytes = 0, deflated = 0, done = 0
    const sink = new WritableStream<Uint8Array<ArrayBuffer>>({
      async write(chunk) {
        checkBackupAbort(options.signal)
        requireBackup(archiveBytes + chunk.byteLength <= L.archiveBytes, '备份 ZIP 超过 1040 MiB。')
        try { await output.write(chunk) } catch (error) {
          if (error instanceof BackupError) throw error
          throw new BackupError('目标写入失败，请检查目标文件权限和磁盘空间。')
        }
        archiveBytes += chunk.byteLength
      },
    })
    const progress = byteProgress(options, '打包原件（逻辑字节）', logicalBytes)
    try {
      const zip = new ZipWriter(sink, { level: 0, zip64: false, extendedTimestamp: false, useWebWorkers: false,
        bufferedWrite: false, dataDescriptor: true, dataDescriptorSignature: true })
      progress(0, true)
      for (const [i, member] of manifest.files.entries()) {
        const file = snapshot.files[i]
        const data = await file.read({ signal: options.signal })
        requireBackup(data instanceof Blob && data.size === member.size, '快照原件不可读或长度不符。')
        const level = await shouldDeflate(data, member.type, options) ? 6 : 0
        checkBackupAbort(options.signal)
        const source = new HashedOriginalReader(data, options.signal)
        const written = await zip.add(member.path, source, {
          level, signal: options.signal, onprogress: bytes => progress(done + bytes),
        })
        requireBackup(written.uncompressedSize === member.size, '原件 ZIP 写入长度不符。')
        const digest = source.hash.finish()
        requireBackup(file.sha256 === undefined || file.sha256 === digest, '原件 SHA-256 与导入基准不符，未完成备份。')
        member.sha256 = digest
        if (written.compressionMethod === 8) deflated++
        done += member.size
        progress(done, true)
      }
      options.onProgress?.('写入清单和 ZIP 目录', 0, 1)
      await zip.add(MANIFEST, new BlobReader(new Blob([manifestBytes(manifest)])), { level: 0, signal: options.signal })
      checkBackupAbort(options.signal)
      await zip.close() // Closes only our forwarding sink (not the user's destination).
      checkBackupAbort(options.signal)
      options.onProgress?.('写入清单和 ZIP 目录', 1, 1)
      return { logicalBytes, storedBytes, archiveBytes, deflated, stored: manifest.files.length - deflated }
    } finally {
      output.releaseLock()
    }
  }, '无法校验原件或写出完整 ZIP；未交付备份。')
}

async function extractOriginal(member: FileEntry, item: LogicalEntry, options: BackupOptions, at: (n: number) => void) {
  let size = 0, batchSize = 0
  const hash = new BackupHash(item.size, options.signal)
  const parts: Blob[] = []
  let batch: Uint8Array<ArrayBuffer>[] = []
  function flush() {
    if (batchSize > 0) parts.push(new Blob(batch))
    batch = []; batchSize = 0
  }
  await member.getData(new WritableStream<Uint8Array<ArrayBuffer>>({
    async write(chunk) {
      checkBackupAbort(options.signal)
      size += chunk.byteLength
      requireBackup(size <= item.size, 'ZIP 实际解压超出原件声明长度。')
      await hash.update(chunk)
      if (chunk.byteLength) { batch.push(chunk); batchSize += chunk.byteLength }
      if (batchSize >= 1024 ** 2) flush()
      at(size)
    },
  }), { signal: options.signal })
  flush()
  checkBackupAbort(options.signal)
  requireBackup(size === item.size, 'ZIP 实际解压大小与声明不符。')
  return { data: new Blob(parts, { type: item.type }), sha256: hash.finish() }
}

/** Stage one verified original at a time; callers must discard staging on ANY failure,
 * and may publish to an empty library only after this promise successfully resolves. */
export async function readStreamBackup(zip: Blob, onFile: (file: StreamBackupFile) => Promise<void>,
  options: BackupOptions = {}, onManifest?: (info: StreamBackupInfo) => void | Promise<void>): Promise<StreamBackupInfo> {
  // Errors from user storage callbacks aren't necessarily corrupt archives.
  let callbackFailure: { error: unknown } | undefined
  async function callback(work: () => void | Promise<void>) {
    try { await work() } catch (error) { callbackFailure = { error }; throw error }
  }
  try {
    return await guard(options, async () => {
      options.onProgress?.('检查 ZIP 目录', 0, 1)
      const { count, start } = await directoryBounds(zip, L.archiveBytes)
      const reader = new ZipReader(new BoundedArchiveReader(zip), { strictness: 'strict', filenameValidation: 'strict',
        checkCrc32: true, checkOverlappingEntry: true, useWebWorkers: false, signal: options.signal })
      try {
        const entries = new Map<string, FileEntry>()
        let headerBytes = 0
        for await (const e of reader.getEntriesGenerator()) {
          checkBackupAbort(options.signal)
          const path = e.filename
          requireBackup(entries.size < count && !e.directory && !e.symlink && !e.encrypted && !e.zip64
            && !e.extraFieldUnicodePath && e.diskNumberStart === 0 && ((e.rawBitFlag ?? 0) & ~0x080e) === 0
            && (e.compressionMethod === 0 || e.compressionMethod === 8)
            && validPath(path) && rawMatches(e.rawFilename, path) && !entries.has(path),
          'ZIP 含有重复、不安全或不受支持的条目。')
          requireBackup(e.uncompressedSize > 0 && e.uncompressedSize <= (path === MANIFEST ? L.manifestBytes : L.fileBytes),
            'ZIP 中的清单或原件大小超限。')
          if (path !== MANIFEST) headerBytes += e.uncompressedSize
          requireBackup(headerBytes <= L.totalBytes, 'ZIP 原件合计超过 1 GiB。')
          entries.set(path, e)
        }
        const index = entries.get(MANIFEST)
        requireBackup(index && entries.size === count && !reader.digitalSignature?.length, 'ZIP 缺少清单或目录不一致。')
        const manifestBlob = await extract(index, index.uncompressedSize, 'application/json', options)
        let manifest: BackupManifest<1 | 2>
        try {
          const json = new TextDecoder('utf-8', { fatal: true }).decode(await manifestBlob.arrayBuffer())
          manifest = validateStreamManifest(JSON.parse(json))
        } catch (error) {
          if (error instanceof BackupError) throw error
          throw new BackupError('备份清单不是有效的 UTF-8 JSON。')
        }
        const limit = manifest.formatVersion === 1 ? V1 : L
        requireBackup(zip.size <= limit.archiveBytes && headerBytes <= limit.totalBytes, '备份超过其格式版本的容量限制。')
        requireBackup(entries.size === manifest.files.length + 1, 'ZIP 与清单的文件数不符。')
        for (const item of manifest.files) requireBackup(entries.get(item.path)?.uncompressedSize === item.size,
          'ZIP 原件缺失或声明大小与清单不符。')
        const info = { formatVersion: manifest.formatVersion, sections: manifest.sections, count: manifest.files.length,
          logicalBytes: headerBytes, archiveBytes: zip.size }
        await callback(() => onManifest?.(info))
        checkBackupAbort(options.signal)
        const progress = byteProgress(options, '解压及验证原件（逻辑字节）', headerBytes)
        let actual = 0
        progress(0, true)
        for (const { path, sha256, ...entry } of manifest.files) {
          requireBackup(entry.size <= limit.totalBytes - actual, 'ZIP 实际解压总量超限。')
          const decoded = await extractOriginal(entries.get(path)!, entry, options, n => progress(actual + n))
          const { data } = decoded
          requireBackup(decoded.sha256 === sha256, '原件 SHA-256 不匹配，备份可能已损坏。')
          checkBackupAbort(options.signal)
          await callback(() => onFile({ entry, data, sha256 }))
          actual += data.size
          progress(actual, true)
        }
        let offset = 0
        for (const e of [...entries.values()].sort((a, b) => a.offset - b.offset)) {
          requireBackup(e.offset === offset, 'ZIP 包含额外、重叠或未列出的内容。')
          offset = physicalEnd(e)
        }
        requireBackup(offset === start && actual === headerBytes, 'ZIP 条目与目录边界不符。')
        checkBackupAbort(options.signal)
        return info
      } finally { await reader.close() }
    }, 'ZIP 无法完整读取或校验失败；未提交恢复。')
  } catch (error) {
    if (callbackFailure) throw callbackFailure.error
    throw error
  }
}
