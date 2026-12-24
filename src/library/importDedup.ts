// Imports only. Restore intentionally preserves every historical id, even identical originals.
import type { Table } from 'dexie'
import { BackupHash } from './backupHash'
import { checkBackupAbort, type BackupOptions } from './backupTypes'
import type { LibraryEntry } from './libraryCatalog'
import { CodecError, decodeOriginal, type PayloadOriginal, type StoredOriginal } from './originalCodec'
import { validDeletedAt, validFingerprint } from './storageStats'

export type ImportOutcome = { kind: 'added' | 'existing' | 'trashed', entry: LibraryEntry }
export class DedupConflictError extends Error {}
type Hooks = {
  entries: Table<LibraryEntry, string>
  originals: Table<StoredOriginal, string>
  transact<T>(mode: 'r' | 'rw', signal: AbortSignal | undefined, work: () => Promise<T>): Promise<T>
  checkedRecord(entry: LibraryEntry, record: StoredOriginal | undefined): StoredOriginal
  withCodecSlot<T>(options: BackupOptions, work: () => Promise<T>): Promise<T>
}

const changed = Symbol('different snapshot')
const chunkSize = 256 * 1024
const attempts = 6
const needsFingerprint = (e: LibraryEntry) => e.storage === undefined && e.payloadRevision === undefined && e.fingerprint === undefined
const conflict = () => new DedupConflictError('同大小的候选原件或指纹无法核实；未跳过、覆盖或写入文件。请保留源文件，检查已有资料后重试。')
const tooBusy = () => new DedupConflictError('资料在其他标签页持续变化，未写入副本。请稍后重试。')

// All new pairs, including a restore reusing a historical id, receive a new payloadRevision.
// A pre-V3 pair may originally have no revision; supported writers never replace its Blob in place.
function samePair(a: LibraryEntry, b: LibraryEntry | undefined): b is LibraryEntry {
  return !!b && a.id === b.id && a.payloadRevision === b.payloadRevision && a.size === b.size
    && a.importedAt === b.importedAt && a.deletedAt === b.deletedAt && a.trashRevision === b.trashRevision
    && a.fingerprint === b.fingerprint && (a.storage === undefined) === (b.storage === undefined)
    && a.storage?.sha256 === b.storage?.sha256 && a.storage?.codec === b.storage?.codec
    && a.storage?.storedSize === b.storage?.storedSize
}
async function equalBytes(a: Blob, b: Blob, options: BackupOptions) {
  if (a.size !== b.size) return false
  for (let at = 0; at < a.size; at += chunkSize) {
    checkBackupAbort(options.signal)
    const end = Math.min(at + chunkSize, a.size)
    const [x, y] = await Promise.all([a.slice(at, end).arrayBuffer(), b.slice(at, end).arrayBuffer()])
    checkBackupAbort(options.signal)
    if (x.byteLength !== end - at || y.byteLength !== end - at) return false
    const right = new Uint8Array(y)
    if (new Uint8Array(x).some((v, i) => v !== right[i])) return false
    options.onProgress?.('逐块核对重复文件', end, a.size)
  }
  return true
}

