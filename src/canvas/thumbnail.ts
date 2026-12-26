import type { Board } from './model'
import type { CanvasNode } from './nodes'
import { treeCurve } from './edgeGeometry'
import { inspectCanvasImage } from './imageHeader'
import { loadThumbnailAssetPreview, loadThumbnailScene, readThumbnail, writeThumbnail } from './storage'
import type { Point } from './viewport'
import { geometryPath } from './preciseGeometry'
import { growBounds } from './selectionHit'
import { hasTransform,nodeMatrix } from './nodeTransform'
import type { WorldBounds } from './nodeGeometry'
import { inkPaths } from './inkGeometry'
import { customMindAppearance,mindTextFrame,outlinePath,outlineDetails } from './outline'

import { thumbnailPlan, thumbnailWidth, thumbnailHeight } from './thumbnailPlan'
const maxPreviewBytes = 2 * 1024 ** 2
const maxPreviewSide = 512
const bitmapCacheLimit = 4
const abortError = () => new DOMException('缩略图任务已取消。', 'AbortError')
const check = (signal: AbortSignal) => { if (signal.aborted) throw abortError() }
async function yieldWork(signal: AbortSignal) {
  await new Promise<void>(resolve => setTimeout(resolve, 0))
  check(signal)
}

function textInk(fill: string) {
  const h = /^#[\da-f]{6}$/i.test(fill) ? fill.slice(1) : 'ffffff'
  const [r,g,b] = [0,2,4].map(i => { const x=parseInt(h.slice(i,i+2),16)/255; return x<=.04045?x/12.92:((x+.055)/1.055)**2.4 })
  return .2126*r + .7152*g + .0722*b > .179 ? '#182431' : '#ffffff'
}
function drawNodeText(ctx: CanvasRenderingContext2D, node: Exclude<CanvasNode,{kind:'image'|'stroke'|'geometry'}>, scale: number) {
  const fontSize = node.kind === 'shape' ? 18 : node.fontSize
  const opacity=node.kind==='text'||node.kind==='mind'?node.textOpacity??1:1
  if(!opacity)return
  if (!node.text || fontSize * scale < 2 || node.width * scale < 5 || node.height * scale < 4) return
  const align = node.kind === 'shape' ? 'center' : node.align
  const ink = node.kind === 'shape' ? (node.fill === 'transparent' ? '#334155' : textInk(node.fill)) :
    node.kind === 'note' ? textInk(node.fill) : node.color
  ctx.save()
  const safe=node.kind==='mind'&&customMindAppearance(node)?mindTextFrame(node):null
  const rect=safe?{x:node.x+safe.x,y:node.y+safe.y,width:safe.width,height:safe.height}:node
  ctx.beginPath(); ctx.rect(rect.x,rect.y,rect.width,rect.height); ctx.clip()
  ctx.globalAlpha=opacity
  ctx.fillStyle = ink
  ctx.font = `${node.kind === 'text' && node.bold || node.kind === 'mind' ? '600' : '400'} ${fontSize}px system-ui, sans-serif`
  ctx.textAlign = align; ctx.textBaseline = 'top'
  const inset = safe?0:Math.min(node.width/8, node.height/5, node.kind === 'note' ? 12 : 5)
  const maxWidth = Math.max(1, rect.width - inset * 2)
  const lineHeight = fontSize * (safe?1.4:1.25)
  const maxLines = Math.max(1, Math.min(6, Math.floor((rect.height - inset * 2) / lineHeight)))
  const lines: string[] = []
  // Small preview text is intentionally bounded; never shape a huge note at once.
  const paragraphs = node.text.slice(0, 240).split('\n')
  for (const paragraph of paragraphs) {
    let row = ''
    for (const ch of paragraph) {
      if (row && ctx.measureText(row + ch).width > maxWidth) {
        lines.push(row); row = ch
        if (lines.length >= maxLines) break
      } else row += ch
    }
    if (lines.length >= maxLines) break
    lines.push(row)
    if (lines.length >= maxLines) break
  }
  const x = align === 'center' ? rect.x + rect.width/2 : align === 'right' ? rect.x+rect.width-inset : rect.x+inset
  const y = node.kind === 'shape' || node.kind === 'mind' ? rect.y+Math.max(inset,(rect.height-lines.length*lineHeight)/2) : rect.y+inset
  lines.forEach((s,i) => ctx.fillText(s,x,y+i*lineHeight,maxWidth))
  ctx.restore()
}
const inkScratch=new WeakMap<CanvasRenderingContext2D,CanvasRenderingContext2D>()
function scratchLayer(ctx:CanvasRenderingContext2D){
  let sc=inkScratch.get(ctx)
  if(!sc){const c=document.createElement('canvas');c.width=thumbnailWidth;c.height=thumbnailHeight;sc=c.getContext('2d')??undefined;if(sc)inkScratch.set(ctx,sc)}
  if(sc){sc.setTransform(1,0,0,1,0,0);sc.clearRect(0,0,thumbnailWidth,thumbnailHeight);sc.setTransform(ctx.getTransform());sc.globalAlpha=1}
  return sc
}
function drawNode(ctx: CanvasRenderingContext2D, node: Exclude<CanvasNode,{kind:'image'}>, scale: number, clip:WorldBounds) {
  if(node.kind==='geometry'){
    if(node.opacity>0){ctx.globalAlpha=node.opacity;ctx.strokeStyle=node.stroke;ctx.lineWidth=Math.max(.6/scale,node.strokeWidth);ctx.stroke(new Path2D(geometryPath(node,growBounds(clip,Math.max(.6/scale,node.strokeWidth)/2))))}
    return
  }
  if(node.kind==='stroke'){
    const {outline,texture}=inkPaths(node)
    ctx.save();ctx.translate(node.x,node.y)
    // Single outline fill: self intersections of one highlighter stroke do
    // not darken. For pencil texture use a bounded, reusable thumbnail-sized
    // scratch buffer so opacity is applied to both paths as one SVG group.
    if(texture&&node.brush.opacity<1){
      const sc=scratchLayer(ctx)
      if(sc){
        sc.fillStyle=node.brush.color
        sc.fill(new Path2D(outline),'nonzero');sc.globalAlpha=.32;sc.fillStyle='#ffffff';sc.fill(new Path2D(texture),'nonzero')
        ctx.setTransform(1,0,0,1,0,0);ctx.globalAlpha=node.brush.opacity;ctx.drawImage(sc.canvas,0,0);ctx.restore();return
      }
    }
    ctx.globalAlpha=node.brush.opacity;ctx.fillStyle=node.brush.color;ctx.fill(new Path2D(outline),'nonzero')
    if(texture){ctx.globalAlpha=node.brush.opacity*.32;ctx.fillStyle='#ffffff';ctx.fill(new Path2D(texture),'nonzero')}
    ctx.restore();return
  }
  const { x,y,width:w,height:h }=node
  if(node.kind==='text'){
    if(node.showBackground){ctx.globalAlpha=node.backgroundOpacity??1;ctx.fillStyle=node.backgroundColor??'#ffffff';ctx.fillRect(x,y,w,h)}
    if(node.showBorder){
      const lw=Math.min(node.borderWidth??1,w,h)
      if(lw>0){ctx.globalAlpha=node.borderOpacity??1;ctx.strokeStyle=node.borderColor??'#536e83';ctx.lineWidth=lw;ctx.strokeRect(x+lw/2,y+lw/2,w-lw,h-lw)}
    }
  }else if(node.kind==='mind'&&customMindAppearance(node)){
    ctx.save();ctx.translate(x,y)
    const kind=node.mindShape??'rounded',p=new Path2D(outlinePath(kind,w,h))
    ctx.globalAlpha=node.fillOpacity??1
    if(node.fillEnabled!==false){ctx.fillStyle=node.fill;ctx.fill(p)}
    const lw=node.strokeWidth??1
    ctx.globalAlpha=node.strokeOpacity??1
    if(lw>0){
      ctx.strokeStyle=node.stroke??'#536e83';ctx.lineWidth=lw;ctx.lineJoin='round';ctx.stroke(p)
      const details=outlineDetails(kind,w,h);if(details)ctx.stroke(new Path2D(details))
    }
    ctx.restore()
  }else{
    ctx.beginPath()
    if (node.kind === 'shape' && node.shape === 'ellipse') ctx.ellipse(x+w/2,y+h/2,w/2,h/2,0,0,Math.PI*2)
    else if (node.kind === 'shape' && node.shape === 'diamond') {
      ctx.moveTo(x+w/2,y);ctx.lineTo(x+w,y+h/2);ctx.lineTo(x+w/2,y+h);ctx.lineTo(x,y+h/2);ctx.closePath()
    } else if (typeof ctx.roundRect === 'function') ctx.roundRect(x,y,w,h,Math.min(w/4,h/4,node.kind==='shape'?0:6))
    else ctx.rect(x,y,w,h)
    if (node.fill !== 'transparent') {ctx.globalAlpha=node.fillOpacity??1;ctx.fillStyle=node.fill;ctx.fill()}
    if (node.kind === 'shape' && node.stroke !== 'transparent' && node.strokeWidth > 0) {
      ctx.globalAlpha=node.strokeOpacity??1;ctx.strokeStyle=node.stroke;ctx.lineWidth=Math.max(.6/scale,node.strokeWidth);ctx.lineJoin='round';ctx.stroke()
    }
  }
  drawNodeText(ctx,node,scale)
}
function placeholder(ctx: CanvasRenderingContext2D, node: Extract<CanvasNode,{kind:'image'}>, scale: number) {
  ctx.fillStyle='#d9e6e9';ctx.fillRect(node.x,node.y,node.width,node.height)
  ctx.strokeStyle='#7095a0';ctx.lineWidth=.6/scale
  ctx.strokeRect(node.x,node.y,node.width,node.height)
}
function arrow(ctx: CanvasRenderingContext2D, point: Point, tangent: Point, size: number, reverse = false) {
  const sign=reverse?-1:1, dx=tangent.x*sign, dy=tangent.y*sign
  ctx.beginPath();ctx.moveTo(point.x,point.y)
  ctx.lineTo(point.x-dx*size-dy*size*.44,point.y-dy*size+dx*size*.44)
  ctx.lineTo(point.x-dx*size+dy*size*.44,point.y-dy*size-dx*size*.44)
  ctx.closePath();ctx.fill()
}

