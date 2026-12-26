import type { CanvasAsset } from './nodes.ts'
import type { DrawInstruction,ExportScene } from './exportScene.ts'
import { validExportBounds } from './exportScene.ts'
import type { WorldBounds } from './nodeGeometry.ts'
import { boxesIntersect } from './selectionHit.ts'
import { maxCanvasImageBytes,maxCanvasImagePixels,inspectCanvasImage } from './imageHeader.ts'
import { fontSpec } from './exportText.ts'
import { paintBatches,type PaintBatch } from './exportBatches.ts'

export type AssetReader=(id:string)=>Promise<Pick<CanvasAsset,'id'|'blob'>|null|undefined>
export interface RenderOptions {width:number;height:number;bounds?:WorldBounds;background?:string|null;grid?:boolean;allowEmpty?:boolean;quality?:number;signal?:AbortSignal;onProgress?:(fraction:number)=>void}
export class EmptyRenderError extends Error { constructor(){super('这个范围没有可见像素，请调整范围或提高倍率。')} }
export const renderLimits=Object.freeze({side:8192,pixels:16_000_000,memory:576*1024**2,svgBytes:48*1024**2})
export const abort=(s?:AbortSignal)=>{if(s?.aborted)throw new DOMException('导出已取消。','AbortError')}
export const yieldTurn=()=>new Promise<void>(r=>setTimeout(r,0))
export function checkDimensions(width:number,height:number){
  // Destination RGBA, scratch/compositing, encoder/readback copies (4 each);
  // reserve a worst-case oriented decode+codec scratch and two input byte copies.
  const workingBytes=width*height*16+maxCanvasImagePixels*8+maxCanvasImageBytes*2
  if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||
    Math.max(width,height)>renderLimits.side||width*height>renderLimits.pixels||workingBytes>renderLimits.memory)
    throw new Error('输出超出安全预算（最长边 8192 像素、总计 1600 万像素）。请降低倍率或目标宽度、缩小范围，或选择多页 PDF。')
  return {width,height,workingBytes}
}
export function planExportSize(b:WorldBounds,opt:{scale?:number;width?:number}={}){
  if(!validExportBounds(b)||opt.width!==undefined&&(!Number.isSafeInteger(opt.width)||opt.width<1)||
     opt.scale!==undefined&&(!Number.isFinite(opt.scale)||opt.scale<=0))throw new Error('导出范围或倍率无效。')
  const w=b.right-b.left,h=b.bottom-b.top,s=opt.width!==undefined?opt.width/w:(opt.scale??1)
  return checkDimensions(opt.width??Math.max(1,Math.ceil(w*s)),Math.max(1,Math.ceil(h*s)))
}
export const safeColor=(value:string)=>/^#[\da-f]{6}$/i.test(value)
export const intersection=(a:WorldBounds,b:WorldBounds):WorldBounds=>({left:Math.max(a.left,b.left),top:Math.max(a.top,b.top),right:Math.min(a.right,b.right),bottom:Math.min(a.bottom,b.bottom)})
type Surface=HTMLCanvasElement|OffscreenCanvas
type Ctx=CanvasRenderingContext2D|OffscreenCanvasRenderingContext2D
export function surface(w:number,h:number):Surface{
  checkDimensions(w,h)
  if(typeof OffscreenCanvas!=='undefined')return new OffscreenCanvas(w,h)
  const c=document.createElement('canvas');c.width=w;c.height=h;return c
}
const context=(c:Surface)=>{const ctx=c.getContext('2d') as Ctx|null
  if(!ctx)throw new Error('浏览器无法分配绘图缓冲。请降低导出倍率。')
  return ctx}
