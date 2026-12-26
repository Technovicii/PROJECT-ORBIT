import {
  BlobReader, BlobWriter, configure, Reader, ZipReader, ZipWriter, type FileEntry,
} from '@zip.js/zip.js/lib/zip-core-custom.js'
import { version } from '../../package.json'
import { logicalEntry } from './libraryCatalog'
import { validateManifest, type BackupManifest } from './backupManifest'
import { BACKUP_LIMITS as L, BackupError, checkBackupAbort, requireBackup,
  type BackupOptions, type LibraryBackupData } from './backupTypes'

export { BACKUP_LIMITS, type BackupOptions, type LibraryBackupData } from './backupTypes'

const MANIFEST = 'manifest.json'
const utf8 = new TextEncoder()
// Smaller compressed input chunks bound even highly compressible native DEFLATE output bursts.
// No external worker, codecs, WASM or URLs: STORE needs no codec; DEFLATE uses the browser.
configure({ chunkSize: 16 * 1024, useWebWorkers: false })

export async function guard<T>(options: BackupOptions, work: () => Promise<T>, message: string) {
  try {
    checkBackupAbort(options.signal)
    return await work()
  } catch (error) {
    checkBackupAbort(options.signal)
    if (error instanceof BackupError) throw error
    throw new BackupError(message) // ZIP errors may contain names: never forward them or log records.
  }
}

async function sha256(data: Blob, signal?: AbortSignal) {
  checkBackupAbort(signal)
  requireBackup(globalThis.crypto?.subtle, '当前环境不能计算 SHA-256，请在本机 localhost 或安全连接中重试。')
  const buffer = await data.arrayBuffer() // WebCrypto is not streaming; only one bounded original at a time.
  checkBackupAbort(signal)
  requireBackup(buffer.byteLength === data.size, '原件读取不完整。')
  const hash = await crypto.subtle.digest('SHA-256', buffer)
  checkBackupAbort(signal)
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('')
}

export function encodeBackup(snapshot: LibraryBackupData, options: BackupOptions = {}): Promise<Blob> {
  return guard(options, async () => {
    const manifest = validateManifest({
      formatVersion: 1, appVersion: version, exportedAt: new Date().toISOString(),
      sections: snapshot.sections.map(({ id, name }) => ({ id, name })),
      files: snapshot.files.map(({ entry }) => ({ ...logicalEntry(entry), path: 'files/' + entry.id, sha256: '0'.repeat(64) })),
    })
    const sizeEstimate = JSON.stringify(manifest)
    requireBackup(sizeEstimate.length <= L.manifestBytes && utf8.encode(sizeEstimate).length <= L.manifestBytes,
      '备份清单超过 2 MiB。')
    const count = manifest.files.length
    const output = new BlobWriter('application/zip')
    const writer = new ZipWriter(output, {
      level: 0, zip64: false, extendedTimestamp: false, useWebWorkers: false,
      bufferedWrite: false, dataDescriptor: true, dataDescriptorSignature: true,
    })
    try {
      options.onProgress?.('校验并打包原件', 0, count)
      for (const [i, file] of manifest.files.entries()) {
        const { data, sha256: baseline } = snapshot.files[i]
        requireBackup(data instanceof Blob && data.size === file.size, '快照原件缺失或大小不符，未生成备份。')
        file.sha256 = await sha256(data, options.signal)
        requireBackup(baseline === undefined || baseline === file.sha256, '原件 SHA-256 与已有基准不符，未生成备份。')
        await writer.add(file.path, new BlobReader(data), { signal: options.signal })
        options.onProgress?.('校验并打包原件', i + 1, count)
      }
      options.onProgress?.('写入清单并完成归档', 0, 1)
      checkBackupAbort(options.signal)
      await writer.add(MANIFEST, new BlobReader(new Blob([JSON.stringify(manifest)])), { signal: options.signal })
      const archive = await writer.close()
      checkBackupAbort(options.signal)
      requireBackup(archive.size <= L.archiveBytes, '备份 ZIP 超过 135 MiB。')
      options.onProgress?.('写入清单并完成归档', 1, 1)
      checkBackupAbort(options.signal)
      return archive
    } catch (error) {
      // BlobWriter has a pending stream-to-Blob reader even between entries. Drop partial bytes on failure.
      await output.writable.abort().catch(() => {})
      throw error
    }
  }, '无法读取原件或生成完整 ZIP；未交付备份。')
}

