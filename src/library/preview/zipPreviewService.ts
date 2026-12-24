import { ZipReader, type Entry, type FileEntry } from '@zip.js/zip.js/lib/zip-core-custom.js'
import { BoundedArchiveReader } from '../backupArchive'
import { ZIP_LIMITS as L } from './zipLimits'

export type ZipMember = {path: string, name: string, directory: boolean, size?: number, compressed?: number, blocked?: string}
export type ZipIndex = {items: ZipMember[], children: Map<string, ZipMember[]>, extract(path: string, signal: AbortSignal): Promise<File>, close(): Promise<void>}
class ZipError extends Error {}
function insist(ok: unknown, reason: string): asserts ok { if (!ok) throw new ZipError(reason) }
function boundedOperation(parent: AbortSignal) {
  const controller = new AbortController()
  const end = performance.now() + L.operationMs
  const timeout = () => controller.abort(new ZipError('ZIP 处理超时，请下载原始 ZIP。'))
  const abort = () => controller.abort(parent.reason)
  parent.addEventListener('abort', abort, {once:true})
  if (parent.aborted) abort()
  const timer = setTimeout(timeout, L.operationMs)
  return {signal:controller.signal, check() {
    if (performance.now() >= end && !controller.signal.aborted) timeout()
    controller.signal.throwIfAborted()
  }, finish() { clearTimeout(timer); parent.removeEventListener('abort', abort) }}
}
function fail(error: unknown, signal: AbortSignal): never {
  signal.throwIfAborted()
  if (error instanceof ZipError) throw error
  throw new ZipError('ZIP 损坏、不受支持或校验失败，未交付条目。')
}
// Accept an ordinary single-volume ZIP32, with or without a bounded ZIP comment.
async function bounds(blob: Blob) {
  insist(blob.size >= 22 && blob.size <= L.archiveBytes, 'ZIP 无效或超过 32 MiB 浏览上限。')
  const start = Math.max(0, blob.size - 22 - 0xffff)
  const v = new DataView(await blob.slice(start).arrayBuffer())
  let found: { count:number, central:number } | undefined
  for (let at=v.byteLength-22; at>=0; at--) {
    if (v.getUint32(at,true)!==0x06054b50 || at+22+v.getUint16(at+20,true)!==v.byteLength) continue
    const n=v.getUint16(at+10,true), size=v.getUint32(at+12,true), central=v.getUint32(at+16,true)
    insist(!found && !v.getUint16(at+4,true) && !v.getUint16(at+6,true) && v.getUint16(at+8,true)===n
      && n<=L.entries && size<=L.directoryBytes && size>=46*n && central+size===start+at
      && (n>0 || (central===0 && size===0)), 'ZIP 目录有歧义、超限或为分卷 / ZIP64 格式。')
    found={count:n,central}
  }
  insist(found,'找不到受支持的 ZIP32 目录。')
  return found
}
function pathParts(e: Entry) {
  insist(!e.extraFieldUnicodePath && e.rawFilename.length<=L.pathBytes, 'ZIP 路径过长或使用不支持的名称别名。')
  let decoded: string
  try { decoded = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(e.rawFilename) }
  catch { throw new ZipError('ZIP 文件名编码不支持，请使用 UTF-8 文件名。') }
  insist(decoded===e.filename && e.directory===decoded.endsWith('/'), 'ZIP 文件名或目录标记有歧义。')
  return validateZipPath(decoded,e.directory)
}