export async function encode(c:Surface,mime:'image/png'|'image/jpeg',quality?:number){
  const b=await ('convertToBlob' in c?c.convertToBlob({type:mime,quality}):new Promise<Blob>((resolve,reject)=>
    c.toBlob(b=>b?resolve(b):reject(new Error('图像编码失败，请缩小尺寸后再试。')),mime,quality)))
  if(!b.size||b.type!==mime)throw new Error('当前浏览器无法生成指定图像格式。')
  return b
}
async function withOriginal(id:string,read:AssetReader,signal:AbortSignal|undefined,draw:(im:ImageBitmap|HTMLImageElement,w:number,h:number)=>void){
  abort(signal);const a=await read(id);abort(signal)
  if(!a||a.id!==id||!(a.blob instanceof Blob)||a.blob.size<=0||a.blob.size>maxCanvasImageBytes)throw new Error('所需本地原图缺失或过大，请检查画布后重试。')
  const hdr=inspectCanvasImage(new Uint8Array(await a.blob.arrayBuffer()));abort(signal)
  let bitmap:ImageBitmap|undefined,img:HTMLImageElement|undefined,url:string|undefined
  try{
    if(typeof createImageBitmap==='function')try{bitmap=await createImageBitmap(a.blob,{imageOrientation:'from-image'})}catch{abort(signal)}
    if(!bitmap){
      if(typeof Image==='undefined')throw new Error('浏览器无法解码这张本地原图。')
      img=new Image();url=URL.createObjectURL(a.blob);img.src=url;await img.decode()
    }
    abort(signal)
    const w=bitmap?.width??img!.naturalWidth,h=bitmap?.height??img!.naturalHeight
    if(!w||!h||w*h>maxCanvasImagePixels||!(w===hdr.width&&h===hdr.height||w===hdr.height&&h===hdr.width))throw new Error('原图解码尺寸与文件不符。')
    draw(bitmap??img!,w,h)
  } finally {bitmap?.close();img?.removeAttribute('src');if(url)URL.revokeObjectURL(url)}
}
// Smooth antialiased composition needs isolation for translucent pencil with
// white texture. Allocate only the on-page pixel intersection, not the world box.
function ink(ctx:Ctx,op:Extract<DrawInstruction,{kind:'ink'}>,clip:WorldBounds,camera:DOMMatrix){
  const layer=(c:Ctx)=>{c.translate(op.x,op.y);c.fillStyle=op.fill;c.fill(new Path2D(op.d))
    if(op.texture){c.fillStyle='rgba(255,255,255,.32)';c.fill(new Path2D(op.texture))}}
  if(!op.texture||op.opacity===1){ctx.globalAlpha=op.opacity;layer(ctx);return}
  const m=camera,composed=ctx.getTransform(),b=intersection(clip,op.bounds)
  const x=Math.max(0,Math.floor(b.left*m.a+m.e)),y=Math.max(0,Math.floor(b.top*m.d+m.f))
  const w=Math.min(ctx.canvas.width,Math.ceil(b.right*m.a+m.e))-x,h=Math.min(ctx.canvas.height,Math.ceil(b.bottom*m.d+m.f))-y
  if(w<1||h<1)return
  const c=surface(w,h)
  try{const sub=context(c);sub.setTransform(composed.a,composed.b,composed.c,composed.d,composed.e-x,composed.f-y);layer(sub)
    ctx.resetTransform();ctx.globalAlpha=op.opacity;ctx.drawImage(c,x,y)
  } finally {c.width=c.height=1}
}
async function draw(ctx:Ctx,op:DrawInstruction,read:AssetReader,signal:AbortSignal|undefined,clip:WorldBounds){
  ctx.save()
  try{
    const camera=ctx.getTransform()
    if(op.transform)ctx.transform(...op.transform)
    if(op.kind==='image'){
      await withOriginal(op.assetId,read,signal,(im,w,h)=>{
        const b=op.imageBounds??op.bounds,bw=b.right-b.left,bh=b.bottom-b.top,s=Math.min(bw/w,bh/h),dw=w*s,dh=h*s
        ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';ctx.drawImage(im,b.left+(bw-dw)/2,b.top+(bh-dh)/2,dw,dh)
      })
    }else if(op.kind==='text'){
      ctx.globalAlpha=op.opacity??1
      if(op.clip){const b=op.clip;ctx.beginPath();ctx.rect(b.left,b.top,b.right-b.left,b.bottom-b.top);ctx.clip()}
      ctx.fillStyle=op.fill;ctx.font=fontSpec(op.size,op.weight);ctx.fillText(op.value,op.x,op.y)
    }else if(op.kind==='ink'){ink(ctx,op,clip,camera)}
    else {
      const p=new Path2D(op.d)
      if(op.fill!=='none'){ctx.globalAlpha=(op.opacity??1)*(op.fillOpacity??1);ctx.fillStyle=op.fill;ctx.fill(p)}
      if(op.stroke&&op.lineWidth){ctx.globalAlpha=(op.opacity??1)*(op.strokeOpacity??1);ctx.lineWidth=op.lineWidth;ctx.strokeStyle=op.stroke;ctx.lineJoin='round';ctx.lineCap='round'
        if(op.dash)ctx.setLineDash([op.lineWidth*3,op.lineWidth*2]);ctx.stroke(p)}
    }
  }finally{ctx.restore()}
}
async function drawBatch(ctx:Ctx,batch:PaintBatch,read:AssetReader,signal:AbortSignal|undefined,clip:WorldBounds){
  const {ops,box,opacity}=batch
  if(opacity===1){for(const op of ops)if(boxesIntersect(op.bounds,clip))await draw(ctx,op,read,signal,clip);return}
  const b=intersection(clip,box),m=ctx.getTransform()
  if(!validExportBounds(b))return
  const x=Math.max(0,Math.floor(b.left*m.a+m.e)),y=Math.max(0,Math.floor(b.top*m.d+m.f))
  const w=Math.min(ctx.canvas.width,Math.ceil(b.right*m.a+m.e))-x,h=Math.min(ctx.canvas.height,Math.ceil(b.bottom*m.d+m.f))-y
  if(w<1||h<1)return
  // Limit isolated compositing to the on-page pixel intersection.
  const c=surface(w,h)
  try{
    const sub=context(c);sub.setTransform(m.a,m.b,m.c,m.d,m.e-x,m.f-y)
    for(const op of ops)if(boxesIntersect(op.bounds,clip)){abort(signal);await draw(sub,op,read,signal,clip)}
    ctx.save()
    try{ctx.resetTransform();ctx.globalAlpha=opacity;ctx.drawImage(c,x,y)}finally{ctx.restore()}
  }finally{c.width=c.height=1}
}
function background(ctx:Ctx,o:RenderOptions,area:WorldBounds,jpg:boolean){
  ctx.save()
  try{
    ctx.globalCompositeOperation='destination-over'
    const w=area.right-area.left,h=area.bottom-area.top
    if(o.grid){
      const tile=surface(24,24)
      try{const t=context(tile);t.fillStyle='#a2adbd';t.beginPath();t.arc(12,12,1,0,Math.PI*2);t.fill()
        const p=ctx.createPattern(tile,'repeat');if(!p)throw new Error('无法创建点阵。')
        p.setTransform(new DOMMatrix().translate(-12,-12));ctx.fillStyle=p;ctx.fillRect(area.left,area.top,w,h)
      }finally{tile.width=tile.height=1}
    }
    if(o.background||jpg){ctx.fillStyle=o.background||'#ffffff';ctx.resetTransform();ctx.fillRect(0,0,o.width,o.height)}
  }finally{ctx.restore()}
}
export function initialize(scene:ExportScene,o:RenderOptions){
  abort(o.signal);checkDimensions(o.width,o.height)
  const area=o.bounds??scene.bounds
  if(!validExportBounds(area))throw new Error('输出区域无效。')
  if(o.background&&!safeColor(o.background))throw new Error('请选择有效的实色底色。')
  if(o.quality!==undefined&&(!Number.isFinite(o.quality)||o.quality<0||o.quality>1))throw new Error('JPEG 质量应在 0 到 1 之间。')
  return {area,clip:scene.region||scene.extensionClip?intersection(area,scene.bounds):area}
}
async function hasPixels(ctx:Ctx,w:number,h:number,signal?:AbortSignal){
  // Strip checks avoid allocating a second full-frame readback buffer.
  for(let y=0;y<h;y+=64){abort(signal)
    const px=ctx.getImageData(0,y,w,Math.min(64,h-y)).data
    for(let i=3;i<px.length;i+=4)if(px[i])return true
    if(y%512===0)await yieldTurn()
  }
  return false
}
export async function raster(scene:ExportScene,read:AssetReader,o:RenderOptions,format:'png'|'jpg',requireContent:boolean){
  const {area,clip}=initialize(scene,o),c=surface(o.width,o.height)
  try{
    const ctx=context(c),sx=o.width/(area.right-area.left),sy=o.height/(area.bottom-area.top)
    ctx.setTransform(sx,0,0,sy,-area.left*sx,-area.top*sy);ctx.save()
    try{
      if(validExportBounds(clip)){
        ctx.beginPath();ctx.rect(clip.left,clip.top,clip.right-clip.left,clip.bottom-clip.top);ctx.clip()
        let last=performance.now(),i=0;const n=scene.commands.length
        for(const batch of paintBatches(scene.commands)){
          abort(o.signal)
          if(boxesIntersect(batch.box,clip))await drawBatch(ctx,batch,read,o.signal,clip)
          i+=batch.ops.length
          if(performance.now()-last>10||i===n){o.onProgress?.(i/n*.90);await yieldTurn();last=performance.now()}
        }
      }
    }finally{ctx.restore()}
    if(requireContent&&!await hasPixels(ctx,o.width,o.height,o.signal))throw new EmptyRenderError()
    background(ctx,o,area,format==='jpg');abort(o.signal)
    o.onProgress?.(.94);await yieldTurn();abort(o.signal)
    const result=await encode(c,format==='jpg'?'image/jpeg':'image/png',o.quality??.92);abort(o.signal);o.onProgress?.(1)
    return result
  }finally{c.width=c.height=1}
}
