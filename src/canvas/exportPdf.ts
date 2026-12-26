import type { ExportScene } from './exportScene.ts'
import { renderRaster, type AssetReader } from './exportRender.ts'
import { vectorPdfPage } from './exportPdfVector.ts'
import { planPdf, type PdfOptions, type PdfPage } from './exportPdfPlan.ts'
export { planPdf, defaultPdfOptions, type PdfOptions, type PdfPage, type PdfPlan } from './exportPdfPlan.ts'
export type PdfRenderOptions={background?:string|null;grid?:boolean;signal?:AbortSignal;onProgress?:(fraction:number)=>void}
const maxOutputBytes=128*1024*1024
const fail=(message:string):never=>{throw new Error(message)}
const abort=(signal?:AbortSignal)=>{if(signal?.aborted)throw new DOMException('PDF 导出已取消。','AbortError')}
const encoder=new TextEncoder()
const fmt=(n:number)=>String(Math.round(n*10000)/10000)
type EncodedPage={image:Blob;filter:'FlateDecode'|'DCTDecode'}
async function decodeRgb(blob:Blob, width:number,height:number, signal?:AbortSignal):Promise<Blob>{
  abort(signal)
  const c=document.createElement('canvas');c.width=width;c.height=height
  const ctx=c.getContext('2d',{willReadFrequently:true});if(!ctx)throw Error('浏览器无法准备 PDF 像素。')
  let bitmap:ImageBitmap|undefined,url:string|undefined,img:HTMLImageElement|undefined
  try{
    if(typeof createImageBitmap==='function'){
      bitmap=await createImageBitmap(blob);abort(signal)
      if(bitmap.width!==width||bitmap.height!==height)return fail('PDF 像素尺寸与计划不一致。')
      ctx.drawImage(bitmap,0,0)
    }else{
      img=new Image();url=URL.createObjectURL(blob);img.src=url;await img.decode();abort(signal)
      if(img.naturalWidth!==width||img.naturalHeight!==height)return fail('PDF 像素尺寸与计划不一致。')
      ctx.drawImage(img,0,0)
    }
    const rgba=ctx.getImageData(0,0,width,height).data, rgb=new Uint8Array(width*height*3)
    for(let i=0,j=0;i<rgba.length;i+=4,j+=3){
      if(i%(4*262144)===0){abort(signal);if(i)await new Promise<void>(r=>setTimeout(r,0));abort(signal)}
      const alpha=rgba[i+3]/255
      rgb[j]=Math.round(rgba[i]*alpha+255*(1-alpha))
      rgb[j+1]=Math.round(rgba[i+1]*alpha+255*(1-alpha))
      rgb[j+2]=Math.round(rgba[i+2]*alpha+255*(1-alpha))
    }
    const stream=new Blob([rgb]).stream().pipeThrough(new CompressionStream('deflate'))
    const reader=stream.getReader(),parts:Uint8Array<ArrayBuffer>[]=[];let bytes=0
    try{
      // Bound compressed output and cooperate with cancellation during encoding.
      while(true){
        abort(signal);const {done,value}=await reader.read();if(done)break
        bytes+=value.byteLength;if(bytes>maxOutputBytes)return fail('PDF 编码容量超限。')
        parts.push(new Uint8Array(value))
      }
      abort(signal);return new Blob(parts,{type:'application/octet-stream'})
    }finally{await reader.cancel().catch(()=>{})}
  }finally{bitmap?.close();if(img)img.removeAttribute('src');if(url)URL.revokeObjectURL(url);c.width=c.height=1}
}
async function pageImage(scene:ExportScene,readAsset:AssetReader,page:PdfPage,opts:PdfRenderOptions,onProgress:(fraction:number)=>void):Promise<EncodedPage>{
  const ro={width:page.pixelWidth,height:page.pixelHeight,bounds:page.bounds,background:opts.background??'#ffffff',grid:opts.grid,quality:.97,allowEmpty:true,signal:opts.signal,onProgress:(f:number)=>onProgress(f*.78)}
  if(typeof CompressionStream==='function'){
    const png=await renderRaster(scene,readAsset,ro,'png');abort(opts.signal)
    const image=await decodeRgb(png,page.pixelWidth,page.pixelHeight,opts.signal);onProgress(1)
    return {image,filter:'FlateDecode'}
  }
  // Native canvas JPEG fallback has no raw original/EXIF or external links.
  const image=await renderRaster(scene,readAsset,ro,'jpg');abort(opts.signal);onProgress(1)
  return {image,filter:'DCTDecode'}
}
/** Small PDF 1.4 writer. Safe fully enclosed vector pages preserve paths;
 * other pages contain ONE already-clipped raster XObject. No PDF text/font, invisible object,
 * source metadata, attachment or executable action is embedded. */
