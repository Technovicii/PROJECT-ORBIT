import {inspectPhoto} from './inspect'
import {bounded,encodeTarget,IMAGE_LIMITS,outputSize,type Input,type Encoded,type Inspected} from './model'

async function run(job:Input):Promise<Encoded|Inspected> {
  if(!job.file.size||job.file.size>IMAGE_LIMITS.file)throw Error('图片必须非空且每张不超过 20 MiB。')
  const head=inspectPhoto(new Uint8Array(await job.file.arrayBuffer()))
  if(typeof createImageBitmap!=='function'||typeof OffscreenCanvas!=='function')
    throw Error('当前浏览器不支持离线图片工作线程，请使用较新版 Chrome、Edge 或 Firefox。')
  const bmp=await createImageBitmap(job.file.slice(0,job.file.size,head.mime),{imageOrientation:'from-image'})
    .catch(()=>{throw Error('实际解码失败：图片已损坏或当前浏览器不支持这种编码。')})
  let canvas:OffscreenCanvas|undefined
  try{
    const {width,height}=bmp
    if(!((width===head.width&&height===head.height)||(width===head.height&&height===head.width)))throw Error('实际图片尺寸与文件头不一致。')
    if(job.kind==='inspect'){
      const f=Math.min(1,IMAGE_LIMITS.thumbnail/Math.max(width,height))
      canvas=new OffscreenCanvas(Math.max(1,Math.round(width*f)),Math.max(1,Math.round(height*f)))
      const ctx=canvas.getContext('2d');if(!ctx)throw Error('无法创建本地缩略图。')
      ctx.drawImage(bmp,0,0,canvas.width,canvas.height)
      return {width,height,mime:head.mime,thumbnail:await canvas.convertToBlob({type:'image/png'})}
    }
    const crop=bounded(bmp,job.crop),opt=job.settings,out=outputSize(crop,opt)
    canvas=new OffscreenCanvas(out.width,out.height)
    const ctx=canvas.getContext('2d');if(!ctx)throw Error('无法分配输出画布，请降低分辨率。')
    if(opt.format==='image/jpeg'){ctx.fillStyle=opt.background;ctx.fillRect(0,0,out.width,out.height)}
    ctx.imageSmoothingQuality='high'
    ctx.drawImage(bmp,crop.x,crop.y,crop.width,crop.height,0,0,out.width,out.height)
    const surface=canvas
    const {best,tries}=await encodeTarget(opt.format,opt.quality,opt.targetKiB*1024,async quality=>{
      const blob=await surface.convertToBlob({type:opt.format,...(opt.format==='image/png'?{}:{quality})})
      if(blob.type!==opt.format||!blob.size)throw Error('当前浏览器没有所选格式的编码器。请换一种格式。')
      return blob
    })
    if(best.size>job.remaining)throw Error('成功结果累计超过 128 MiB。请先保存、移除已完成项，再重试。')
    return {...out,blob:best,attempts:tries,met:!opt.targetKiB||best.size<=opt.targetKiB*1024}
  }finally{bmp.close();if(canvas){canvas.width=1;canvas.height=1}}
}
self.onmessage=async(e:MessageEvent<Input>)=>{
  try{self.postMessage({ok:true,value:await run(e.data)})}
  catch(err){self.postMessage({ok:false,message:err instanceof Error?err.message:'本地图片处理失败，请减小分辨率或分批重试。'})}
}
