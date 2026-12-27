// Processing-specific decoded image/PDF budgets live alongside their decoders.
// These limits apply to finished results, not the (possibly much larger) decoded working set.
const MiB = 1024 ** 2
export const MEDIA_LIMITS = Object.freeze({
  maxEntries: 512,
  maxOutputBytes: 128 * MiB,
  maxArchiveBytes: 129 * MiB, // STORE plus two UTF-8 file names and small headers per entry
  maxDownloadBytes: 64 * MiB,
  maxPendingDownloadBytes: 128 * MiB,
  maxPendingDownloads: 16,
  nameBytes: 160,
  chunkBytes: 256 * 1024,
  downloadHoldMs: 30_000,
})
