import { pathData, type Layout } from './model.ts'
export interface ArtStyle {to:string|null; rounded:boolean; logo:string|null; percent:number}
export const defaultArt:ArtStyle={to:null,rounded:false,logo:null,percent:14}
export function art(l:Layout,s:ArtStyle){
  if (![l.fg,l.bg,...(s.to?[s.to]:[])].every(c=>/^#[0-9a-f]{6}$/i.test(c)) ||
    (s.logo && !/^data:image\/png;base64,[A-Za-z\d+/]+=*$/.test(s.logo)) ||
    !Number.isInteger(s.percent) || s.percent<8 || s.percent>20) throw new Error('样式超出安全范围。')
  const {size,data,reservedBit}=l.grid,{scale:k,offset:o}=l
  const delta=(n:number)=>Math.round(n*100)/100
  const boxSide=Math.max(1,Math.floor(size*k*s.percent/100))
  const boxAt=Math.floor((l.pixels-boxSide)/2)
  const rect=(x:number,y:number)=>`M${x} ${y}h${k}v${k}h-${k}z`
  const protect:string[]=[], normal:string[]=[], stamp:string[]=[]
  const simplified=!s.to&&!s.rounded&&!s.logo
  if(!simplified){
    if(!reservedBit) throw new Error('缺少二维码功能图案，无法生成高级样式。')
    for(let j=0;j<size;j++)for(let i=0;i<size;i++){
      const n=j*size+i, x=o+i*k, y=o+j*k, fixed=!!reservedBit[n]
      if(s.logo && !fixed && x+k>boxAt && y+k>boxAt && x<boxAt+boxSide && y<boxAt+boxSide)stamp.push(rect(x,y))
      if(!data[n])continue
      if(fixed || !s.rounded){(fixed?protect:normal).push(rect(x,y));continue}
      const r=delta(k*.24), h=delta(k-2*r)
      normal.push(`M${delta(x+r)} ${y}h${h}q${r} 0 ${r} ${r}v${h}q0 ${r} -${r} ${r}h-${h}q-${r} 0 -${r} -${r}v-${h}q0 -${r} ${r} -${r}z`)
    }
  }
  return {pixels:l.pixels,fg:l.fg,bg:l.bg,...s, normal:simplified?pathData(l):normal.join(''),protect:protect.join(''),stamp:stamp.join(''),boxAt,boxSide}
}
export type Artwork=ReturnType<typeof art>
/** All untrusted text stays in the encoder. This serializes only typed geometry,
 * validated hex colors and a locally rasterized PNG (never source SVG/HTML). */
export function artXml(a:Artwork){
  const {pixels:p,to,fg,bg,normal,protect,stamp,logo,boxAt:q,boxSide:n,rounded}=a
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${p}" height="${p}" viewBox="0 0 ${p} ${p}"><defs>${to?`<linearGradient id="qrG" gradientUnits="userSpaceOnUse" x2="${p}" y2="${p}"><stop stop-color="${fg}"/><stop offset="1" stop-color="${to}"/></linearGradient>`:''}${logo?`<clipPath id="qrL"><path d="${stamp}"/></clipPath>`:''}</defs><rect width="${p}" height="${p}" fill="${bg}"/><path fill="${to?'url(#qrG)':fg}" d="${normal}" shape-rendering="${rounded?'geometricPrecision':'crispEdges'}"/>${protect?`<path fill="${fg}" d="${protect}" shape-rendering="crispEdges"/>`:''}${logo?`<g clip-path="url(#qrL)"><rect x="${q}" y="${q}" width="${n}" height="${n}" fill="${bg}"/><image x="${q}" y="${q}" width="${n}" height="${n}" href="${logo}"/></g>`:''}</svg>`
}

export const artworkBlob=(a:Artwork)=>new Blob([artXml(a)],{type:'image/svg+xml'})
export async function raster(a:Artwork):Promise<HTMLCanvasElement>{
  const url=URL.createObjectURL(artworkBlob(a)), img=new Image()
  try{
    img.src=url;await img.decode()
    const c=document.createElement('canvas');c.width=c.height=a.pixels
    const g=c.getContext('2d',{willReadFrequently:true});if(!g)throw new Error('无法读取二维码画面。')
    g.drawImage(img,0,0);return c
  }finally{URL.revokeObjectURL(url)}
}
export async function artworkPng(a:Artwork){
  const c=await raster(a)
  try{return await new Promise<Blob>((ok,fail)=>c.toBlob(b=>b?ok(b):fail(new Error('PNG 生成失败。')),'image/png'))}
  finally{c.width=c.height=1}
}
