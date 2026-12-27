// #62 independent fixtures; generated in memory, never user documents.
// Build standard cross-reference tables (no PDF writer dependency shared with the product).
export function mediaPdf(tag, count, cropped = false) {
  const ascii = text => Buffer.from(text, 'ascii')
  const objs=[null,'<< /Type /Catalog /Pages 2 0 R >>',null,'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
  const kids=[]
  for(let n=1;n<=count;n++){
    const p=objs.length, w=280+(tag.charCodeAt(0)%11)*7+n, h=390+3*n, rotate=n%2?90:0
    const stream='0.15 0.52 0.70 rg 24 110 164 82 re f\n0.2 0.2 0.2 rg BT /F0 24 Tf 24 250 Td ('+tag+n+') Tj ET\n'
    objs.push('<< /Type /Page /Parent 2 0 R /Resources << /Font << /F0 3 0 R >> >> /MediaBox [0 0 '+w+' '+h+'] /Rotate '+rotate+(cropped?' /CropBox [8 12 '+(w-17)+' '+(h-31)+']':'')+' /Contents '+(p+1)+' 0 R >>','<< /Length '+ascii(stream).length+' >>\nstream\n'+stream+'endstream')
    kids.push(p+' 0 R')
  }
  objs[2]='<< /Type /Pages /Count '+count+' /Kids ['+kids.join(' ')+'] >>'
  const chunks=[ascii('%PDF-1.4\n')], offsets=[0];let len=chunks[0].length
  for(let i=1;i<objs.length;i++){offsets.push(len);const b=ascii(i+' 0 obj\n'+objs[i]+'\nendobj\n');chunks.push(b);len+=b.length}
  chunks.push(ascii('xref\n0 '+objs.length+'\n0000000000 65535 f \n'+offsets.slice(1).map(o=>String(o).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size '+objs.length+' /Root 1 0 R >>\nstartxref\n'+len+'\n%%EOF\n'))
  return Buffer.concat(chunks)
}
export async function readPdf(bytes) {
  const {getDocument,OPS}=await import('pdfjs-dist/legacy/build/pdf.mjs')
  const task=getDocument({data:Uint8Array.from(bytes),useWorkerFetch:false,disableFontFace:true,verbosity:0,isEvalSupported:false})
  try{
    const doc=await task.promise, result=[]
    for(let n=1;n<=doc.numPages;n++){
      const p=await doc.getPage(n), content=await p.getTextContent(), ops=await p.getOperatorList()
      result.push({text:content.items.map(x=>x.str).join('').trim(),box:[...p.view],angle:p.rotate,vector:ops.fnArray.includes(OPS.constructPath)})
      p.cleanup()
    }
    return result
  } finally { await task.destroy() }
}
// Independent PDF.js raster evidence: check the asymmetric blue vector rectangle,
// not the writer's own interpretation of rotation or text object's angle.
export async function paintedBounds(bytes, number, rotation) {
  const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs')
  const task=getDocument({data:Uint8Array.from(bytes),useWorkerFetch:false,disableFontFace:true,verbosity:0})
  try{
    const doc=await task.promise,p=await doc.getPage(number)
    const v=p.getViewport({scale:1,...(rotation===undefined?{}:{rotation})}),surface=doc.canvasFactory.create(Math.ceil(v.width),Math.ceil(v.height))
    try{
      await p.render({canvas:surface.canvas,canvasContext:surface.context,viewport:v}).promise
      const w=surface.canvas.width,h=surface.canvas.height,pixels=surface.context.getImageData(0,0,w,h).data
      const bounds=[w,h,-1,-1];let area=0
      for(let y=0;y<h;y++)for(let x=0;x<w;x++){
        const i=4*(y*w+x),r=pixels[i],g=pixels[i+1],b=pixels[i+2]
        if(r<90&&g>100&&b>g+25){bounds[0]=Math.min(x,bounds[0]);bounds[1]=Math.min(y,bounds[1]);bounds[2]=Math.max(x,bounds[2]);bounds[3]=Math.max(y,bounds[3]);area++}
      }
      return {size:[w,h],bounds,area}
    }finally{p.cleanup();doc.canvasFactory.destroy(surface)}
  }finally{await task.destroy()}
}
// Distinct, readable landscape posters, 960×640 each. Generate locally with the same
// browser's PNG encoder; no images loaded or copied from any external source.
export async function landscapes(page, count=30) {
  const encoded=await page.evaluate(async n=>{
    const rows=[], pal=[['#243B69','#D57977'],['#125951','#EBBC70'],['#463B65','#CA8DB6']]
    for(let i=0;i<n;i++){
      const c=document.createElement('canvas');c.width=960;c.height=640
      const ctx=c.getContext('2d'),[sky,sand]=pal[i%3], g=ctx.createLinearGradient(0,0,840,550)
      g.addColorStop(0,sky);g.addColorStop(1,sand);ctx.fillStyle=g;ctx.fillRect(0,0,960,640)
      ctx.fillStyle='#ffe6b1';ctx.beginPath();ctx.arc(700+i%7*12,155,67,0,Math.PI*2);ctx.fill()
      for(let k=0;k<3;k++){
        ctx.fillStyle=['#385466','#283F50','#172F3A'][k];ctx.beginPath();ctx.moveTo(0,640)
        for(let x=0;x<=960;x+=12)ctx.lineTo(x,335+k*60+Math.sin((x+i*12)/97+k)*58+Math.sin(x/67+k)*28)
        ctx.lineTo(960,640);ctx.closePath();ctx.fill()
      }
      ctx.fillStyle='#f7f1e8';ctx.font='bold 41px sans-serif';ctx.fillText('ORBIT  /  FIELD STUDY',50,97)
      ctx.font='24px sans-serif';ctx.fillText('SYNTHETIC SCENE   '+String(i+1).padStart(2,'0'),52,137)
      rows.push(c.toDataURL('image/png').split(',')[1]);c.width=c.height=1
    }
    return rows
  },count)
  return encoded.map((s,i)=>({name:'山脊-'+String(i+1).padStart(2,'0')+'.png',mimeType:'image/png',buffer:Buffer.from(s,'base64')}))
}