type Decoded = { image: CanvasImageSource; width: number; height: number; release: () => void }
async function decodePreview(blob: Blob, signal: AbortSignal): Promise<Decoded> {
  check(signal)
  if (!blob.size || blob.size > maxPreviewBytes) throw new Error('预览图片超限')
  const header = inspectCanvasImage(new Uint8Array(await blob.arrayBuffer()))
  check(signal)
  if (header.width > maxPreviewSide || header.height > maxPreviewSide || header.mime !== blob.type) throw new Error('预览图片超限或类型异常')
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob)
    if (signal.aborted || bitmap.width > maxPreviewSide || bitmap.height > maxPreviewSide) { bitmap.close(); check(signal); throw new Error('预览尺寸异常') }
    return { image: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close() }
  }
  const url = URL.createObjectURL(blob)
  const img = new Image()
  try {
    img.src = url; await img.decode(); check(signal)
    if (img.naturalWidth > maxPreviewSide || img.naturalHeight > maxPreviewSide) throw new Error('预览尺寸异常')
    return { image: img, width: img.naturalWidth, height: img.naturalHeight, release: () => {img.removeAttribute('src');URL.revokeObjectURL(url)} }
  } catch(e) {img.removeAttribute('src');URL.revokeObjectURL(url);throw e}
}

