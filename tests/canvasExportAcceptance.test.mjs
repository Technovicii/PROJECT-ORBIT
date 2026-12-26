// Independent decoded-pixel and PDF.js assertions. No screenshots of the editor
// stand in for file output; the production endpoints generate the tested bytes.
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {inflateSync} from 'node:zlib'
import {board,installPdfReader,outputFile} from './canvasExportQaHelpers.mjs'

test('作品范围：可见锁定/组内部连接、纸外元素、中文及 EXIF 转向照片；PNG/JPG 解码与 SVG 成品隐私',async t=>{
  const {page:p,ids}=await board(t)
  const got=await p.evaluate(async ids=>{
    const raw=await ops.loadScene(ids.board),api=qaV6,asset=id=>ops.loadAsset(id,ids.board)
    const build=scope=>api.buildExportScene(raw,scope)
    const whole=build({kind:'whole'}),sel=build({kind:'selection',keys:['group:'+ids.group]})
    const crop=build({kind:'region',bounds:{left:-246,top:-46,right:-88,bottom:85}})
    const size={width:158,height:131},inspect=async blob=>{
      const bm=await createImageBitmap(blob),c=document.createElement('canvas');c.width=bm.width;c.height=bm.height
      const g=c.getContext('2d');g.drawImage(bm,0,0);bm.close()
      const at=(x,y)=>[...g.getImageData(x,y,1,1).data]
      const px=g.getImageData(0,0,c.width,c.height).data
      let magenta=0,teal=0
      for(let i=0;i<px.length;i+=4){
        if(px[i+3]>230&&px[i]>190&&px[i+1]<50&&px[i+2]>150)magenta++
        if(px[i+3]>230&&px[i]<40&&px[i+1]>80&&px[i+2]>75)teal++
      }
      return {w:c.width,h:c.height,corner:at(1,1),mid:at(Math.floor(c.width/2),Math.floor(c.height/2)),magenta,teal}
    }
    const png=await api.renderRaster(crop,asset,size,'png'),jpg=await api.renderRaster(crop,asset,{...size,background:'#ffffff',quality:.9},'jpg')
    const svg=await api.renderSvg(crop,asset,size),xml=await svg.text(),dom=new DOMParser().parseFromString(xml,'image/svg+xml')
    const imgs=[...dom.querySelectorAll('image')],entries=[]
    for(const im of imgs){
      const u=im.getAttribute('href')??im.getAttributeNS('http://www.w3.org/1999/xlink','href')
      if(!u||!u.startsWith('data:image/'))throw Error('Expected a self-contained cropped raster only')
      const [info,data]=u.split(','),bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0))
      entries.push({sample:await inspect(new Blob([bytes],{type:info.match(/data:([^;]+)/)[1]})),exif:new TextDecoder('latin1').decode(bytes).includes('Exif\u0000\u0000')})
    }
    // Loading SVG as an image in this offline context verifies portability too.
    const el=new Image(),url=URL.createObjectURL(svg)
    try{el.src=url;await el.decode()}finally{URL.revokeObjectURL(url)}
    const wholeSvg=await (await api.renderSvg(whole,asset,{width:780,height:400})).text()
    const selectedSvg=await (await api.renderSvg(sel,asset,{width:370,height:230})).text()
    const unsafe=!!dom.querySelector('parsererror,script,foreignObject,style')||
      [...dom.querySelectorAll('*')].some(n=>[...n.attributes].some(a=>/^on/.test(a.name)))
    return {png:await inspect(png),jpg:await inspect(jpg),images:entries,unsafe,viewBox:dom.documentElement.getAttribute('viewBox'),xml:xml.slice(0,200),
      containsPrivate:[...Object.values(ids),'QA-HIDDEN-DRAFT-38','QA-FOLDED-LEAF-64'].some(v=>[xml,wholeSvg,selectedSvg].some(s=>s.includes(v))),
      wholeText:whole.commands.filter(x=>x.kind==='text').map(x=>x.value).join(''),selText:sel.commands.filter(x=>x.kind==='text').map(x=>x.value).join(''),
      vector:wholeSvg.includes('<path'),hasInk:whole.commands.some(x=>x.kind==='ink'),selectedWidth:sel.bounds.right-sel.bounds.left,wholeBounds:whole.bounds}
  },ids)
  assert.deepEqual([got.png.w,got.png.h,got.jpg.w,got.jpg.h],[158,131,158,131])
  assert.equal(got.png.corner[3],0);assert.ok(got.jpg.corner.every(x=>x>=245))
  assert.ok(got.images.some(x=>x.sample.teal>6000))
  for(const v of [got.png,got.jpg]){
    assert.ok(v.teal>6000,JSON.stringify(v));assert.equal(v.magenta,0,'private right half should not be recoverable even by extracting SVG image')
  }
  assert.ok(got.images.every(x=>x.sample.magenta===0));assert.ok(got.images.length);assert.ok(got.images.every(x=>!x.exif));assert.ok(got.viewBox)
  assert.equal(got.unsafe,false);assert.equal(got.containsPrivate,false)
  assert.ok(got.vector&&got.hasInk);assert.match(got.wholeText,/定稿/);assert.match(got.wholeText,/风帆结构/)
  assert.match(got.selText,/设计线/);assert.doesNotMatch(got.selText,/方案标注|定稿|结构说明/)
  assert.ok(got.wholeBounds.left<0&&got.wholeBounds.right>=410&&got.selectedWidth<430)
})

