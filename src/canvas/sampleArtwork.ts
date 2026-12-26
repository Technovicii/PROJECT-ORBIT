import type { ExportSnapshot } from './exportScene'
import type { AssetReader } from './exportSurface'
import type { Point } from './viewport'
import { parseRgb } from './palettePrefs'
export function artworkBackground(css:string){
  if(/^#[\da-f]{6}$/i.test(css))return css.toLowerCase()
  const m=css.match(/^rgba?\(\s*(\d+)\s*,?\s+(\d+)\s*,?\s+(\d+)(?:\s*[,/]\s*1)?\s*\)$/i)
  return m?parseRgb(m.slice(1,4))??'#ffffff':'#ffffff'
}
/** Sample the artwork, not the DOM: selection handles, reference lines, tool
 * chrome and hidden rows never enter the shared draw stream. Region rendering
 * reads only original assets intersecting the 1-screen-pixel sampling patch. */
export async function sampleArtwork(snapshot:ExportSnapshot,point:Point,scale:number,background:string,reader:AssetReader,signal:AbortSignal){
  signal.throwIfAborted()
  if(!Number.isFinite(scale)||scale<=0||!Number.isFinite(point.x)||!Number.isFinite(point.y))throw new Error('取色坐标无效。')
  const bg=artworkBackground(background),r=.5/scale
  const area={left:point.x-r,right:point.x+r,top:point.y-r,bottom:point.y+r}
  const {buildExportSceneAsync}=await import('./exportSceneAsync')
  const {renderRaster}=await import('./exportRender')
  let scene
  try{scene=await buildExportSceneAsync(snapshot,{kind:'region',bounds:area},signal)}
  catch(e){if(e instanceof Error&&e.message==='这个范围没有可见内容，请调整范围。')return bg;throw e}
  signal.throwIfAborted()
  const blob=await renderRaster(scene,reader,{width:1,height:1,bounds:area,background:bg,allowEmpty:true,signal},'png')
  signal.throwIfAborted()
  let bitmap:ImageBitmap|undefined,image:HTMLImageElement|undefined,url:string|undefined
  try{
    if(typeof createImageBitmap==='function')try{bitmap=await createImageBitmap(blob)}catch{signal.throwIfAborted()}
    if(!bitmap){image=new Image();url=URL.createObjectURL(blob);image.src=url;await image.decode()}
    signal.throwIfAborted()
    const c=document.createElement('canvas');c.width=c.height=1
    const ctx=c.getContext('2d',{willReadFrequently:true});if(!ctx)throw new Error('浏览器无法读取画布颜色。')
    ctx.drawImage(bitmap??image!,0,0);const rgb=ctx.getImageData(0,0,1,1).data
    return '#'+Array.from(rgb.slice(0,3),n=>n.toString(16).padStart(2,'0')).join('')
  }finally{bitmap?.close();image?.removeAttribute('src');if(url)URL.revokeObjectURL(url)}
}
