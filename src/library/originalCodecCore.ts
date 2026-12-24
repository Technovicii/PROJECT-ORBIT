import { maxFileMiB } from './filePolicy'

export type LegacyOriginal = { id: string, format: 'raw-v1', data: Blob }
export type PayloadOriginal = {
  id: string, format: 'payload-v2', codec: 'raw' | 'gzip', logicalSize: number, storedSize: number,
  sha256: string, data: Blob,
}
export type StoredOriginal = LegacyOriginal | PayloadOriginal
export type StorageInfo = {
  codec: 'legacy-raw' | PayloadOriginal['codec'], logicalSize: number, storedSize: number, sha256: string | null,
}
export type CodecOptions = {
  signal?: AbortSignal
  onProgress?: (phase: string, done: number, total: number) => void
  expectedSha256?: string // 恢复时传入已由 V1 清单校验的逻辑原件摘要。
}
export class CodecError extends Error {}
class TransformFailed extends Error {} // 只有压缩/解压器本身失败时才可放弃本次压缩尝试。

const LIMIT = maxFileMiB * 1024 ** 2
const MIN_INPUT = 4096, MIN_SAVING = 1024, MIN_RATIO = .10, CODEC_MARGIN = 32
const SAMPLE_PART = 16 * 1024, ENCODE_CHUNK = 256 * 1024, DECODE_CHUNK = 16 * 1024
const DAMAGED = '原件不完整、编码不受支持或完整性校验失败。未交付文件，也未修改资料；可尝试从已验证的独立备份恢复。'

function checkAbort(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException('操作已取消。', 'AbortError')
}
function progress(o: CodecOptions, phase: string, done: number, total: number) {
  checkAbort(o.signal)
  o.onProgress?.(phase, done, total)
  checkAbort(o.signal)
}
function validSize(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= LIMIT
}
function validHash(value: unknown): value is string {
  return typeof value === 'string' && value.length === 64 && /^[0-9a-f]{64}$/u.test(value)
}

export function checkedRecord(record: unknown, size: number): StoredOriginal {
  if (!validSize(size) || !record || typeof record !== 'object') throw new CodecError(DAMAGED)
  const r = record as Record<string, unknown>
  if (typeof r.id !== 'string' || !r.id || !(r.data instanceof Blob) || !validSize(r.data.size)) throw new CodecError(DAMAGED)
  if (r.format === 'raw-v1' && r.data.size === size && Object.keys(r).every(k => ['id', 'format', 'data'].includes(k))) {
    return { id: r.id, format: 'raw-v1', data: r.data }
  }
  if (r.format !== 'payload-v2' || (r.codec !== 'raw' && r.codec !== 'gzip')
    || r.logicalSize !== size || r.storedSize !== r.data.size || r.storedSize > size
    || (r.codec === 'raw' && r.storedSize !== size) || !validHash(r.sha256)) throw new CodecError(DAMAGED)
  return { id: r.id, format: 'payload-v2', codec: r.codec, logicalSize: size, storedSize: r.data.size, sha256: r.sha256, data: r.data }
}

/** 只检查描述和 Blob.size；不把这一步冒充已校验磁盘字节。 */
export function inspectOriginal(record: unknown, logicalSize: number): StorageInfo {
  const r = checkedRecord(record, logicalSize)
  return r.format === 'raw-v1'
    ? { codec: 'legacy-raw', logicalSize, storedSize: r.data.size, sha256: null }
    : { codec: r.codec, logicalSize, storedSize: r.storedSize, sha256: r.sha256 }
}

async function readBytes(data: Blob, o: CodecOptions): Promise<ArrayBuffer> {
  checkAbort(o.signal)
  let buffer: ArrayBuffer
  try { buffer = await data.arrayBuffer() } catch {
    checkAbort(o.signal)
    throw new CodecError('无法读取原件字节，操作已停止。请检查源文件或已验证的独立备份。')
  }
  checkAbort(o.signal)
  if (buffer.byteLength !== data.size) throw new CodecError('原件读取不完整，操作已停止。')
  return buffer
}
async function digest(bytes: ArrayBuffer, o: CodecOptions) {
  progress(o, '校验 SHA-256', 0, bytes.byteLength)
  if (!globalThis.crypto?.subtle) throw new CodecError('当前环境无法计算 SHA-256，请在本机 localhost 或安全连接中重试。')
  let hash: ArrayBuffer
  try { hash = await crypto.subtle.digest('SHA-256', bytes) } catch {
    checkAbort(o.signal)
    throw new CodecError('无法计算原件 SHA-256，操作已停止。')
  }
  if (hash.byteLength !== 32) throw new CodecError('SHA-256 计算结果无效，操作已停止。')
  progress(o, '校验 SHA-256', bytes.byteLength, bytes.byteLength)
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('')
}