// Bound central-directory/header reads, before zip.js has had a chance to emit a single entry.
export class BoundedArchiveReader extends Reader<Blob> {
  readonly source: Blob
  private readonly maximumRead: number
  constructor(source: Blob, maximumRead: number = L.manifestBytes) {
    super(source)
    this.maximumRead = maximumRead
    this.source = source
    this.size = source.size
  }
  override async readUint8Array(index: number, length: number) {
    requireBackup(Number.isSafeInteger(index) && index >= 0 && Number.isSafeInteger(length)
      && length >= 0 && length <= this.maximumRead, 'ZIP 目录或单次读取范围超限。')
    return new Uint8Array(await this.source.slice(index, index + length).arrayBuffer())
  }
  // Reader.createReadable pulls bounded slices (16 KiB). BlobReader's faster native blob.stream()
  // path would bypass the configured chunk size and hand arbitrary input bursts to the inflater.
}

/** V1 accepts ordinary, single-disk ZIP32 without archive comments, with a bounded central directory. */
export async function directoryBounds(zip: Blob, archiveLimit: number = L.archiveBytes, maxEntries: number = L.files + 1, maxDirectory: number = L.manifestBytes) {
  requireBackup(zip.size >= 22 && zip.size <= archiveLimit, `ZIP 大小不合法或超过 ${archiveLimit / 1024 ** 2} MiB。`)
  const end = new DataView(await zip.slice(-22).arrayBuffer())
  const u16 = (n: number) => end.getUint16(n, true)
  const u32 = (n: number) => end.getUint32(n, true)
  const count = u16(10), start = u32(16), size = u32(12)
  requireBackup(u32(0) === 0x06054b50 && u16(4) === 0 && u16(6) === 0 && u16(20) === 0
    && u16(8) === count && count >= 1 && count <= maxEntries && size <= maxDirectory
    && size >= 46 * count && start + size === zip.size - 22,
  'ZIP 目录无效、条目过多，或不是受支持的单卷 ZIP32 归档。')
  return { count, start }
}

export function validPath(name: string) {
  return name === MANIFEST || (name.length === 38 && /^files\/[a-f0-9]{32}$/u.test(name))
}
export function rawMatches(bytes: Uint8Array | undefined, path: string) {
  return bytes?.length === path.length && bytes.every((v, i) => v === path.charCodeAt(i))
}

export async function extract(entry: FileEntry, expected: number, type: string, options: BackupOptions) {
  const parts: BlobPart[] = []
  let bytes = 0
  await entry.getData(new WritableStream<Uint8Array<ArrayBuffer>>({
    write(chunk) {
      checkBackupAbort(options.signal)
      bytes += chunk.byteLength
      requireBackup(bytes <= expected, 'ZIP 实际解压内容超出声明大小或容量上限。')
      if (chunk.byteLength) parts.push(chunk)
    },
  }), { signal: options.signal })
  checkBackupAbort(options.signal)
  requireBackup(bytes === expected, 'ZIP 实际解压大小与声明不符。')
  return new Blob(parts, { type })
}

export function physicalEnd(entry: FileEntry) {
  const local = entry.localDirectory
  requireBackup(local && rawMatches(local.rawFilename, entry.filename) && !local.extraFieldUnicodePath
    && !local.extraFieldZip64 && local.rawBitFlag === entry.rawBitFlag && !local.encrypted,
  'ZIP 本地条目与目录不一致。')
  const descriptor = local.dataDescriptor
  requireBackup(!local.bitFlag.dataDescriptor || (descriptor && !descriptor.zip64),
    'ZIP 数据描述符无效或不受支持。')
  return local.dataOffset + entry.compressedSize + (descriptor ? (descriptor.signature ? 16 : 12) : 0)
}

