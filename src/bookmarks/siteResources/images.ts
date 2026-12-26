/** Reject oversized/rich input before handing it to an image decoder. No SVG, GIF, or animated images. */
export const MAX_INPUT=4*1024*1024, MAX_PIXELS=12_000_000
const ascii=(a:Uint8Array,at:number,len:number)=>String.fromCharCode(...a.subarray(at,at+len))
export function rasterHeader(a:Uint8Array) {
  if(!a.byteLength||a.byteLength>MAX_INPUT)throw Error('请选择 4 MiB 以内的 PNG、JPEG 或 WebP 静态图片')
  const v=new DataView(a.buffer,a.byteOffset,a.byteLength)
  let w=0,h=0,mime=''
  if(a.length>=33&&v.getUint32(0)===0x89504e47&&v.getUint32(4)===0x0d0a1a0a&&v.getUint32(8)===13&&ascii(a,12,4)==='IHDR'){
    mime='image/png';w=v.getUint32(16);h=v.getUint32(20)
    for(let p=8;p+12<=a.length;){const n=v.getUint32(p),k=ascii(a,p+4,4);if(n>a.length-p-12)throw Error('PNG 块不完整');if(k==='acTL')throw Error('仅支持静态图片');p+=n+12;if(k==='IEND')break}
  }else if(a.length>4&&a[0]===255&&a[1]===216){
    mime='image/jpeg'
    for(let p=2;p+4<a.length;){if(a[p]!==255)break;while(a[p]===255)p++;const t=a[p++];if(t===0xda||t===0xd9)break;if(t===1||(t>=0xd0&&t<=0xd7))continue
      if(p+2>a.length)break;const n=v.getUint16(p);if(n<2||p+n>a.length)throw Error('JPEG 段无效')
      if([0xc0,0xc1,0xc2].includes(t)&&n>=8){h=v.getUint16(p+3);w=v.getUint16(p+5);break}p+=n
    }
  }else if(a.length>=30&&ascii(a,0,4)==='RIFF'&&ascii(a,8,4)==='WEBP'){
    mime='image/webp'
    const setDims=(width:number,height:number)=>{
      if(width<1||height<1||width*height>MAX_PIXELS||Math.max(width,height)>8192||(w&&(w!==width||h!==height)))throw Error('WebP 图片尺寸异常')
      w=width;h=height
    }
    for(let p=12;p+8<=a.length;){const k=ascii(a,p,4),n=v.getUint32(p+4,true),d=p+8;if(n>a.length-d)throw Error('WebP 块不完整')
      if(k==='ANIM'||k==='ANMF'||(k==='VP8X'&&n>=10&&(a[d]&2)))throw Error('仅支持静态图片')
      if(k==='VP8X'&&n>=10){setDims(1+a[d+4]+(a[d+5]<<8)+(a[d+6]<<16),1+a[d+7]+(a[d+8]<<8)+(a[d+9]<<16))}
      if(k==='VP8 '&&n>=10)setDims(v.getUint16(d+6,true)&0x3fff,v.getUint16(d+8,true)&0x3fff)
      if(k==='VP8L'&&n>=5){const u=v.getUint32(d+1,true);setDims(1+(u&16383),1+((u>>>14)&16383))}
      p=d+n+(n&1)
    }
  }
  if(!mime||w<=0||h<=0||w*h>MAX_PIXELS||Math.max(w,h)>8192)throw Error('图片格式不支持，或超过 1200 万像素 / 单边 8192 像素')
  return {width:w,height:h,mime}
}
export async function openRaster(file:Blob) {
  if(file.size>MAX_INPUT)throw Error('图片超过 4 MiB')
  const bytes=new Uint8Array(await file.arrayBuffer()),{mime}=rasterHeader(bytes)
  const pic=await createImageBitmap(new Blob([bytes],{type:mime}))
  if(pic.width*pic.height>MAX_PIXELS||Math.max(pic.width,pic.height)>8192){pic.close();throw Error('解码尺寸过大')}
  return pic
}
export interface Crop {x:number;y:number;zoom:number}
export const CENTER:Crop={x:.5,y:.5,zoom:1}
export function drawCrop(canvas:HTMLCanvasElement,pic:ImageBitmap,kind:'icon'|'cover',crop:Crop=CENTER) {
  const w=kind==='icon'?80:320,h=kind==='icon'?80:160
  canvas.width=w;canvas.height=h
  const ctx=canvas.getContext('2d');if(!ctx)throw Error('无法创建图片预览')
  const scale=Math.max(w/pic.width,h/pic.height)*Math.max(1,Math.min(3,crop.zoom))
  const sw=w/scale,sh=h/scale
  ctx.imageSmoothingQuality='high'
  ctx.drawImage(pic,Math.max(0,pic.width-sw)*Math.min(1,Math.max(0,crop.x)),Math.max(0,pic.height-sh)*Math.min(1,Math.max(0,crop.y)),sw,sh,0,0,w,h)
}
export const canvasPng=(canvas:HTMLCanvasElement):Promise<Blob>=>new Promise((yes,no)=>canvas.toBlob(b=>b&&b.size<=512*1024?yes(b):no(Error('无法生成限额内的图片')),'image/png'))
export async function cleanRaster(file:Blob,kind:'icon'|'cover'){
  const pic=await openRaster(file)
  try{const c=document.createElement('canvas');drawCrop(c,pic,kind);return await canvasPng(c)}finally{pic.close()}
}