test('PDF.js 回读 A4 横向真实尺寸、按序四张及拼缝标记；A3 纵向透明区留白、中文栅格和区域安全',async t=>{
  const {page:p,ids}=await board(t);await installPdfReader(p)
  const result=await p.evaluate(async ids=>{
    const raw=await ops.loadScene(ids.board),asset=id=>ops.loadAsset(id,ids.board)
    const base=qaV6.defaultPdfOptions(),fit={...base,paper:'A3',orientation:'portrait',marginMm:10,mode:'fit',dpi:144,scale:1}
    const tile={...base,paper:'A4',orientation:'landscape',marginMm:10,mode:'tile',dpi:144,scale:1}
    const fresh=(kind,x,y,w,h,z,more)=>Object.assign(ops.createNode(kind,ids.board,{x,y,width:w,height:h},z),more)
    const w=(297-20)*96/25.4,h=(210-20)*96/25.4
    const cols=['#ce3737','#348754','#385fae','#d5ac37'],ns=cols.map((color,i)=>
      fresh('shape',-10+(i%2)*w,-15+Math.floor(i/2)*h,w,h,0,{fill:color,stroke:'transparent',strokeWidth:0}))
    const region={kind:'region',bounds:{left:-10,top:-15,right:-10+2*w-4,bottom:-15+2*h-4}}
    const scene=qaV6.buildExportScene({nodes:ns,edges:[],groups:[]},region)
    const out=await qaV6.renderPdf(scene,asset,tile,{}),pages=await readQaPdf(new Uint8Array(await out.arrayBuffer()))
    const pix=(v,x,y)=>[...v.ctx.getImageData(x,y,1,1).data].slice(0,3)
    const samples=pages.map(v=>({w:v.width,h:v.height,text:v.text,corner:pix(v,2,3),center:pix(v,Math.floor(v.width/2),Math.floor(v.height/2)),left:pix(v,32,80),right:pix(v,Math.floor(v.width)-34,80)}))
    const crop=qaV6.buildExportScene(raw,{kind:'region',bounds:{left:-246,top:-157,right:-88,bottom:83}})
    const file=await qaV6.renderPdf(crop,asset,fit,{}),bytes=new Uint8Array(await file.arrayBuffer()),[doc]=await readQaPdf(bytes.slice())
    const px=doc.ctx.getImageData(0,0,doc.canvas.width,doc.canvas.height).data
    let magenta=0,teal=0,dark=0
    for(let i=0;i<px.length;i+=4){
      if(px[i]>200&&px[i+1]<40&&px[i+2]>155)magenta++
      if(px[i]<40&&px[i+1]>90&&px[i+2]>90)teal++
      // The top portion contains only the Chinese heading. Count actual ink.
      if(Math.floor(i/4/doc.canvas.width)<doc.canvas.height*.37&&px[i]<70&&px[i+1]<85&&px[i+2]<110)dark++
    }
    return {samples,pages:pages.length,cropPage:[doc.width,doc.height],magenta,teal,dark,bytes:Array.from(bytes),text:doc.text}
  },ids)
  assert.equal(result.pages,4)
  const colors=[[206,55,55],[52,135,84],[56,95,174],[213,172,55]]
  result.samples.forEach((s,i)=>{
    assert.ok(Math.abs(s.w-841.89)<.1&&Math.abs(s.h-595.28)<.1);assert.equal(s.text,'');assert.deepEqual(s.corner,[255,255,255])
    for(const sample of [s.center,s.left,s.right])assert.ok(sample.every((n,k)=>Math.abs(n-colors[i][k])<14),JSON.stringify({i,s}))
  })
  assert.ok(Math.abs(result.cropPage[0]-841.89)<.1&&Math.abs(result.cropPage[1]-1190.55)<.1)
  assert.equal(result.text,'');assert.ok(result.dark>150&&result.teal>10000);assert.equal(result.magenta,0)
  // Inspect the embedded image streams, not only displayed page pixels. A full
  // source photo clipped by PDF tags would leak the magenta area to extraction.
  const pdf=Buffer.from(result.bytes),raw=pdf.toString('latin1');await outputFile('46-crop-A3.pdf',pdf)
  assert.doesNotMatch(raw,/QA-HIDDEN|QA-FOLDED|Exif\x00\x00/)
  const images=[...raw.matchAll(/(\d+) 0 obj\s*(<<[^>]*\/Subtype\s*\/Image[^>]*>>)\s*stream\r?\n/g)]
  assert.ok(images.length>0)
  for(const match of images){
    assert.match(match[2],/FlateDecode/);const len=Number(match[2].match(/\/Length\s+(\d+)/)?.[1]);assert.ok(len>0)
    const offset=match.index+match[0].length,bits=inflateSync(pdf.subarray(offset,offset+len))
    let magenta=0;for(let i=0;i+2<bits.length;i+=3)if(bits[i]>200&&bits[i+1]<40&&bits[i+2]>155)magenta++
    assert.equal(magenta,0)
  }
})