/** 原生流控制背压；消费每个输出块前检查实际字节数，不用声明长度分配输出。 */
async function transform(
  data: Blob, mode: 'encode' | 'decode', budget: number, o: CodecOptions,
  onInput?: (done: number) => void,
): Promise<Blob | null> {
  checkAbort(o.signal)
  let native: CompressionStream | DecompressionStream
  try { native = mode === 'encode' ? new CompressionStream('gzip') : new DecompressionStream('gzip') } catch {
    throw new TransformFailed()
  }
  const step = mode === 'encode' ? ENCODE_CHUNK : DECODE_CHUNK
  let pos = 0, sourceFailure: { error: unknown } | undefined
  const source = new ReadableStream<Uint8Array<ArrayBuffer>>({
    async pull(controller) {
      try {
        const end = Math.min(pos + step, data.size)
        const chunk = await readBytes(data.slice(pos, end), o)
        controller.enqueue(new Uint8Array(chunk))
        pos = end
        onInput?.(pos)
        if (pos === data.size) controller.close()
      } catch (error) {
        sourceFailure = { error }
        controller.error(error)
      }
    },
  }, { highWaterMark: 0 })
  const reader = source.pipeThrough(native, { signal: o.signal }).getReader()
  const parts: Blob[] = []
  // 分批成为 Blob；避免最终一次在 UI 线程把整个解压结果的 Uint8Array 复制进 Blob。
  let batch: Uint8Array<ArrayBuffer>[] = [], batchSize = 0, lastYield = performance.now()
  const flush = () => {
    if (batchSize) parts.push(new Blob(batch))
    batch = []
    batchSize = 0
  }
  let written = 0, ended = false
  try {
    for (;;) {
      checkAbort(o.signal)
      let result: ReadableStreamReadResult<Uint8Array<ArrayBuffer>>
      try { result = await reader.read() } catch {
        checkAbort(o.signal)
        if (sourceFailure) throw sourceFailure.error
        throw new TransformFailed()
      }
      checkAbort(o.signal)
      if (result.done) { ended = true; break }
      written += result.value.byteLength
      if (written > budget) return null
      batch.push(result.value)
      batchSize += result.value.byteLength
      if (batchSize >= 1024 ** 2) {
        flush()
        if (performance.now() - lastYield > 12) {
          await new Promise<void>(resolve => setTimeout(resolve, 0))
          lastYield = performance.now()
        }
      }
    }
    flush()
    return new Blob(parts)
  } finally {
    // 低收益、异常膨胀或取消时也停止上游，而不是继续解码并丢弃输出。
    if (!ended) await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

async function snapshotSource(raw: Blob, o: CodecOptions) {
  progress(o, '读取原件', 0, raw.size)
  const bytes = await readBytes(raw, o)
  progress(o, '读取原件', raw.size, raw.size)
  const sha256 = await digest(bytes, o)
  if (o.expectedSha256 !== undefined && o.expectedSha256 !== sha256) throw new CodecError(DAMAGED)
  // 基线与独立 Blob 来自同一份字节；即使原始 File 之后移走也不依赖磁盘文件。
  const chunks: Blob[] = []
  let lastYield = performance.now()
  for (let offset = 0; offset < bytes.byteLength; offset += 1024 ** 2) {
    const view = new Uint8Array(bytes, offset, Math.min(1024 ** 2, bytes.byteLength - offset))
    chunks.push(new Blob([view]))
    if (performance.now() - lastYield > 12) {
      await new Promise<void>(resolve => setTimeout(resolve, 0))
      checkAbort(o.signal)
      lastYield = performance.now()
    }
  }
  const data = new Blob(chunks, { type: raw.type })
  if (data.size !== raw.size) throw new CodecError('原件副本长度不符，操作已停止。')
  return { data, sha256 }
}

async function promisingSample(raw: Blob, o: CodecOptions) {
  if (raw.size <= SAMPLE_PART * 3) return true // 小候选直接试一次，不先压缩整份样本两遍。
  const middle = Math.floor((raw.size - SAMPLE_PART) / 2)
  const sample = new Blob([raw.slice(0, SAMPLE_PART), raw.slice(middle, middle + SAMPLE_PART), raw.slice(-SAMPLE_PART)])
  // MIME 只是成本提示。Office/ZIP/图像要有更强的内容收益信号，不一律跳过。
  const oftenPacked = /^(image\/(jpeg|png|webp|avif|heic)|application\/(zip|x-zip-compressed|vnd\.openxmlformats-))/u.test(raw.type)
  progress(o, '评估压缩收益', 0, sample.size)
  return !!await transform(sample, 'encode', Math.floor(sample.size * (oftenPacked ? .85 : .92)), o,
    done => progress(o, '评估压缩收益', done, sample.size))
}

export async function prepareOriginal(id: string, raw: Blob, o: CodecOptions = {}): Promise<PayloadOriginal> {
  checkAbort(o.signal)
  if (!(raw instanceof Blob) || !validSize(raw.size)) throw new CodecError('原件必须非空，且不能超过单文件大小上限。')
  const { data, sha256 } = await snapshotSource(raw, o)
  const plain: PayloadOriginal = { id, format: 'payload-v2', codec: 'raw', logicalSize: data.size, storedSize: data.size, sha256, data }
  checkAbort(o.signal)
  if (data.size < MIN_INPUT || typeof CompressionStream !== 'function' || typeof DecompressionStream !== 'function') return plain
  try {
    if (await promisingSample(data, o)) {
      const budget = data.size - CODEC_MARGIN - Math.max(MIN_SAVING, Math.ceil(data.size * MIN_RATIO))
      progress(o, '无损压缩', 0, data.size)
      const packed = await transform(data, 'encode', budget, o, done => progress(o, '无损压缩', done, data.size))
      if (packed && packed.size > 0) {
        progress(o, '校验压缩副本', 0, packed.size)
        const restored = await transform(packed, 'decode', data.size, o, done => progress(o, '校验压缩副本', done, packed.size))
        if (restored?.size === data.size && await digest(await readBytes(restored, o), o) === sha256) {
          checkAbort(o.signal)
          return { ...plain, codec: 'gzip', storedSize: packed.size, data: packed }
        }
      }
    }
  } catch (error) {
    checkAbort(o.signal)
    if (!(error instanceof TransformFailed)) throw error // 不吞源读取/摘要错误或取消。
  }
  checkAbort(o.signal)
  return plain
}

export async function decodeOriginal(record: unknown, logicalSize: number, type: string, o: CodecOptions = {}): Promise<Blob> {
  checkAbort(o.signal)
  const r = checkedRecord(record, logicalSize)
  let logical: Blob | null = r.data
  if (r.format === 'payload-v2' && r.codec === 'gzip') {
    if (typeof DecompressionStream !== 'function') throw new CodecError('当前浏览器不能解码 gzip 原件，请使用支持解压的浏览器。资料未修改。')
    try {
      progress(o, '解压原件', 0, r.storedSize)
      logical = await transform(r.data, 'decode', logicalSize, o, done => progress(o, '解压原件', done, r.storedSize))
    } catch (error) {
      if (error instanceof TransformFailed) throw new CodecError(DAMAGED)
      throw error
    }
  }
  if (!logical || logical.size !== logicalSize) throw new CodecError(DAMAGED)
  const bytes = await readBytes(logical, o)
  if (r.format === 'payload-v2' && await digest(bytes, o) !== r.sha256) throw new CodecError(DAMAGED)
  checkAbort(o.signal)
  // 交付已读取的同一批字节；raw-v1 仅验证可读性和长度，绝不据此补写历史摘要。
  return logical.slice(0, logicalSize, type) // DB Blob/本次解码 Blob 均不可变，无须再复制整件。
}
