import type { WorldBounds } from './nodeGeometry.ts'
import { maxCanvasImageBytes,maxCanvasImagePixels } from './imageHeader.ts'
export type PdfOptions={paper:'A4'|'A3';orientation:'portrait'|'landscape';marginMm:number;mode:'fit'|'tile';dpi:144|200|300;scale:number}
export type PdfPage={number:number;row:number;column:number;bounds:WorldBounds;xPt:number;yPt:number;widthPt:number;heightPt:number;pixelWidth:number;pixelHeight:number}
export type PdfPlan={paperWidthPt:number;paperHeightPt:number;rows:number;cols:number;pages:PdfPage[];workingBytes:number;totalPixels:number;warning?:string}
const mmToPt=72/25.4
const cssToPt=72/96
const pageLimit=24
const maxPixels=12_000_000
const maxTotalPixels=120_000_000
export const defaultPdfOptions=():PdfOptions=>({paper:'A4',orientation:'landscape',marginMm:10,mode:'fit',dpi:200,scale:1})
const fail=(message:string):never=>{throw new Error(message)}
const number=(v:number)=>Number.isFinite(v)
export function planPdf(bounds:WorldBounds,o:PdfOptions):PdfPlan{
  if(!['A4','A3'].includes(o.paper)||!['landscape','portrait'].includes(o.orientation)||
    !['fit','tile'].includes(o.mode)||![144,200,300].includes(o.dpi)||!number(o.marginMm)||o.marginMm<0||o.marginMm>40||
    !number(o.scale)||o.scale<.1||o.scale>4)return fail('PDF 参数无效，请检查纸型、边距、分辨率和比例。')
  if(!bounds||![bounds.left,bounds.top,bounds.right,bounds.bottom].every(number)||!(bounds.right>bounds.left&&bounds.bottom>bounds.top))
    return fail('导出范围为空或异常，无法生成 PDF。')
  const [short,long]=o.paper==='A4'?[210*mmToPt,297*mmToPt]:[297*mmToPt,420*mmToPt]
  const [W,H]=o.orientation==='landscape'?[long,short]:[short,long]
  const m=o.marginMm*mmToPt,availableW=W-2*m,availableH=H-2*m
  const worldW=bounds.right-bounds.left,worldH=bounds.bottom-bounds.top
  const factor=o.mode==='fit'?Math.min(availableW/worldW,availableH/worldH):o.scale*cssToPt
  if(!number(factor)||factor<=0)return fail('作品范围过大，无法安全计算 PDF 分页。')
  const tileW=availableW/factor,tileH=availableH/factor
  const ceil=(x:number)=>Math.max(1,Math.ceil(x-1e-10))
  const cols=o.mode==='fit'?1:ceil(worldW/tileW),rows=o.mode==='fit'?1:ceil(worldH/tileH)
  if(!Number.isSafeInteger(cols)||!Number.isSafeInteger(rows)||rows*cols>pageLimit)
    return fail('平铺页数超过 24 页；请降低平铺比例、缩小范围或采用适应单页。')
  let maxWorking=0,totalPixels=0
  const pages:PdfPage[]=[]
  for(let row=0;row<rows;row++)for(let col=0;col<cols;col++){
    const left=bounds.left+col*tileW,top=bounds.top+row*tileH
    const right=o.mode==='fit'?bounds.right:Math.min(bounds.right,left+tileW)
    const bottom=o.mode==='fit'?bounds.bottom:Math.min(bounds.bottom,top+tileH)
    const wp=(right-left)*factor,hp=(bottom-top)*factor
    if(!(wp>0&&hp>0))return fail('分页范围异常。')
    // Raster exists only inside the printable, clipped region. Remaining
    // margin or final-page slack is not encoded or hidden outside MediaBox.
    const pixelWidth=Math.max(1,Math.ceil(wp*o.dpi/72)),pixelHeight=Math.max(1,Math.ceil(hp*o.dpi/72))
    const pixels=pixelWidth*pixelHeight
    if(pixels>maxPixels||pixelWidth>8192||pixelHeight>8192)return fail('单页像素超过安全上限；请选择较低分辨率或较小纸型。')
    totalPixels+=pixels
    if(totalPixels>maxTotalPixels)return fail('所有 PDF 页面像素超过安全总预算，请降低分辨率或缩小范围。')
    // Upper-budget estimate: raster buffer, decode, RGBA readback/RGB
    // encoding, worst one original image decode+input copies and entire
    // accumulated PDF output. Not a measurement of process memory.
    maxWorking=Math.max(maxWorking,pixels*16+maxCanvasImagePixels*8+maxCanvasImageBytes*2+128*1024*1024)
    if(maxWorking>640*1024*1024)return fail('估算单页内存超限，请降低 DPI。')
    const xPt=o.mode==='fit'?(W-wp)/2:m
    const yPt=o.mode==='fit'?(H-hp)/2:H-m-hp
    pages.push({number:pages.length+1,row:row+1,column:col+1,bounds:{left,top,right,bottom},xPt,yPt,widthPt:wp,heightPt:hp,pixelWidth,pixelHeight})
  }
  const warning=o.mode==='fit'&&factor/cssToPt<.25?'作品缩至原世界尺寸的 25% 以下，文字可能难以辨认；建议使用多页平铺或缩小范围。':undefined
  return {paperWidthPt:W,paperHeightPt:H,rows,cols,pages,workingBytes:maxWorking,totalPixels,warning}
}