export async function renderBoardThumbnail(board: Board, signal: AbortSignal): Promise<Blob> {
  check(signal)
  const cached = await readThumbnail(board)
  check(signal)
  if (cached) {
    try {
      const header=inspectCanvasImage(new Uint8Array(await cached.arrayBuffer()));check(signal)
      if(header.mime===cached.type&&header.width===thumbnailWidth&&header.height===thumbnailHeight)return cached
    } catch {check(signal)}
  }
  const {nodes,edges,groups} = await loadThumbnailScene(board)
  check(signal)
  const plan = thumbnailPlan(nodes,edges,groups)
  const c=document.createElement('canvas');c.width=thumbnailWidth;c.height=thumbnailHeight
  const ctx=c.getContext('2d')
  if (!ctx) throw new Error('浏览器无法绘制预览')
  // A blank board is a transparent cached tile; the CSS dot grid underneath
  // follows the current theme and remains visible without another DB write.
  if (!plan.empty) {
    ctx.fillStyle='#f5f8fa';ctx.fillRect(0,0,c.width,c.height)
    ctx.fillStyle='#cedde3'
    for (let x=8;x<c.width;x+=12) for(let y=8;y<c.height;y+=12){ctx.beginPath();ctx.arc(x,y,.8,0,Math.PI*2);ctx.fill()}
  }
  const bitmaps=new Map<string,Decoded>()
  try {
    if (!plan.empty) {
      const s=plan.scale
      ctx.setTransform(s,0,0,s,plan.tx,plan.ty)
      ctx.lineCap='round';ctx.lineJoin='round'
      let i=0
      for (const t of plan.trees) {
        check(signal);ctx.strokeStyle=t.stroke;ctx.lineWidth=Math.max(.55/s,t.width);ctx.stroke(new Path2D(treeCurve(t.from,t.to)))
        if (++i%64===0) await yieldWork(signal)
      }
      for (const {edge,geometry:g} of plan.ordinary) {
        check(signal)
        if(edge.opacity===0)continue
        const alpha=edge.opacity??1
        const layer=alpha===1?undefined:scratchLayer(ctx),target=layer??ctx
        target.save();target.globalAlpha=layer?1:alpha;target.strokeStyle=edge.stroke;target.fillStyle=edge.stroke
        target.lineJoin='round';target.lineCap='round';target.lineWidth=Math.max(.65/s,edge.strokeWidth)
        target.setLineDash(edge.dash?[target.lineWidth*3,target.lineWidth*2]:[])
        target.stroke(new Path2D(g.d));target.setLineDash([])
        const size=Math.max(3/s,Math.min(6/s,edge.strokeWidth*4))
        if(edge.arrow==='start'||edge.arrow==='both')arrow(target,g.from,g.startTangent,size,true)
        if(edge.arrow==='end'||edge.arrow==='both')arrow(target,g.to,g.endTangent,size)
        if(edge.label && s*12>=3) {target.font='12px system-ui';target.textAlign='center';target.textBaseline='bottom';target.fillText(edge.label.slice(0,28),g.label.x,g.label.y-2)}
        target.restore()
        if(layer){ctx.save();ctx.setTransform(1,0,0,1,0,0);ctx.globalAlpha=alpha;ctx.drawImage(layer.canvas,0,0);ctx.restore()}
        if (++i%64===0) await yieldWork(signal)
      }
      const clip={left:-plan.tx/s,top:-plan.ty/s,right:(c.width-plan.tx)/s,bottom:(c.height-plan.ty)/s}
      for (const node of plan.visible) {
        check(signal)
        ctx.save()
        try {
        if(node.kind!=='geometry'&&hasTransform(node)){ctx.transform(...nodeMatrix(node));ctx.translate(-node.x,-node.y)}
        if (node.kind !== 'image') drawNode(ctx,node,s,clip)
        else {
          // An image too small to occupy a whole preview pixel is represented by
          // its box, not decoded. Actual visible images use only saved previews.
          placeholder(ctx,node,s)
          if (node.width*s>=2 && node.height*s>=2) {
            let bitmap=bitmaps.get(node.assetId)
            if(bitmap){bitmaps.delete(node.assetId);bitmaps.set(node.assetId,bitmap)}
            else {
              try {
                const preview=await loadThumbnailAssetPreview(board,node.assetId);check(signal)
                bitmap=await decodePreview(preview,signal)
                if(signal.aborted){bitmap.release();check(signal)}
                bitmaps.set(node.assetId,bitmap)
                if(bitmaps.size>bitmapCacheLimit){
                  const [id,old]=bitmaps.entries().next().value!;old.release();bitmaps.delete(id)
                }
              } catch(e) {check(signal);throw e}
            }
            const ratio=Math.min(node.width/bitmap.width,node.height/bitmap.height)
            const w=bitmap.width*ratio,h=bitmap.height*ratio
            ctx.drawImage(bitmap.image,node.x+(node.width-w)/2,node.y+(node.height-h)/2,w,h)
          }
        }
        } finally {ctx.restore()}
        if (++i%48===0) await yieldWork(signal)
      }
    }
    check(signal)
    const blob=await new Promise<Blob>((resolve,reject)=>c.toBlob(b=>b&&b.size&&b.size<=256*1024?resolve(b):reject(new Error('缩略图编码失败')),'image/webp',.80))
    check(signal)
    if (!(await writeThumbnail(board,blob))) throw abortError()
    check(signal)
    return blob
  } finally {
    for(const bitmap of bitmaps.values())bitmap.release()
    c.width=1;c.height=1
  }
}
