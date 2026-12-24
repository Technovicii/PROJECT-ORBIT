import { maxFileMiB } from './filePolicy'
import type { LogicalEntry, LibrarySection } from './libraryCatalog'

const MiB = 1024 ** 2
export const BACKUP_LIMITS = {
  files: 1000, sections: 1000, fileBytes: maxFileMiB * MiB,
  totalBytes: 128 * MiB, archiveBytes: 135 * MiB, manifestBytes: 2 * MiB,
} as const

// V1 limits remain part of its contract. V2 still fits one ZIP32 volume, including
// the bounded 2 MiB manifest, directory, headers and worst-case DEFLATE overhead.
export const STREAM_BACKUP_LIMITS = {
  ...BACKUP_LIMITS, totalBytes: 1024 * MiB, archiveBytes: 1040 * MiB,
} as const

/** Storage-neutral logical original, not a database row or an encoded storage blob. */
export type LibraryBackupData = {
  sections: LibrarySection[]
  files: { entry: LogicalEntry, data: Blob, sha256?: string }[]
}
export type BackupOptions = {
  signal?: AbortSignal
  onProgress?: (phase: string, done: number, total: number) => void
}

export class BackupError extends Error {}
export function requireBackup(condition: unknown, message: string): asserts condition {
  if (!condition) throw new BackupError(message)
}
export function checkBackupAbort(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException('操作已取消。', 'AbortError')
}
