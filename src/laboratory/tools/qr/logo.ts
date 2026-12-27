import { inspectCanvasImage } from '../../../canvas/imageHeader.ts'
export async function localLogo(file:File):Promise<string>{
  if (!file.size || file.size>2*1024**2) throw new Error('Logo 必须是非空且不超过 2 MiB 的本地静态图片。')
  const header=inspectCanvasImage(new Uint8Array(await file.arrayBuffer()))
  if (header.width*header.height>2_000_000 || Math.max(header.width,header.height)>2048) throw new Error('Logo 解码像素超限：最多 200 万像素，最长边 2048。')
  const url=URL.createObjectURL(file.slice(0,file.size,header.mime)),i=new Image()
  try{
    i.src=url;await i.decode()
    const w=i.naturalWidth,h=i.naturalHeight
    if(!((w===header.width&&h===header.height)||(w===header.height&&h===header.width)))throw new Error('Logo 尺寸与文件头不符。')
    const k=Math.min(1,160/Math.max(w,h)), c=document.createElement('canvas')
    c.width=Math.max(1,Math.round(w*k));c.height=Math.max(1,Math.round(h*k))
    const g=c.getContext('2d');if(!g)throw new Error('浏览器不能读取此 Logo。')
    g.drawImage(i,0,0,c.width,c.height)
    return c.toDataURL('image/png')
  }finally{URL.revokeObjectURL(url)}
}
