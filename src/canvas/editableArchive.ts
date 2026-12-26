import { BlobReader,BlobWriter,ZipReader,ZipWriter,type FileEntry } from '@zip.js/zip.js/lib/zip-core-custom.js'
import { BoundedArchiveReader,directoryBounds,extract,physicalEnd,rawMatches } from '../library/backupArchive'
import { BackupHash } from '../library/backupHash'
import { BackupError } from '../library/backupTypes'
import { CanvasError,type Board } from './model'
import { loadArchiveSnapshot,publishArchiveSnapshot,verifyArchiveSnapshot,type ArchiveSnapshot } from './storage'
import { remapScene } from './sceneRemap'
import { prepareCanvasImage } from './imageAssets'
import { archiveFormat,boundedJSON,checkManifest,checkScene,effectiveLimits,encodeScene,sceneVersion,imagePath,requireArchive,sceneBoard,
  type AssetDescriptor,type ArchiveOptions,type FileManifest } from './editableProtocol'
export type {ArchiveOptions} from './editableProtocol'
export {ARCHIVE_LIMITS} from './editableProtocol'
export interface PreparedEditableArchive {
  readonly info:Readonly<{title:string;formatVersion:1|2;nodes:number;edges:number;groups:number;assets:number;bytes:number}>
}
// Only possession of this read-only handle can publish the exact data inspected.
// Dropping it releases the entire transient snapshot without any database cleanup.
const preparedRows=new WeakMap<PreparedEditableArchive,ArchiveSnapshot>()
async function guarded<T>(options:ArchiveOptions,fn:()=>Promise<T>){
  try{options.signal?.throwIfAborted();return await fn()}catch(err){
    if(options.signal?.aborted)throw new DOMException('工程文件操作已取消。','AbortError')
    if(err instanceof CanvasError)throw err
    if(err instanceof BackupError)throw new CanvasError(err.message)
    throw new CanvasError('无法完整读写画布工程文件：文件可能损坏、格式不受支持，或空间不足。')
  }
}
async function digest(data:Blob,signal?:AbortSignal){
  signal?.throwIfAborted()
  // A member is already bounded (at most one 20 MiB image or 12 MiB scene).
  // Native hashing avoids long main-thread work; never buffer the whole ZIP.
  if(globalThis.crypto?.subtle){
    const input=await data.arrayBuffer();signal?.throwIfAborted()
    requireArchive(input.byteLength===data.size,'工程成员读取长度不完整。')
    const hash=await crypto.subtle.digest('SHA-256',input);signal?.throwIfAborted()
    return Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('')
  }
  const hash=new BackupHash(data.size,signal),reader=data.stream().getReader()
  try{for(;;){signal?.throwIfAborted();const {done,value}=await reader.read();if(done)break;await hash.update(value)}
    return hash.finish()
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock()}

}
const json=(obj:unknown)=>new Blob([JSON.stringify(obj)],{type:'application/json'})
export function saveEditableArchive(board:Board,options:ArchiveOptions={}):Promise<Blob>{
  return guarded(options,async()=>{
    const l=effectiveLimits(options.limits),signal=options.signal
    const src=await loadArchiveSnapshot(board,l,signal)
    signal?.throwIfAborted()
    let bytes=0,pixels=0
    for(const a of src.assets){
      bytes+=a.bytes;pixels+=a.width*a.height
      requireArchive(a.bytes<=l.assetBytes&&a.width*a.height<=l.pixels&&bytes<=l.totalBytes&&pixels<=l.totalPixels,'图片大小、解包总量或像素超出工程文件限额。')
    }
    const mapped=remapScene(src,sceneBoard,true),wire=encodeScene(mapped,src.view),scene=json(wire)
    requireArchive(scene.size<=l.sceneBytes&&scene.size+bytes<=l.totalBytes,'工程场景或解包总大小超过限额。')
    const descriptors:AssetDescriptor[]=[]
    const manifest:FileManifest={format:archiveFormat,formatVersion:sceneVersion(mapped),title:src.title,counts:{nodes:src.nodes.length,edges:src.edges.length,groups:src.groups.length,assets:src.assets.length},
      scene:{path:'scene.json',bytes:scene.size,sha256:await digest(scene,signal)},assets:descriptors}
    options.onProgress?.('校验原图',0,src.assets.length)
    for(const a of src.assets){
      const id=mapped.assetIds.get(a.id)!
      descriptors.push({id,path:imagePath(id),bytes:a.bytes,width:a.width,height:a.height,mime:a.mime,sha256:await digest(a.blob,signal)})
      options.onProgress?.('校验原图',descriptors.length,src.assets.length)
    }
    checkManifest(manifest,l);checkScene(wire,manifest,l)
    const manifestBlob=json(manifest)
    requireArchive(manifestBlob.size<=l.manifestBytes&&scene.size+bytes+manifestBlob.size<=l.totalBytes,'工程清单或解包总大小超过限额。')
    const out=new BlobWriter('application/vnd.project-orbit.canvas+zip')
    const zip=new ZipWriter(out,{level:0,zip64:false,extendedTimestamp:false,useWebWorkers:false,bufferedWrite:false,dataDescriptor:true,dataDescriptorSignature:true})
    const add=(path:string,b:Blob)=>zip.add(path,new BlobReader(b),{signal})
    try{
      await add('manifest.json',manifestBlob);await add('scene.json',scene)
      for(const [i,a] of src.assets.entries()){
        await add(descriptors[i].path,a.blob);options.onProgress?.('打包原图',i+1,src.assets.length)
      }
      const result=await zip.close()
      requireArchive(result.size<=l.archiveBytes,'生成的工程文件超过 ZIP 大小限额。')
      await verifyArchiveSnapshot(board);signal?.throwIfAborted();return result
    }catch(err){await out.writable.abort().catch(()=>{});throw err}
  })
}
// Amortize Blob slice IPC for large originals while still handing at most the
// configured 16 KiB chunks to native DEFLATE. One small read-ahead window only.
class EditableReader extends BoundedArchiveReader{
  private start=-1
  private window:Uint8Array<ArrayBuffer>=new Uint8Array(0)
  private bound:number
  constructor(file:Blob,bound:number){super(file,bound);this.bound=bound}
  override async readUint8Array(index:number,length:number){
    requireArchive(Number.isSafeInteger(index)&&index>=0&&Number.isSafeInteger(length)&&length>=0&&length<=this.bound&&index<=this.size,'工程目录读取范围超限。')
    if(!length)return new Uint8Array(0)
    if(index<this.start||index+length>this.start+this.window.length){
      this.window=await super.readUint8Array(index,Math.min(this.size-index,this.bound))
      this.start=index
    }
    return this.window.slice(index-this.start,index-this.start+length)
  }
}
export function inspectEditableArchive(file:Blob,options:ArchiveOptions={}):Promise<PreparedEditableArchive>{
  return guarded(options,async()=>{
    const l=effectiveLimits(options.limits),signal=options.signal
    requireArchive(file instanceof Blob&&file.size>0,'请选择非空的 .orbitcanvas 文件。')
    const maxDirectory=256*1024 // Canvas policy, independent of Library backup versions.
    const {count,start}=await directoryBounds(file,l.archiveBytes,l.assets+2,maxDirectory)
    requireArchive(count>=2&&count<=l.assets+2,'工程文件条目数量不正确或超限。')
    const zip=new ZipReader(new EditableReader(file,maxDirectory),{strictness:'strict',filenameValidation:'strict',checkCrc32:true,checkOverlappingEntry:true,useWebWorkers:false,signal})
    try{
      let declared=0,actual=0
      const entries=new Map<string,FileEntry>()
      for await(const e of zip.getEntriesGenerator()){
        const name=e.filename
        requireArchive(!e.directory&&!e.symlink&&!e.encrypted&&!e.zip64&&!e.extraFieldUnicodePath&&e.diskNumberStart===0&&
          ((e.rawBitFlag??0)&~0x080e)===0&&[0,8].includes(e.compressionMethod!)&&rawMatches(e.rawFilename,name)&&
          (name==='manifest.json'||name==='scene.json'||/^assets\/a[0-9]{6}$/.test(name))&&!entries.has(name)&&entries.size<count,
          '工程文件包含未知、不安全、重复或嵌套的条目。')
        const max=name==='manifest.json'?l.manifestBytes:name==='scene.json'?l.sceneBytes:l.assetBytes
        requireArchive(Number.isSafeInteger(e.uncompressedSize)&&e.uncompressedSize>0&&e.uncompressedSize<=max&&
          Number.isSafeInteger(e.compressedSize)&&e.compressedSize>0&&e.uncompressedSize<=e.compressedSize*l.ratio,'工程条目大小或压缩比超限。')
        declared+=e.uncompressedSize;requireArchive(declared<=l.totalBytes,'工程声明解包总大小超限。')
        entries.set(name,e)
      }
      const m=entries.get('manifest.json'),s=entries.get('scene.json')
      requireArchive(entries.size===count&&m&&s&&!zip.digitalSignature?.length,'工程缺少清单或场景，或目录不一致。')
      async function read(e:FileEntry,bytes:number,type:string){
        requireArchive(e.uncompressedSize===bytes&&bytes<=l.totalBytes-actual,'工程成员大小与清单不匹配，或累计解包大小超限。')
        const data=await extract(e,bytes,type,{signal});actual+=data.size;return data
      }
      const manifest=checkManifest(await boundedJSON(await read(m,m.uncompressedSize,'application/json'),l.depth),l)
      requireArchive(count===manifest.assets.length+2,'工程文件包含缺失或多余的资源。')
      const scene=await read(s,manifest.scene.bytes,'application/json')
      requireArchive(await digest(scene,signal)===manifest.scene.sha256,'工程场景 SHA-256 不匹配。')
      const graph=checkScene(await boundedJSON(scene,l.depth),manifest,l)
      options.onProgress?.('校验并解码原图',0,manifest.assets.length)
      const assets:ArchiveSnapshot['assets']=[]
      for(const a of manifest.assets){
        const e=entries.get(a.path)
        requireArchive(e,'工程图片缺失。')
        const blob=await read(e,a.bytes,a.mime)
        requireArchive(await digest(blob,signal)===a.sha256,'工程图片 SHA-256 不匹配。')
        try{
          const image=await prepareCanvasImage(blob,signal,a)
          requireArchive(image.width===a.width&&image.height===a.height&&image.mime===a.mime,'图片类型、方向或像素与清单不一致。')
          assets.push({...image,boardId:sceneBoard,id:a.id})
        }catch(err){signal?.throwIfAborted();throw new CanvasError(err instanceof Error?err.message:'无法解码工程图片。')}
        options.onProgress?.('校验并解码原图',assets.length,manifest.assets.length)
      }
      let offset=0
      for(const e of [...entries.values()].sort((a,b)=>a.offset-b.offset)){
        requireArchive(e.offset===offset,'工程文件包含重叠、隐藏或多余的数据。');offset=physicalEnd(e)
      }
      requireArchive(offset===start&&actual===declared,'工程目录、实际边界或总解包量不匹配。')
      signal?.throwIfAborted()
      const handle=Object.freeze({info:Object.freeze({title:manifest.title,formatVersion:manifest.formatVersion,...manifest.counts,bytes:actual})})
      preparedRows.set(handle,{title:manifest.title,...graph,assets})
      return handle
    }finally{await zip.close()}
  })
}
export function importEditableArchive(prepared:PreparedEditableArchive,options:ArchiveOptions={}):Promise<Board>{
  return guarded(options,async()=>{
    const snapshot=preparedRows.get(prepared)
    requireArchive(snapshot,'请先选择并完整校验工程文件，再确认导入。')
    return await publishArchiveSnapshot(snapshot,options.signal)
  })
}
