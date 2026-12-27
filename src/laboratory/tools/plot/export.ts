export type Options={grid:boolean;axes:boolean;legend:boolean;margin:boolean}
type Legend={text:string;color:string;dash:boolean}
const ns='http://www.w3.org/2000/svg'
export function viewSvg(live:SVGSVGElement,options:Options,curves:Legend[],background:string,textColor:string){
  const chart=live.cloneNode(true) as SVGSVGElement
  chart.removeAttribute('class');chart.removeAttribute('style');chart.removeAttribute('tabindex')
  for(const layer of chart.querySelectorAll('[data-layer]')){
    const key=layer.getAttribute('data-layer')
    if(key==='cursor'||key==='grid'&&!options.grid||key==='axes'&&!options.axes)layer.remove()
  }
  const w=live.viewBox.baseVal.width,h=live.viewBox.baseVal.height,m=options.margin?20:0
  const height=h+m*2+(options.legend?curves.length*21:0),width=w+m*2
  const root=document.createElementNS(ns,'svg')
  root.setAttribute('width',String(width));root.setAttribute('height',String(height));root.setAttribute('viewBox','0 0 '+width+' '+height)
  const bg=document.createElementNS(ns,'rect');bg.setAttribute('width','100%');bg.setAttribute('height','100%');bg.setAttribute('fill',background);root.append(bg)
  chart.setAttribute('x',String(m));chart.setAttribute('y',String(m));chart.setAttribute('width',String(w));chart.setAttribute('height',String(h));root.append(chart)
  if(options.legend)curves.forEach((row,i)=>{
    const y=m+h+16+i*21,line=document.createElementNS(ns,'line'),t=document.createElementNS(ns,'text')
    line.setAttribute('x1',String(m+3));line.setAttribute('x2',String(m+25));line.setAttribute('y1',String(y-4));line.setAttribute('y2',String(y-4));line.setAttribute('stroke',row.color);line.setAttribute('stroke-width','2.5');if(row.dash)line.setAttribute('stroke-dasharray','5 3')
    t.setAttribute('x',String(m+31));t.setAttribute('y',String(y));t.setAttribute('fill',textColor);t.setAttribute('font-family','sans-serif');t.setAttribute('font-size','12');t.textContent=row.text;root.append(line,t)
  })
  return {svg:new XMLSerializer().serializeToString(root),width,height}
}
export async function renderFile(source:ReturnType<typeof viewSvg>,format:'svg'|'png',signal:AbortSignal){
  const blob=new Blob([source.svg],{type:'image/svg+xml;charset=utf-8'})
  if(format==='svg')return blob
  const url=URL.createObjectURL(blob),img=new Image()
  try{
    img.src=url;await img.decode();signal.throwIfAborted()
    const c=document.createElement('canvas');c.width=source.width;c.height=source.height
    const ctx=c.getContext('2d');if(!ctx)throw Error('浏览器无法生成 PNG。')
    ctx.drawImage(img,0,0)
    return await new Promise<Blob>((resolve,reject)=>c.toBlob(b=>b?resolve(b):reject(Error('PNG 导出失败。')),'image/png'))
  }finally{URL.revokeObjectURL(url)}
}
