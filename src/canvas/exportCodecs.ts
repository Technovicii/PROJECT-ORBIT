import { within,validExportBounds,type DrawInstruction,type ExportScene } from './exportScene.ts'
import { raster,initialize,intersection,abort,yieldTurn,safeColor,renderLimits,EmptyRenderError,type AssetReader,type RenderOptions } from './exportSurface.ts'
import { exportFont } from './exportText.ts'
import { paintBatches } from './exportBatches.ts'
export { planExportSize,renderLimits,type AssetReader,type RenderOptions } from './exportSurface.ts'

export function renderRaster(scene:ExportScene,read:AssetReader,options:RenderOptions,format:'png'|'jpg'){
  return raster(scene,read,options,format,!options.allowEmpty)
}
// XML 1.0 excludes control characters and unpaired surrogates.
// oxlint-disable-next-line no-control-regex
const xml=(s:string)=>s.replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu,'\ufffd')
  .replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&apos;')
const color=(s?:string)=>s&&safeColor(s)?s:'none'
function primitive(op:Exclude<DrawInstruction,{kind:'image'}>){
  if(op.kind==='text')return '<text xml:space="preserve" x="'+op.x+'" y="'+op.y+'" font-family="'+xml(exportFont)+'" font-size="'+op.size+'" font-weight="'+op.weight+'" fill="'+color(op.fill)+'" opacity="'+(op.opacity??1)+'">'+xml(op.value)+'</text>'
  if(op.kind==='ink')return '<g transform="translate('+op.x+' '+op.y+')" opacity="'+op.opacity+'"><path d="'+op.d+'" fill="'+color(op.fill)+'"/>'+
    (op.texture?'<path d="'+op.texture+'" fill="#ffffff" fill-opacity=".32"/>':'')+'</g>'
  return '<path opacity="'+(op.opacity??1)+'" d="'+op.d+'" fill="'+color(op.fill)+'"'+
    (op.fillOpacity!==undefined?' fill-opacity="'+op.fillOpacity+'"':'')+
    (op.stroke&&op.lineWidth?' stroke="'+color(op.stroke)+'" stroke-linecap="round" stroke-linejoin="round" stroke-width="'+op.lineWidth+'"'+
      (op.strokeOpacity!==undefined?' stroke-opacity="'+op.strokeOpacity+'"':'')+
      (op.dash?' stroke-dasharray="'+3*op.lineWidth+' '+2*op.lineWidth+'"':''):'')+'/>'
}
async function base64(blob:Blob,signal?:AbortSignal):Promise<string>{
  // Do not reparse or serialize the source image. Only compositor-produced PNGs reach here.
  return await new Promise<string>((resolve,reject)=>{
    const r=new FileReader(),stop=()=>r.abort(),done=()=>signal?.removeEventListener('abort',stop)
    r.onload=()=>{done();resolve(String(r.result))};r.onabort=()=>{done();reject(new DOMException('已取消。','AbortError'))}
    r.onerror=()=>{done();reject(new Error('嵌入导出图片失败。'))}
    abort(signal);signal?.addEventListener('abort',stop,{once:true});r.readAsDataURL(blob)
  })
}
export async function renderSvg(scene:ExportScene,read:AssetReader,options:RenderOptions):Promise<Blob>{
  const {area,clip}=initialize(scene,options),w=area.right-area.left,h=area.bottom-area.top
  if(!validExportBounds(clip))throw new EmptyRenderError()
  const chunks:BlobPart[]=[],header=(s:string)=>chunks.push(s)
  header('<svg xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="none" width="'+options.width+'" height="'+options.height+'" viewBox="'+area.left+' '+area.top+' '+w+' '+h+'">')
  const cover=' x="'+area.left+'" y="'+area.top+'" width="'+w+'" height="'+h+'"'
  if(options.background)header('<rect'+cover+' fill="'+color(options.background)+'"/>')
  if(options.grid)header('<defs><pattern id="dots" x="-12" y="-12" width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="12" cy="12" r="1" fill="#a2adbd"/></pattern></defs><rect'+cover+' fill="url(#dots)"/>')
  let bytes=0,drawn=0,last=performance.now(),index=0
  for(const batch of paintBatches(scene.commands)){
    const {ops,box,opacity}=batch
    abort(options.signal);index+=ops.length
    const b=intersection(box,clip)
    if(!validExportBounds(b))continue
    let markup:string
    // Never merely clip an original image or a crossing primitive in SVG:
    // external viewers could remove its clip and recover private material.
    // A cropped line of text is pixels too: another font may expose more glyphs.
    if(!within(box,clip)||ops.some(op=>op.kind==='image'||op.kind==='text'&&(scene.region||op.clip))){
      const sx=options.width/w,sy=options.height/h
      const x0=Math.max(0,Math.floor((b.left-area.left)*sx)),y0=Math.max(0,Math.floor((b.top-area.top)*sy))
      const x1=Math.min(options.width,Math.ceil((b.right-area.left)*sx)),y1=Math.min(options.height,Math.ceil((b.bottom-area.top)*sy))
      if(x1<=x0||y1<=y0)continue
      const fragment={left:area.left+x0/sx,top:area.top+y0/sy,right:area.left+x1/sx,bottom:area.top+y1/sy}
      let image:Blob
      try{
        image=await raster({bounds:clip,commands:ops,region:true},read,
          {width:x1-x0,height:y1-y0,bounds:fragment,signal:options.signal},'png',true)
      }catch(e){if(e instanceof EmptyRenderError)continue;throw e}
      if(bytes+Math.ceil(image.size/3)*4+256>renderLimits.svgBytes)throw new Error('SVG 内嵌图像超过 48 MiB，请缩小输出尺寸或改用 PNG。')
      const data=await base64(image,options.signal)
      markup='<image x="'+fragment.left+'" y="'+fragment.top+'" width="'+(fragment.right-fragment.left)+'" height="'+(fragment.bottom-fragment.top)+'" preserveAspectRatio="none" href="'+data+'"/>'
    }else{
      const shapes=ops.map(op=>{
        if(op.kind==='image')throw new Error('图片应通过安全的像素路径生成。')
        const shape=primitive(op)
        return op.transform?'<g transform="matrix('+op.transform.join(' ')+')">'+shape+'</g>':shape
      }).join('')
      markup=opacity===1?shapes:'<g opacity="'+opacity+'">'+shapes+'</g>'
    }
    const chunk=new Blob([markup])
    bytes+=chunk.size;if(bytes>renderLimits.svgBytes)throw new Error('SVG 大于 48 MiB，请缩小选区或改用 PNG。')
    chunks.push(chunk);drawn++
    if(performance.now()-last>10){options.onProgress?.(index/scene.commands.length*.96);await yieldTurn();last=performance.now()}
  }
  if(!drawn)throw new EmptyRenderError()
  abort(options.signal);header('</svg>');options.onProgress?.(1);return new Blob(chunks,{type:'image/svg+xml'})
}
