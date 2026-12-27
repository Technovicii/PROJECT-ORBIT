import {inspectCanvasImage} from '../../../canvas/imageHeader.ts'
import {checkSize} from './model.ts'

/** The shared static validator isolates a JPEG's first codestream. Multi-picture
 * (MPO) and motion photos are not static sources; importing only their cover is lossy.
 * Walk container markers, not arbitrary bytes inside EXIF thumbnails or entropy data.
 * Structural lengths through the first EOI were already validated by inspectCanvasImage. */
export function inspectPhoto(bytes:Uint8Array){
  const h=inspectCanvasImage(bytes)
  checkSize(h)
  if(h.mime==='image/jpeg'){
    const d=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
    const multi=()=>Error('多帧 JPEG、动态照片或带尾部媒体的图片不受支持，请先导出静态照片。')
    let p=2,scan=false
    while(p<bytes.length){
      if(scan){
        if(bytes[p++]!==255)continue
        while(bytes[p]===255)p++
        const m=bytes[p]
        if(!m||(m>=208&&m<=215)){p++;continue}
        p--;scan=false
      }
      while(bytes[p]===255)p++
      const marker=bytes[p++]
      if(marker===217){
        for(;p<bytes.length;p++)if(bytes[p]!==0&&bytes[p]!==255)throw multi()
        break
      }
      if(marker===1)continue
      const n=d.getUint16(p)
      if(marker===226&&n>=6&&bytes[p+2]===77&&bytes[p+3]===80&&bytes[p+4]===70&&bytes[p+5]===0)throw multi()
      scan=marker===218;p+=n
    }
  }
  return h
}