export function createDedup({ entries, originals, checkedRecord, transact, withCodecSlot }: Hooks) {
  async function current(e: LibraryEntry) {
    const live = await entries.get(e.id)
    if (!samePair(e, live)) throw changed
    try { return { live, row: checkedRecord(live, await originals.get(live.id)) } }
    catch (error) {
      // Keep transient database errors distinguishable from an invalid candidate pair.
      if (error instanceof DOMException || (error instanceof Error && error.name === 'QuotaExceededError')) throw error
      throw conflict()
    }
  }

  async function fillFingerprint(e: LibraryEntry, options: BackupOptions) {
    const { row } = await transact('r', options.signal, () => current(e))
    if (row.format !== 'raw-v1') throw conflict()
    const fingerprint = await withCodecSlot(options, async () => {
      // Legacy originals do not have a historical checksum. This is a new search fingerprint
      // of today's readable bytes, NOT a replacement codec or retroactive integrity baseline.
      const state = new BackupHash(e.size, options.signal)
      for (let start = 0; start < e.size; start += chunkSize) {
        checkBackupAbort(options.signal)
        const end = Math.min(start + chunkSize, e.size)
        const part = new Uint8Array(await row.data.slice(start, end).arrayBuffer())
        if (part.byteLength !== end - start) throw conflict()
        await state.update(part)
        options.onProgress?.('读取旧资料指纹', end, e.size)
      }
      return state.finish()
    })
    await transact('rw', options.signal, async () => {
      await current(e) // metadata + current structured-cloned Blob descriptor, no byte work inside txn
      await entries.update(e.id, { fingerprint })
      checkBackupAbort(options.signal)
    })
  }

  function needsCheck(e: LibraryEntry) {
    // A missing old fingerprint is normal; malformed metadata is not equivalent to a miss.
    if (e.deletedAt !== undefined && !validDeletedAt(e.deletedAt)) return true
    if (e.storage === undefined) return e.payloadRevision !== undefined || !validFingerprint(e.fingerprint)
    const s = e.storage
    return !s || !validFingerprint(s.sha256) || (s.codec !== 'raw' && s.codec !== 'gzip')
      || !Number.isSafeInteger(s.storedSize) || s.storedSize < 1 || s.storedSize > e.size
      || (s.codec === 'raw' && s.storedSize !== e.size)
  }

  function find(size: number, sha256: string) {
    // Compound indexes are deliberately nonunique: restored/historical duplicates are legitimate.
    // The size-only scan returns only ambiguous metadata (invalid or not yet fingerprinted),
    // never scans other sizes or opens any Blob to build this candidate set.
    return Promise.all([
      entries.where('[size+storage.sha256]').equals([size, sha256]).toArray(),
      entries.where('[size+fingerprint]').equals([size, sha256]).toArray(),
      entries.where('size').equals(size).filter(needsCheck).toArray(),
    ]).then(lists => {
      const set = new Map<string, LibraryEntry>()
      for (const list of lists) for (const e of list) set.set(e.id, e)
      return [...set.values()].sort((a, b) =>
        Number(a.deletedAt !== undefined) - Number(b.deletedAt !== undefined) || a.id.localeCompare(b.id))
    })
  }

  async function commitImport(entry: LibraryEntry, record: PayloadOriginal, source: Blob, options: BackupOptions = {}): Promise<ImportOutcome> {
    for (let attempt = 0; attempt < attempts; attempt++) {
      checkBackupAbort(options.signal)
      try {
        let candidates = await transact('r', options.signal, () => find(entry.size, record.sha256))
        const legacy = candidates.filter(needsFingerprint)
        for (const [i, old] of legacy.entries()) {
          options.onProgress?.('核对同大小旧资料，剩余 ' + (legacy.length - i) + ' 份', i, legacy.length)
          await fillFingerprint(old, options)
        }
        if (legacy.length) candidates = await transact('r', options.signal, () => find(entry.size, record.sha256))
        if (candidates.some(needsFingerprint)) throw changed
        if (candidates.some(needsCheck)) throw conflict()
        const match = candidates[0] // in-library before trash; stable across tabs
        if (match) {
          const { row } = await transact('r', options.signal, () => current(match))
          await withCodecSlot(options, async () => {
            try {
              const verified = row.format === 'raw-v1' ? row.data : await decodeOriginal(row, match.size, match.type, options)
              if (!await equalBytes(verified, source, options)) throw conflict()
            } catch (e) {
              checkBackupAbort(options.signal)
              if (e instanceof CodecError) throw conflict()
              throw e
            }
          })
        }
        return await transact('rw', options.signal, async (): Promise<ImportOutcome> => {
          const live = await find(entry.size, record.sha256)
          if (live.length !== candidates.length || live.some((e, i) => !samePair(candidates[i], e))) throw changed
          if (match) {
            const { live: existing } = await current(match)
            checkBackupAbort(options.signal)
            return { kind: existing.deletedAt === undefined ? 'existing' : 'trashed', entry: existing }
          }
          options.onProgress?.('写入资料', 0, 1)
          checkBackupAbort(options.signal)
          await entries.add(entry)
          await originals.add(record)
          options.onProgress?.('写入资料', 1, 1)
          checkBackupAbort(options.signal)
          return { kind: 'added', entry }
        })
      } catch (e) { if (e !== changed) throw e }
    }
    throw tooBusy()
  }

  async function scanLegacy(options: BackupOptions = {}) {
    checkBackupAbort(options.signal)
    const count = () => transact('r', options.signal, () => entries.toCollection().filter(needsFingerprint).count())
    const initial = await count()
    let scanned = 0, cursor: string | undefined
    // Explicit action only. No whole-database Blob collection: 32 metadata rows / one original at a time.
    for (;;) {
      checkBackupAbort(options.signal)
      const after = cursor
      const rows: LibraryEntry[] = await transact('r', options.signal, () => (after === undefined ? entries.orderBy(':id')
        : entries.where(':id').above(after)).limit(32).toArray())
      if (!rows.length) break
      for (const e of rows.filter(needsFingerprint)) {
        checkBackupAbort(options.signal)
        options.onProgress?.('补全旧资料指纹，预计剩余 ' + Math.max(0, initial - scanned) + ' 份', scanned, initial)
        try { await fillFingerprint(e, options); scanned++ } catch (reason) { if (reason !== changed) throw reason }
      }
      cursor = rows[rows.length - 1].id
      if (rows.length < 32) break
    }
    const remaining = await count()
    checkBackupAbort(options.signal)
    return { scanned, remaining }
  }
  return { commitImport, scanLegacy }
}
