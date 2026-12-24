import Dexie, { type Table } from 'dexie'
import { checkBackupAbort } from './backupTypes'
import type { LibraryEntry } from './libraryCatalog'
import type { PayloadOriginal } from './originalCodecCore'

// This database belongs exclusively to restore staging. Never clear or migrate the main catalog.
// Release on navigation/crash is managed by the browser's Web Locks service, not timestamps.
const NAME = 'orbit.library.restore-stage'
type Staged = { id: string, entry: LibraryEntry, record: PayloadOriginal }
type Files = Table<Staged, string>
export class StageError extends Error {}
export const canStageRestore = () => typeof globalThis.navigator?.locks?.request === 'function'

function stageDatabase() {
  const db = new Dexie(NAME)
  db.version(1).stores({ files: 'id' })
  return { db, files: db.table<Staged, string>('files') }
}

async function sweepFiles() {
  if (typeof indexedDB.databases === 'function'
    && !(await indexedDB.databases()).some(database => database.name === NAME)) return
  const { db, files } = stageDatabase()
  try { await files.clear() } finally { db.close() }
}

/** Do not delete an active job. A background pass also covers a closing/crashed tab whose
 * browser-managed lock has not been released at the instant the next page starts. */
let deferredSweep: Promise<void> | undefined
export async function cleanupRestoreStage() {
  if (!canStageRestore()) return
  const available = await navigator.locks.request(NAME, { ifAvailable: true }, async lock => {
    if (!lock) return false
    await sweepFiles()
    return true
  })
  if (!available && !deferredSweep) {
    // Do not await a live tab's open preview: ordinary library and concurrent user requests remain
    // responsive. Upon its release/crash we can remove only the abandoned stage, under the same lock.
    deferredSweep = navigator.locks.request(NAME, sweepFiles).catch(() => {}).finally(() => { deferredSweep = undefined })
  }
}

const startupSweep = cleanupRestoreStage().catch(() => {
  // Unavailable or transient storage permissions must not disable the ordinary library. The next
  // restore requires successful cleanup under the lock before accepting any bytes.
})

type RestoreStage = {
  run<T>(operation: (files: Files) => Promise<T>, final?: boolean): Promise<T>
  dispose(): Promise<void>
}
export async function openStage(signal?: AbortSignal): Promise<RestoreStage> {
  if (!canStageRestore()) throw new StageError('当前浏览器不支持跨页暂存保护，不能恢复大容量备份。请使用支持 Web Locks 的浏览器。')
  await startupSweep
  checkBackupAbort(signal)
  let ready!: (stage: RestoreStage) => void, setupFailure!: (reason: unknown) => void
  const started = new Promise<RestoreStage>((resolve, reject) => { ready = resolve; setupFailure = reject })
  let release!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  const lease = navigator.locks.request(NAME, { ifAvailable: true }, async lock => {
    if (!lock) throw new StageError('另一个页面正在恢复或清理暂存。请先完成或取消该操作，然后重试。')
    const { db, files } = stageDatabase()
    let busy: Promise<unknown> | undefined, finished = false, closing = false
    try {
      checkBackupAbort(signal)
      await files.clear() // mandatory recovery for any abandoned session
      checkBackupAbort(signal)
      ready({
        async run(operation, final = false) {
          if (finished || closing || busy) throw new StageError('恢复步骤已结束或尚未完成，请勿重复操作。')
          // Exactly one active operation. Poison the entire session on failure: verified prefixes
          // must never be committed after a later member fails or is cancelled.
          const active = Promise.resolve().then(() => operation(files))
          busy = active
          try {
            const result = await active
            if (final) finished = true
            return result
          } catch (error) { finished = true; throw error }
          finally { busy = undefined }
        },
        async dispose() {
          closing = true
          try { await busy } catch { /* the caller receives the original failure */ }
          release()
          await lease // includes clearing + closing the staging database, and releasing the lock
        },
      })
      await held // public preview may remain open until the owner decides
      await files.clear()
    } finally { db.close() }
  })
  // Setup/mandatory sweep errors reject started; cleanup errors are reported to dispose(), never
  // reinterpret a previously committed target as failed. Startup/next restore also retries cleanup.
  void lease.catch(setupFailure)
  return started
}
