import { BlobReader, ZipWriter } from '@zip.js/zip.js/lib/zip-core-custom.js'
import { MEDIA_LIMITS as L } from './limits.ts'
import { conflictsWithSource, safeOutputName, uniqueOutputNames } from './names.ts'

export type MediaEntry = Readonly<{name: string; blob: Blob}>
type Options = {
  entries: readonly MediaEntry[]
  sourceNames?: readonly string[]
  zipName?: string
  forceZip?: boolean
  signal?: AbortSignal
  onProgress?: (finished: number, total: number) => void
}
export type MediaExportResult = 'saved' | 'downloaded' | 'cancelled'
type Chunk = Uint8Array<ArrayBuffer>
type Disk = { write(data: Chunk | Blob): Promise<void>; close(): Promise<void>; abort(): Promise<void> }
type Handle = { name: string; createWritable(): Promise<Disk> }
type Picker = (opts: { suggestedName: string; types: {description:string;accept:Record<string,string[]>}[];
  excludeAcceptAllOption: boolean }) => Promise<Handle>
const mime = new Map([['.jpg','image/jpeg'],['.jpeg','image/jpeg'],['.png','image/png'],['.webp','image/webp'],
  ['.pdf','application/pdf'],['.zip','application/zip']])
const ext = (name:string) => name.slice(name.lastIndexOf('.')).toLowerCase()
const namedError = (e:unknown, n:string) => e instanceof Error && e.name === n

function plan(o: Options) {
  if (!o.entries.length || o.entries.length > L.maxEntries) throw Error('请选择 1 至 ' + L.maxEntries + ' 项已完成的结果。')
  const sourceNames = [...(o.sourceNames ?? [])]
  const names = uniqueOutputNames(o.entries.map(x => x.name),sourceNames)
  let bytes = 0
  const entries = o.entries.map(({blob},i) => {
    if (!(blob instanceof Blob) || !blob.size || !mime.has(ext(names[i]))) throw Error('结果为空或格式不支持，未导出。')
    bytes += blob.size
    if (!Number.isSafeInteger(bytes) || bytes > L.maxOutputBytes) throw Error('结果总量超过 128 MiB，请减少文件或分批导出。')
    return {name:names[i],blob}
  })
  const zip = !!o.forceZip || entries.length > 1
  let name = entries[0].name
  if (zip) {
    const proposed = safeOutputName(o.zipName ?? '工作台结果.zip')
    name = uniqueOutputNames([/\.zip$/iu.test(proposed) ? proposed : proposed + '.zip'],sourceNames)[0]
  }
  // STORE only: conservative headers + two UTF-8 names. Recheck every real chunk as well.
  const bound = bytes + (zip ? 256 + entries.reduce((n,e)=>n + 160 + 2 * new TextEncoder().encode(e.name).length,0) : 0)
  if (bound > L.maxArchiveBytes) throw Error('ZIP 预计超过上限，请分批导出。')
  return { entries, name, zip, bound, sourceNames }
}

let reservedBytes = 0, reservedCount = 0
function reserveDownload(bytes: number) {
  if (bytes > L.maxDownloadBytes) throw Error('普通下载最多 64 MiB；请分批导出，或换用支持流式另存为的浏览器。')
  if (reservedCount >= L.maxPendingDownloads || bytes > L.maxPendingDownloadBytes - reservedBytes)
    throw Error('浏览器仍在接收上次下载，请稍后重试或分批导出。')
  reservedCount++; reservedBytes += bytes
  let released = false
  return () => { if (!released) { reservedCount--; reservedBytes -= bytes; released = true } }
}

function deliver(blob: Blob, name: string, release: () => void) {
  const url = URL.createObjectURL(blob), a = document.createElement('a')
  let token: number | undefined
  const cleanup = () => {
    if (token !== undefined) window.clearTimeout(token)
    window.removeEventListener('pagehide',cleanup)
    URL.revokeObjectURL(url); release()
  }
  try {
    a.href = url; a.download = name; document.body.append(a); a.click()
    // Download API has no delivery receipt. Keep the URL alive until the browser consumes it.
    window.addEventListener('pagehide',cleanup,{once:true}); token = window.setTimeout(cleanup,L.downloadHoldMs)
  } catch (e) { cleanup(); throw e }
  finally { a.remove() }
}