export async function renderPdf(scene:ExportScene,readAsset:AssetReader,o:PdfOptions,opts:PdfRenderOptions={}):Promise<Blob>{
  abort(opts.signal)
  const plan=planPdf(scene.bounds,o)
  const parts:BlobPart[]=[],offsets:number[]=[0]
  let length=0
  function append(part:string|Uint8Array<ArrayBuffer>|Blob){
    const b=typeof part==='string'?encoder.encode(part):part;parts.push(b)
    length+=b instanceof Blob?b.size:b.byteLength
    if(length>maxOutputBytes)return fail('PDF 输出超过 128 MiB；请选择较低 DPI 或缩小范围。')
  }
  function start(id:number){offsets[id]=length;append(id+' 0 obj\n')}
  function object(id:number,body:string){start(id);append(body+'\nendobj\n')}
  append('%PDF-1.4\n');append(new Uint8Array([37,226,227,207,211,10]))
  object(1,'<< /Type /Catalog /Pages 2 0 R >>')
  object(2,`<< /Type /Pages /Count ${plan.pages.length} /Kids [${plan.pages.map((_,i)=>`${3+i*3} 0 R`).join(' ')}] >>`)
  for(let i=0;i<plan.pages.length;i++){
    abort(opts.signal)
    const p=plan.pages[i],id=3+i*3
    const report=(f:number)=>opts.onProgress?.(Math.min(1,(i+Math.max(0,Math.min(1,f)))/plan.pages.length))
    const media=`0 0 ${fmt(plan.paperWidthPt)} ${fmt(plan.paperHeightPt)}`
    const vector=vectorPdfPage(scene,p,opts.background,opts.grid)
    if(vector!==null){
      object(id,`<< /Type /Page /Parent 2 0 R /MediaBox [${media}] /Resources << >> /Contents ${id+2} 0 R >>`)
      // Keep the page object numbering stable. Empty unused dictionary has
      // no hidden content or original scene attached.
      object(id+1,'<< >>')
      start(id+2);append(`<< /Length ${encoder.encode(vector).byteLength} >>\nstream\n`);append(vector);append('endstream\nendobj\n')
    }else{
      const {image,filter}=await pageImage(scene,readAsset,p,opts,report);abort(opts.signal)
      object(id,`<< /Type /Page /Parent 2 0 R /MediaBox [${media}] /Resources << /XObject << /I ${id+1} 0 R >> >> /Contents ${id+2} 0 R >>`)
      start(id+1);append(`<< /Type /XObject /Subtype /Image /Width ${p.pixelWidth} /Height ${p.pixelHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /${filter} /Length ${image.size} >>\nstream\n`)
      append(image);append('\nendstream\nendobj\n')
      const content=`q\n${fmt(p.widthPt)} 0 0 ${fmt(p.heightPt)} ${fmt(p.xPt)} ${fmt(p.yPt)} cm\n/I Do\nQ\n`
      start(id+2);append(`<< /Length ${encoder.encode(content).byteLength} >>\nstream\n`);append(content);append('endstream\nendobj\n')
    }
    report(1);await new Promise<void>(r=>setTimeout(r,0))
  }
  abort(opts.signal)
  const xref=length,size=3+plan.pages.length*3
  append(`xref\n0 ${size}\n0000000000 65535 f \n`)
  for(let i=1;i<size;i++)append(`${String(offsets[i]).padStart(10,'0')} 00000 n \n`)
  append(`trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`)
  return new Blob(parts,{type:'application/pdf'})
}
