// Issue #34: independent container and browser decoder checks. Synthetic files only.
import assert from 'node:assert/strict'
import { before,test } from 'node:test'
import { resolve } from 'node:path'
import { build } from 'vite'
import { inspectCanvasImage,maxCanvasImageBytes } from '../src/canvas/imageHeader.ts'
import { imageSizeForView } from '../src/canvas/imageAssets.ts'
import { profile,origin } from './browserProfile.mjs'

test('图片实际容器先于 MIME、动画解码、字节数及像素帽检查',()=>{
 const huge=Buffer.alloc(33);Buffer.from([137,80,78,71,13,10,26,10]).copy(huge);huge.writeUInt32BE(13,8);huge.write('IHDR',12);huge.writeUInt32BE(100000,16);huge.writeUInt32BE(100000,20)
 assert.throws(()=>inspectCanvasImage(huge),/3200 万像素/)
 assert.throws(()=>inspectCanvasImage(Buffer.alloc(maxCanvasImageBytes+1)),/20 MiB/)
 assert.throws(()=>inspectCanvasImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')),/损坏|格式/)
 const animation=Buffer.alloc(30);animation.write('RIFF',0);animation.writeUInt32LE(22,4);animation.write('WEBPVP8X',8);animation.writeUInt32LE(10,16);animation[20]=2
 assert.throws(()=>inspectCanvasImage(animation),/动画/)
 const extent=imageSizeForView(9,5,{width:320,height:600},4)
 assert.ok(extent.width/extent.height===9/5)
 const big=imageSizeForView(1000000,2,{width:10000000,height:10000000},.1);assert.ok(big.width<=100000&&Math.abs(big.width/big.height-500000)<1e-7)
})

let service
before(async()=>{
 const result=await build({configFile:false,logLevel:'error',build:{write:false,lib:{entry:resolve('src/canvas/imageAssets.ts'),name:'imageQA',formats:['iife']}}})
 service=(Array.isArray(result)?result[0]:result).output.find(x=>x.type==='chunk').code
})

test('真实 Chromium 解码 PNG、JPEG EXIF 转向及 WebP：预览和原始字节分离、取消和坏图拒绝',async t=>{
 const {page:p}=await profile(t,1280,false);await p.goto(origin);await p.addScriptTag({content:service})
 const result=await p.evaluate(async()=>{
  const canvas=document.createElement('canvas');canvas.width=900;canvas.height=500
  const ctx=canvas.getContext('2d');ctx.fillStyle='rgb(22,123,200)';ctx.fillRect(0,0,900,500);ctx.fillStyle='orange';ctx.fillRect(0,0,300,50)
  const toBlob=(mime)=>new Promise(r=>canvas.toBlob(r,mime))
  const png=await toBlob('image/png'),jpeg=await toBlob('image/jpeg'),webp=await toBlob('image/webp')
  // EXIF orientation 6 (90° clockwise), little endian TIFF, IFD0 one SHORT.
  const exif=new Uint8Array([0xff,0xe1,0x00,0x22,69,120,105,102,0,0,73,73,42,0,8,0,0,0,1,0,0x12,0x01,3,0,1,0,0,0,6,0,0,0,0,0,0,0])
  const bytes=new Uint8Array(await jpeg.arrayBuffer())
  const oriented=new Blob([bytes.slice(0,2),exif,bytes.slice(2)],{type:'image/jpeg'})
  const wrongType=new Blob([png],{type:'image/gif'})
  let previews=[]
  for(const input of [wrongType,oriented,webp]){
   const out=await imageQA.prepareCanvasImage(input)
   const bm=await createImageBitmap(out.preview)
   const original=new Uint8Array(await input.arrayBuffer()),stored=new Uint8Array(await out.blob.arrayBuffer())
   previews.push({mime:out.mime,width:out.width,height:out.height,thumb:[bm.width,bm.height],equal:original.length===stored.length&&original.every((x,i)=>x===stored[i]),bytes:out.bytes===input.size})
   bm.close()
  }
  const raw=new Uint8Array(await png.arrayBuffer());raw[raw.length-6]^=1
  const bad=await imageQA.prepareCanvasImage(new Blob([raw])).then(()=>false,()=>true)
  const trunc=await imageQA.prepareCanvasImage(png.slice(0,png.size-20)).then(()=>false,()=>true)
  const ac=new AbortController();ac.abort();const cancelled=await imageQA.prepareCanvasImage(png,ac.signal).then(()=>false,e=>e.name==='AbortError')
  return {previews,bad,trunc,cancelled}
 })
 assert.equal(result.bad,true);assert.equal(result.trunc,true);assert.equal(result.cancelled,true)
 assert.deepEqual(result.previews.map(x=>[x.mime,x.width,x.height,x.thumb]),[
  ['image/png',900,500,[512,284]],['image/jpeg',500,900,[284,512]],['image/webp',900,500,[512,284]]
 ])
 assert.ok(result.previews.every(x=>x.equal&&x.bytes))
})
