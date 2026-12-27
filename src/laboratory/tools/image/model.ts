/** Limits apply before allocating a decode surface, not just after compression. */
export const IMAGE_LIMITS = {count:30, file:20*1024**2, inputs:128*1024**2, outputs:128*1024**2,
  pixels:16_000_000, side:8192, thumbnail:160, attempts:7, timeoutMs:60_000} as const
export type Size = {width:number;height:number}
export type Crop = Size & {x:number;y:number}
export type Format = 'image/jpeg'|'image/webp'|'image/png'
export type Settings = {format:Format; quality:number; longest:number; targetKiB:number; background:string;
  width:number;height:number;locked:boolean;upscale:boolean}
export const defaults:Settings = {format:'image/jpeg',quality:86,longest:0,targetKiB:0,background:'#ffffff',width:0,height:0,locked:true,upscale:false}
export const full = ({width,height}:Size):Crop => ({x:0,y:0,width,height})
const clamp = (n:number,min:number,max:number) => Math.max(min,Math.min(max,Math.round(Number.isFinite(n)?n:min)))
export function checkSize(s:Size) {
  if(!Number.isInteger(s.width)||!Number.isInteger(s.height)||Math.min(s.width,s.height)<1||
    Math.max(s.width,s.height)>IMAGE_LIMITS.side||s.width*s.height>IMAGE_LIMITS.pixels)
    throw Error('尺寸超限：最长边 8192 像素、总计 1600 万像素。请先缩小或分割图片。')
}
export function bounded(s:Size,c:Crop):Crop {
  const width=clamp(c.width,1,s.width),height=clamp(c.height,1,s.height)
  return {width,height,x:clamp(c.x,0,s.width-width),y:clamp(c.y,0,s.height-height)}
}
export function ratioSize(w:number,h:number,ratio:number):Size {
  const width=Math.max(1,Math.min(w,h*ratio))
  return {width:Math.max(1,Math.round(width)),height:Math.max(1,Math.min(h,Math.round(width/ratio)))}
}
export function fitRatio(s:Size,r:number):Crop {
  if(!r)return full(s)
  const d=ratioSize(s.width,s.height,r)
  return bounded(s,{...d,x:(s.width-d.width)/2,y:(s.height-d.height)/2})
}
/** The opposite corner stays pinned. Deltas are in oriented source pixels. */
export function dragCrop(s:Size,base:Crop,handle:string,dx:number,dy:number,ratio:number):Crop {
  if(handle==='move')return bounded(s,{...base,x:base.x+dx,y:base.y+dy})
  const left=handle.includes('w'),top=handle.includes('n'),anchorX=left?base.x+base.width:base.x,anchorY=top?base.y+base.height:base.y
  const maxW=left?anchorX:s.width-anchorX,maxH=top?anchorY:s.height-anchorY
  const w=clamp(base.width+(left?-dx:dx),1,maxW),h=clamp(base.height+(top?-dy:dy),1,maxH)
  const d=ratio?ratioSize(Math.min(maxW,Math.abs(dx)>=Math.abs(dy)*ratio?w:h*ratio),maxH,ratio):{width:w,height:h}
  return bounded(s,{...d,x:left?anchorX-d.width:anchorX,y:top?anchorY-d.height:anchorY})
}
export function editCrop(s:Size,c:Crop,key:keyof Crop,n:number,r:number):Crop {
  if(key==='x'||key==='y')return bounded(s,{...c,[key]:n})
  const maxW=s.width-c.x,maxH=s.height-c.y
  const d=r?ratioSize(Math.min(maxW,Math.max(1,key==='width'?n:n*r)),maxH,r):
    {...c,[key]:clamp(n,1,key==='width'?maxW:maxH)}
  return bounded(s,{...c,...d})
}
export function outputSize(c:Size,opts:Settings):Size {
  const w=opts.width||0,h=opts.height||0
  let width=c.width,height=c.height
  if(opts.locked){
    const factor=w&&h?Math.min(w/width,h/height):w?w/width:h?h/height:1
    width*=factor;height*=factor
  }else {width=w||width;height=h||height}
  if(!opts.upscale){width=Math.min(c.width,width);height=Math.min(c.height,height)}
  const f=opts.longest?Math.min(1,opts.longest/Math.max(width,height)):1
  const out={width:Math.max(1,Math.round(width*f)),height:Math.max(1,Math.round(height*f))}
  checkSize(out);return out
}
export function outputName(original:string,template:string,fmt:Format,idx:number){
  const stem=original.replace(/\.[^.]+$/u,'')||'图片',ext=fmt==='image/jpeg'?'jpg':fmt.slice(6)
  return (template.trim()||'{name}-处理').replace(/\{name\}|\{n\}/gu,m=>m==='{name}'?stem:String(idx+1))+'.'+ext
}
export type Inspected=Size & {thumbnail:Blob;mime:Format}
export type Encoded=Size & {blob:Blob;attempts:number;met:boolean}
export type Input={kind:'inspect';file:Blob}|{kind:'encode';file:Blob;crop:Crop;settings:Settings;remaining:number}
/** Only quality changes; never silently substitute a smaller pixel size. */
export async function encodeTarget<T extends {size:number}>(fmt:Format,quality:number,target:number,encode:(quality:number)=>Promise<T>){
  let tries=1,high=clamp(quality,1,100),best=await encode(high/100)
  if(fmt==='image/png'||!target||best.size<=target)return {best,tries}
  let low=1
  let smallest=await encode(.01);tries++
  if(smallest.size<best.size)best=smallest
  if(smallest.size>target||high===1)return {best,tries}
  while(tries<IMAGE_LIMITS.attempts&&high-low>1){
    const mid=Math.floor((low+high)/2),next=await encode(mid/100);tries++
    if(next.size<=target){smallest=next;low=mid}else high=mid
  }
  return {best:smallest,tries}
}
