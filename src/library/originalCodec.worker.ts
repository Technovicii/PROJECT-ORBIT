import { CodecError, decodeOriginal, prepareOriginal, type PayloadOriginal, type StoredOriginal } from './originalCodecCore'

export type Job =
  | { mode: 'prepare', id: string, source: Blob, expectedSha256?: string }
  | { mode: 'decode', record: StoredOriginal, size: number, type: string }
export type Reply =
  | { kind: 'started' }
  | { kind: 'progress', phase: string, done: number, total: number }
  | { kind: 'prepared', record: PayloadOriginal }
  | { kind: 'decoded', data: Blob }
  | { kind: 'error', message: string }
const reply = (message: Reply) => postMessage(message)

// 没有数据库、网络或文件系统访问；这个本地线程只返回纯计算结果。
self.onmessage = async ({ data: job }: MessageEvent<Job>) => {
  reply({ kind: 'started' })
  let lastPhase = '', lastAt = 0
  const onProgress = (phase: string, done: number, total: number) => {
    const now = performance.now()
    if (phase !== lastPhase || done === 0 || done === total || now - lastAt >= 64) {
      reply({ kind: 'progress', phase, done, total })
      lastPhase = phase
      lastAt = now
    }
  }
  try {
    if (job.mode === 'prepare') {
      const record = await prepareOriginal(job.id, job.source, { expectedSha256: job.expectedSha256, onProgress })
      reply({ kind: 'prepared', record })
    } else {
      const data = await decodeOriginal(job.record, job.size, job.type, { onProgress })
      reply({ kind: 'decoded', data })
    }
  } catch (error) {
    reply({ kind: 'error', message: error instanceof CodecError ? error.message : '本地原件处理失败，未交付文件。' })
  }
}