export function decodeBackup(zip: Blob, options: BackupOptions = {}): Promise<LibraryBackupData> {
  return guard(options, async () => {
    options.onProgress?.('检查 ZIP 目录', 0, 1)
    const { count, start } = await directoryBounds(zip)
    const reader = new ZipReader(new BoundedArchiveReader(zip), {
      strictness: 'strict', filenameValidation: 'strict', checkCrc32: true, checkOverlappingEntry: true,
      useWebWorkers: false, signal: options.signal,
    })
    try {
      const entries = new Map<string, FileEntry>()
      let headerBytes = 0
      for await (const entry of reader.getEntriesGenerator()) {
        const path = entry.filename
        requireBackup(entries.size < count && !entry.directory && !entry.symlink && !entry.encrypted && !entry.zip64
          && !entry.extraFieldUnicodePath && entry.diskNumberStart === 0
          && ((entry.rawBitFlag ?? 0) & ~0x080e) === 0 && (entry.compressionMethod === 0 || entry.compressionMethod === 8)
          && validPath(path) && rawMatches(entry.rawFilename, path) && !entries.has(path),
        'ZIP 含有重复、不安全或不受支持的条目。')
        requireBackup(entry.uncompressedSize > 0 && entry.uncompressedSize <= (path === MANIFEST ? L.manifestBytes : L.fileBytes),
          'ZIP 中的清单或原件大小超限。')
        if (path !== MANIFEST) headerBytes += entry.uncompressedSize
        requireBackup(headerBytes <= L.totalBytes, 'ZIP 原件总大小超过 128 MiB。')
        entries.set(path, entry)
      }
      const index = entries.get(MANIFEST)
      requireBackup(index && entries.size === count && !reader.digitalSignature?.length, 'ZIP 缺少清单或目录不一致。')
      const manifestBlob = await extract(index, index.uncompressedSize, 'application/json', options)
      let manifest: BackupManifest
      try {
        const json = new TextDecoder('utf-8', { fatal: true }).decode(await manifestBlob.arrayBuffer())
        manifest = validateManifest(JSON.parse(json))
      } catch (error) {
        if (error instanceof BackupError) throw error
        throw new BackupError('备份清单不是有效的 UTF-8 JSON。')
      }
      requireBackup(entries.size === manifest.files.length + 1, 'ZIP 中的原件数量与清单不符。')
      options.onProgress?.('验证并读取原件', 0, manifest.files.length)
      const files: LibraryBackupData['files'] = []
      let actual = 0
      for (const { path, sha256: expectedHash, ...entry } of manifest.files) {
        const member = entries.get(path)
        requireBackup(member && member.uncompressedSize === entry.size, 'ZIP 原件缺失或声明大小与清单不符。')
        const data = await extract(member, Math.min(entry.size, L.totalBytes - actual), entry.type, options)
        actual += data.size
        requireBackup(await sha256(data, options.signal) === expectedHash, '原件 SHA-256 不匹配，备份可能已损坏。')
        files.push({ entry, data, sha256: expectedHash })
        options.onProgress?.('验证并读取原件', files.length, manifest.files.length)
      }
      // Every byte before the central directory must belong to one known entry, never a hidden local record.
      let offset = 0
      for (const member of [...entries.values()].sort((a, b) => a.offset - b.offset)) {
        requireBackup(member.offset === offset, 'ZIP 包含额外、重叠或未列出的内容。')
        offset = physicalEnd(member)
      }
      requireBackup(offset === start, 'ZIP 本地条目与目录边界不符。')
      checkBackupAbort(options.signal)
      return { sections: manifest.sections, files }
    } finally {
      await reader.close()
    }
  }, 'ZIP 无法完整读取或校验失败，可能已损坏或使用了不支持的格式。')
}
