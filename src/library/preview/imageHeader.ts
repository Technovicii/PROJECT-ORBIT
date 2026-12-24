import { PREVIEW_LIMITS as L } from './previewPolicy'
const bad=()=>{throw Error('图片头损坏、格式不一致或超出可预览范围，请下载原件查看。')}
/** Inspect encoded dimensions before entering the browser decoder. Limit the prefix, pixel surface and single dimension. */
export async function checkImage(blob: Blob, type: string) {
  const b=new Uint8Array(await blob.slice(0,L.imageHeader).arrayBuffer()), d=new DataView(b.buffer)
  const code=(p:number,n:number)=>String.fromCharCode(...b.subarray(p,p+n))
  let w=0,h=0
  if(type==='image/png' && b.length>=33 && code(0,8)==='\x89PNG\r\n\x1a\n' && code(12,4)==='IHDR' && d.getUint32(8)===13){
    w=d.getUint32(16);h=d.getUint32(20)
    let found=false
    for(let p=8;p+8<=b.length;){ const name=code(p+4,4); if(name==='acTL') throw Error('暂不预览动画 PNG，请下载原件查看。'); if(name==='IDAT'){found=true;break} p+=12+d.getUint32(p) }
    if(!found) bad()
  }else if(type==='image/jpeg' && b[0]===255 && b[1]===216){
    for(let p=2;p+8<b.length;){ if(b[p++]!==255)bad();while(b[p]===255)p++;const m=b[p++];if(m===0xda||m===0xd9)break;if(p+7>b.length)break;const n=d.getUint16(p);if(n<2)bad();if([0xc0,0xc1,0xc2].includes(m)&&n>=8){h=d.getUint16(p+3);w=d.getUint16(p+5);break}p+=n }
  }else if(type==='image/webp' && b.length>=25 && code(0,4)==='RIFF' && code(8,4)==='WEBP'){
    const u24=(i:number)=>b[i]+b[i+1]*256+b[i+2]*65536
    if(code(12,4)==='VP8X'&&b.length>=30){if(b[20]&2) throw Error('暂不预览动画 WebP，请下载原件查看。'); w=1+u24(24);h=1+u24(27)}
    else if(code(12,4)==='VP8L'&&b[20]===47){w=1+b[21]+((b[22]&63)<<8);h=1+(b[22]>>6)+(b[23]<<2)+((b[24]&15)<<10)}
    else if(code(12,4)==='VP8 '&&b.length>=30 && code(23,3)==='\x9d\x01\x2a'){w=d.getUint16(26,true)&0x3fff;h=d.getUint16(28,true)&0x3fff}
  }
  if(!w||!h) bad()
  if(w>L.imageSide || h>L.imageSide || w*h>L.imagePixels)throw Error('图片尺寸超过预览像素限制，请下载原件查看。')
}
