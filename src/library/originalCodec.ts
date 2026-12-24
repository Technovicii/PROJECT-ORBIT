import { maxFileMiB } from './filePolicy'
import LocalCodecWorker from './originalCodec.worker?worker&inline'
import {
  CodecError, checkedRecord, decodeOriginal as decodeHere, prepareOriginal as prepareHere,
  type CodecOptions, type PayloadOriginal,
} from './originalCodecCore'
import type { Job, Reply } from './originalCodec.worker'

export { CodecError, inspectOriginal } from './originalCodecCore'
export type { CodecOptions, LegacyOriginal, PayloadOriginal, StoredOriginal, StorageInfo } from './originalCodecCore'

const WORKER_MIN = 8 * 1024 ** 2
const cancelled = () => new DOMException('操作已取消。', 'AbortError')

/** 同一套本地 codec；仅大文件付线程启动成本。只有未开始计算的启动失败才在本线程重试。 */
function compute<T>(
  size: number, job: Job, o: CodecOptions, here: () => Promise<T>, select: (reply: Reply) => T,
): Promise<T> {
  if (o.signal?.aborted) return Promise.reject(cancelled())
  if (size < WORKER_MIN || typeof Worker !== 'function') return here()
  let worker: Worker
  try { worker = new LocalCodecWorker() } catch { return here() }
  return new Promise((resolve, reject) => {
    let started = false
    const stop = () => {
      o.signal?.removeEventListener('abort', abort)
      worker.onmessage = worker.onerror = worker.onmessageerror = null
      worker.terminate()
    }
    const fail = (error: unknown) => { stop(); reject(error) }
    const abort = () => fail(cancelled())
    o.signal?.addEventListener('abort', abort, { once: true })
    worker.onerror = event => {
      event.preventDefault()
      stop()
      if (!started && !o.signal?.aborted) resolve(here())
      else reject(o.signal?.aborted ? cancelled() : new CodecError('本地处理线程意外停止，未交付文件。'))
    }
    worker.onmessageerror = () => fail(new CodecError('本地处理线程传输失败，未交付文件。'))
    worker.onmessage = ({ data }: MessageEvent<Reply>) => {
      try {
        if (o.signal?.aborted) { abort(); return }
        if (data.kind === 'started') started = true
        else if (data.kind === 'progress') o.onProgress?.(data.phase, data.done, data.total)
        else if (data.kind === 'error') fail(new CodecError(data.message))
        else { const result = select(data); stop(); resolve(result) }
      } catch (error) { fail(error) }
    }
    try { worker.postMessage(job) } catch { fail(new CodecError('无法把原件交给本地处理线程。')) }
  })
}

export function prepareOriginal(id: string, raw: Blob, o: CodecOptions = {}): Promise<PayloadOriginal> {
  if (!(raw instanceof Blob) || raw.size === 0 || raw.size > maxFileMiB * 1024 ** 2) return prepareHere(id, raw, o)
  return compute(raw.size, { mode: 'prepare', id, source: raw, expectedSha256: o.expectedSha256 },
    o, () => prepareHere(id, raw, o), reply => {
      if (reply.kind !== 'prepared') throw new CodecError('本地存储编码结果无效。')
      return reply.record
    })
}

export async function decodeOriginal(record: unknown, logicalSize: number, type: string, o: CodecOptions = {}): Promise<Blob> {
  if (o.signal?.aborted) throw cancelled()
  const row = checkedRecord(record, logicalSize)
  return compute(logicalSize, { mode: 'decode', record: row, size: logicalSize, type },
    o, () => decodeHere(row, logicalSize, type, o), reply => {
      if (reply.kind !== 'decoded') throw new CodecError('本地原件解码结果无效。')
      return reply.data
    })
}