/** Call directly in the save button handler (before any await). Never open a destination during processing. */
export async function exportMedia(o: Options): Promise<MediaExportResult> {
  const signal = o.signal ?? new AbortController().signal
  if (signal.aborted) return 'cancelled'
  const p = plan(o), suffix = ext(p.name)
  const picker = (window as Window & {showSaveFilePicker?:Picker}).showSaveFilePicker
  let disk: Disk | undefined, release: (()=>void) | undefined
  let committing = false, committed = false
  const progress = (n:number) => { signal.throwIfAborted(); o.onProgress?.(n,p.entries.length); signal.throwIfAborted() }
  try {
    if (typeof picker === 'function') {
      let h:Handle | undefined, unsupported = false
      try {
        // Deliberately before the first awaited ZIP import/encoding/work callback.
        h = await picker.call(window,{suggestedName:p.name,excludeAcceptAllOption:true,
          types:[{description:p.zip?'ZIP 结果包':'工作台结果',accept:{[mime.get(suffix)!]:[suffix]}}]})
      } catch(e) {
        if (namedError(e,'AbortError') || signal.aborted) return 'cancelled'
        // Lack of implementation permits normal download. Refusal/security/I/O failures do not.
        if (!namedError(e,'NotSupportedError')) throw e
        unsupported = true
      }
      signal.throwIfAborted()
      if (!unsupported) {
        if (!h || typeof h.createWritable !== 'function') throw Error('无法取得保存位置，未写入结果。')
        if (typeof h.name !== 'string' || h.name !== safeOutputName(h.name) || ext(h.name)!==suffix)
          throw Error('目标文件名或扩展名不匹配，请另选安全文件名。')
        if (conflictsWithSource(h.name,p.sourceNames)) throw Error('目标与导入原件同名，请另存为新文件。')
        disk = await h.createWritable()
      }
    }
    signal.throwIfAborted()
    if (!disk) release = reserveDownload(p.bound)
    progress(0)
    let ready:Blob | undefined
    if (p.zip) {
      let actual = 0
      // Snapshot fallback chunks immediately: partial ZIP bytes are private until the final directory exists.
      const pieces: Blob[] = []
      const destination = new WritableStream<Chunk>({
        async write(chunk) {
          signal.throwIfAborted()
          actual += chunk.byteLength
          if (actual > p.bound || (!disk && actual > L.maxDownloadBytes)) throw Error('ZIP 实际大小超过上限，请分批导出。')
          if (disk) await disk.write(chunk)
          else if (chunk.length) pieces.push(new Blob([chunk]))
        },
      })
      const archive = new ZipWriter(destination, {level:0,zip64:false,extendedTimestamp:false,
        useWebWorkers:false,bufferedWrite:false,dataDescriptor:true,dataDescriptorSignature:true})
      for (const [i,item] of p.entries.entries()) {
        signal.throwIfAborted()
        const added = await archive.add(item.name,new BlobReader(item.blob),{level:0,signal})
        if (added.uncompressedSize !== item.blob.size) throw Error('ZIP 成员长度不符，未完成导出。')
        progress(i+1)
      }
      await archive.close()
      signal.throwIfAborted()
      if (!disk) ready = new Blob(pieces,{type:'application/zip'})
      pieces.length = 0
    } else {
      const blob = p.entries[0].blob
      if (disk) for (let i=0; i<blob.size; i+=L.chunkBytes) {
        signal.throwIfAborted(); await disk.write(blob.slice(i,i+L.chunkBytes))
      }
      else ready = blob
      progress(1)
    }
    signal.throwIfAborted()
    if (disk) {
      // Closing publishes the atomic replacement. Once started it cannot truthfully be reported as cancelled.
      committing = true; await disk.close(); committed = true
      return 'saved'
    }
    deliver(ready!,p.name,release!)
    release = undefined // URL cleanup now owns this reservation.
    return 'downloaded'
  } catch (e) {
    if (!committing && signal.aborted) return 'cancelled'
    if (namedError(e,'QuotaExceededError') || namedError(e,'NotReadableError')) throw Error('读取或写入失败，请检查可用磁盘空间并重试。',{cause:e})
    throw e
  } finally {
    if (disk && !committed) await disk.abort().catch(()=>{})
    release?.()
  }
}