test('典型及大图合成板：保留原图清晰度、记录导出墙钟/文件字节及预计内存，极宽尺寸先拒绝',async t=>{
  const {page:p,ids}=await board(t)
  const data=await p.evaluate(async ids=>{
    const s=await ops.loadScene(ids.board),qa=qaV6,results=[]
    for(const large of [false,true]){
      let scene=qa.buildExportScene(s,{kind:'whole'}),read=id=>ops.loadAsset(id,ids.board),megapixels=0
      if(large){
        const c=document.createElement('canvas');c.width=3840;c.height=2160
        const g=c.getContext('2d'),grad=g.createLinearGradient(0,0,c.width,c.height);grad.addColorStop(0,'#165174');grad.addColorStop(1,'#b5efae')
        g.fillStyle=grad;g.fillRect(0,0,c.width,c.height);g.fillStyle='#ffffff';g.fillRect(170,120,7,8)
        const pic=await new Promise(r=>c.toBlob(r,'image/png'))
        const image={...await qa.prepareCanvasImage(pic),id:'large-synthetic',boardId:ids.board}
        const n=Object.assign(ops.createNode('image',ids.board,{x:-1350,y:-600,width:3840,height:2160}),{assetId:image.id})
        scene=qa.buildExportScene({nodes:[n],edges:[],groups:[]},{kind:'whole'});read=async()=>image;megapixels=c.width*c.height/1e6
      }
      const size=qa.planExportSize(scene.bounds,{scale:1}),begin=performance.now()
      const blob=await qa.renderRaster(scene,read,size,'png')
      results.push({scenario:large?'3840×2160 synthetic image':'design board',ms:Math.round(performance.now()-begin),outputBytes:blob.size,width:size.width,height:size.height,estimatedBufferBytes:size.workingBytes,megapixels})
    }
    let rejected=false
    try{qa.planExportSize({left:-9999999,right:9999999,top:0,bottom:1000},{scale:3})}catch{rejected=true}
    return {results,rejected}
  },ids)
  for(const r of data.results){assert.ok(r.outputBytes>0&&r.estimatedBufferBytes>=r.width*r.height*4);t.diagnostic(JSON.stringify(r))}
  assert.equal(data.rejected,true)
})


test('纯几何 PDF：PDF.js 确认路径指令而无图像嵌入，独立回读核对轮廓和输出方向',async t=>{
  const {page:p,ids}=await board(t);await installPdfReader(p)
  const got=await p.evaluate(async id=>{
    const red=Object.assign(ops.createNode('shape',id,{x:-100,y:-50,width:200,height:100}),{shape:'rectangle',fill:'#cc3333',stroke:'transparent',strokeWidth:0})
    const blue=Object.assign(ops.createNode('shape',id,{x:-70,y:-35,width:50,height:50},1),{shape:'ellipse',fill:'#2244bb',stroke:'transparent',strokeWidth:0})
    const scene=qaV6.buildExportScene({nodes:[red,blue],edges:[],groups:[]},{kind:'whole'})
    const file=await qaV6.renderPdf(scene,()=>{throw Error('shape has no asset')},{...qaV6.defaultPdfOptions(),marginMm:10,dpi:144})
    const [v]=await readQaPdf(new Uint8Array(await file.arrayBuffer()))
    // The 2:1 art is centered within the horizontal A4 printable area.
    const f=(v.width-2*10*72/25.4)/200,x0=10*72/25.4,y0=(v.height-100*f)/2
    const at=(x,y)=>[...v.ctx.getImageData(Math.round(x0+(x+100)*f),Math.round(y0+(y+50)*f),1,1).data].slice(0,3)
    return {operators:v.operators,blue:at(-45,-10),red:at(55,20),corner:at(-68,-34),size:file.size}
  },ids.board)
  assert.ok(got.operators.some(n=>/constructPath|fillStroke|^fill$/.test(n)),JSON.stringify(got.operators))
  assert.ok(!got.operators.some(n=>/^paint.*Image/i.test(n)));assert.deepEqual(got.blue,[34,68,187]);assert.deepEqual(got.red,[204,51,51]);assert.deepEqual(got.corner,got.red)
})