/** Validate display/download components without ever resolving an untrusted path on disk. */
export function validateZipPath(decoded:string, directory:boolean) {
  const parts=(directory ? decoded.slice(0,-1) : decoded).split('/')
  insist(parts.length<=L.depth,'ZIP 目录层级超限。')
  for (const part of parts) {
    const n=part.normalize('NFKC')
    // Control characters and bidi overrides are unsafe even for a download basename.
    insist(n && n!=='.' && n!=='..' && new TextEncoder().encode(part).length<=255
      && !/%(?:00|25|2e|2f|5c)|[∕⁄]/iu.test(n)
      // oxlint-disable-next-line no-control-regex
      && !/[\\/<>:"|?*\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ufeff]/u.test(n)
      && !/[. ]$/u.test(n) && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(n),
    'ZIP 含不安全、系统保留或不明确的路径。')
  }
  return parts
}
function memberBlock(e: Entry) {
  if (e.encrypted || ((e.rawBitFlag ?? 0)&0x41)) return '加密条目不支持'
  if ((e.compressionMethod!==0 && e.compressionMethod!==8) || ((e.rawBitFlag??0)&~0x080e)!==0) return '压缩算法或标志不支持'
  if (e.uncompressedSize>L.memberBytes) return '条目超过 16 MiB'
  if (e.uncompressedSize>Math.max(1,e.compressedSize)*L.ratio) return '压缩比超过安全限制'
  if (e.compressionMethod===0 && e.compressedSize!==e.uncompressedSize) return 'STORE 条目大小不一致'
  return undefined
}
// Enforce the extent of this entry *before* asking the decoder to read compressed bytes.
// Do not walk every local header or inflate unrelated files to display the catalog.
async function localBounds(blob:Blob,e:FileEntry,end:number) {
  const v=new DataView(await blob.slice(e.offset,e.offset+30).arrayBuffer())
  insist(v.byteLength===30 && v.getUint32(0,true)===0x04034b50 && v.getUint16(6,true)===e.rawBitFlag
    && v.getUint16(8,true)===e.compressionMethod && v.getUint16(26,true)===e.rawFilename.length,
  'ZIP 本地记录与索引冲突。')
  const payload=e.offset+30+v.getUint16(26,true)+v.getUint16(28,true)
  const dataEnd=payload+e.compressedSize
  const descriptor=Boolean((e.rawBitFlag??0)&8)
  insist(dataEnd<=end && (!descriptor ? end===dataEnd : end-dataEnd===12 || end-dataEnd===16),
    'ZIP 数据范围重叠、不连续或描述符有误。')
  if (!descriptor) {
    insist(v.getUint32(14,true)===e.crc32 && v.getUint32(18,true)===e.compressedSize && v.getUint32(22,true)===e.uncompressedSize,
      'ZIP 本地长度或 CRC 与索引不一致。')
  } else {
    const d=new DataView(await blob.slice(dataEnd,end).arrayBuffer()), off=d.byteLength-12
    insist((!off || d.getUint32(0,true)===0x08074b50) && d.getUint32(off,true)===e.crc32
      && d.getUint32(off+4,true)===e.compressedSize && d.getUint32(off+8,true)===e.uncompressedSize,
      'ZIP 数据描述符与索引不一致。')
  }
}

export async function openZipPreview(blob: Blob, parent: AbortSignal): Promise<ZipIndex> {
  const op=boundedOperation(parent)
  const reader=new ZipReader(new BoundedArchiveReader(blob),{
    strictness:'strict',filenameValidation:'strict',checkCrc32:true,checkOverlappingEntry:true,useWebWorkers:false,
  })
  try {
    op.check()
    const {central,count}=await bounds(blob)
    const entries=new Map<string,Entry>(), nodes=new Map<string,ZipMember>(), aliases=new Map<string,string>()
    for await (const e of reader.getEntriesGenerator({signal:op.signal})) {
      op.check()
      const expectedType=e.directory ? 0x4000 : 0x8000
      const types=[(e.externalFileAttributes>>>16)&0xf000,(e.unixMode??0)&0xf000]
      insist(entries.size<count && !e.zip64 && !e.extraFieldZip64 && e.diskNumberStart===0 && !e.symlink
        && !(e.externalFileAttributes & 0x408) && types.every(t=>!t || t===expectedType), 'ZIP 数量异常、含链接、特殊文件或不支持的 ZIP64 / 分卷结构。')
      insist(Number.isSafeInteger(e.offset) && e.offset>=0 && Number.isSafeInteger(e.compressedSize)
        && e.compressedSize>=0 && Number.isSafeInteger(e.uncompressedSize) && e.uncompressedSize>=0
        && (!e.directory || e.uncompressedSize===0),'ZIP 条目大小或位置无效。')
      const parts=pathParts(e), full=parts.join('/')
      insist(!entries.has(full), 'ZIP 有重复路径。')
      entries.set(full,e)
      let path=''
      for (let i=0;i<parts.length;i++) {
        path+=(i?'/':'')+parts[i]
        const dir=i<parts.length-1 || e.directory
        const key=path.normalize('NFKC').toLowerCase()
        const alias=aliases.get(key), old=nodes.get(path)
        insist((alias===undefined || alias===path) && (!old || old.directory===dir), 'ZIP 包含规范化名称或文件与目录冲突。')
        if (!old) {
          insist(nodes.size<L.treeNodes,'ZIP 树节点数量超限。')
          aliases.set(key,path)
          nodes.set(path,{path,name:parts[i],directory:dir,...(!dir && {size:e.uncompressedSize,compressed:e.compressedSize,blocked:memberBlock(e)})})
        }
      }
    }
    op.check()
    insist(entries.size===count && !reader.digitalSignature?.length, 'ZIP 索引数量或末尾记录无效。')
    const boundsMap=new Map<number,number>()
    const physical=[...entries.values()].sort((a,b)=>a.offset-b.offset)
    for (let i=0;i<physical.length;i++) {
      const e=physical[i],end=physical[i+1]?.offset??central
      insist((i || e.offset===0) && e.offset+30+e.rawFilename.length+e.compressedSize<=end,'ZIP 记录重叠或超出边界。')
      boundsMap.set(e.offset,end)
    }
    const items=[...nodes.values()], children=new Map<string,ZipMember[]>()
    for (const item of items) {
      const parent=item.path.slice(0,Math.max(0,item.path.lastIndexOf('/')))
      const siblings=children.get(parent)??[]
      siblings.push(item); children.set(parent,siblings)
    }
    for (const group of children.values()) group.sort((a,b)=>Number(b.directory)-Number(a.directory)||a.name.localeCompare(b.name,'zh-CN'))
    let busy=false,closed=false,used=0,attempts=0
    const lifetime=new AbortController()
    return {items,children,
      async extract(path,signal) {
        const e=entries.get(path), item=nodes.get(path)
        insist(!closed && !busy && e && !e.directory && item && !item.blocked,item?.blocked??'条目不可用或正在处理。')
        insist(++attempts<=L.attempts && used+e.uncompressedSize<=L.sessionBytes,'本次 ZIP 浏览的提取预算已用尽，请重新打开。')
        busy=true
        const job=boundedOperation(AbortSignal.any([parent,lifetime.signal,signal]))
        try {
          job.check()
          await localBounds(blob,e,boundsMap.get(e.offset)!)
          job.check()
          let actual=0
          const parts:BlobPart[]=[]
          await e.getData(new WritableStream<Uint8Array<ArrayBuffer>>({write(chunk){
            job.check()
            used+=chunk.byteLength
            actual+=chunk.byteLength
            insist(actual<=e.uncompressedSize && actual<=L.memberBytes && actual<=Math.max(1,e.compressedSize)*L.ratio
              && used<=L.sessionBytes,'ZIP 实际解压超出长度、压缩比或累计预算。')
            if(chunk.length) parts.push(chunk)
          }}),{signal:job.signal})
          job.check()
          const local=e.localDirectory
          insist(local && !local.extraFieldZip64 && !local.extraFieldUnicodePath && local.rawFilename?.length===e.rawFilename.length
            && local.rawFilename.every((v,i)=>v===e.rawFilename[i]) && actual===e.uncompressedSize,'ZIP 路径或实际长度校验失败。')
          // Name is a single validated basename. Never navigate to source bytes, or write an archive path.
          return new File(parts,item.name,{type:'application/octet-stream'})
        } catch(error) { return fail(error,job.signal) }
        finally { busy=false;job.finish() }
      },async close(){if(!closed){closed=true;lifetime.abort();await reader.close()}}}
  } catch(error) {await reader.close();return fail(error,op.signal)}
  finally {op.finish()}
}
