import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { frameInk, inkHit, inkPaths } from '../src/canvas/inkGeometry.ts'
const brush={kind:'highlighter',color:'#6440a0',width:20,opacity:.4,smoothing:0,sensitivity:1,pressure:false,seed:123,version:1}
const q=(x,y,p=.5)=>({x,y,p})
const options=process.env.ORBIT_TEST_BROWSER_PATH?{executablePath:process.env.ORBIT_TEST_BROWSER_PATH}:{channel:'msedge'}
test('Chromium 真实像素：荧光笔折返/自交单笔不加深、异笔叠加；SVG 与 Canvas2D 轮廓一致',async t=>{
  const browser=await chromium.launch(options);t.after(()=>browser.close());const page=await browser.newPage()
  const path=[q(20,20),q(100,20),q(100,100),q(20,20),q(100,20)]
  const g={...frameInk([path],brush),brush},d=inkPaths(g).outline
  const result=await page.evaluate(async ({g,d})=>{
    const c=document.createElement('canvas');c.width=c.height=140;const ctx=c.getContext('2d')
    const svg='<svg xmlns="http://www.w3.org/2000/svg" width="140" height="140"><g transform="translate('+g.x+' '+g.y+')" opacity=".4"><path fill="#6440a0" d="'+d+'"/></g></svg>'
    const img=new Image();img.src='data:image/svg+xml,'+encodeURIComponent(svg);await img.decode();ctx.drawImage(img,0,0)
    const alpha=(x,y)=>ctx.getImageData(x,y,1,1).data[3]
    const pts=[[60,20],[100,60],[20,20],[55,55],[45,65]]
    const svgSamples=pts.map(([x,y])=>alpha(x,y))
    ctx.clearRect(0,0,140,140);ctx.fillStyle=g.brush.color;ctx.globalAlpha=g.brush.opacity;ctx.translate(g.x,g.y)
    const p=new Path2D(d);ctx.fill(p);const canvasSamples=pts.map(([x,y])=>alpha(x,y))
    ctx.fill(p);return {svgSamples,canvasSamples,overlap:alpha(60,20)}
  },{g,d})
  assert.deepEqual(result.svgSamples,[102,102,102,102,0]);assert.deepEqual(result.canvasSamples,result.svgSamples)
  assert.ok(Math.abs(result.overlap-163)<=1)
})
test('Chromium Path2D 的变宽圆头/极端压感/断点轮廓和解析命中一致',async t=>{
  const browser=await chromium.launch(options);t.after(()=>browser.close());const page=await browser.newPage()
  const style={...brush,kind:'pen',pressure:true,width:18}
  const g={...frameInk([[q(10,50,.05),q(70,20,1),q(50,40,.32),q(51,40,1),q(45,60,.04)],
    [q(74,72,.85)],[q(16,70,.95),q(32,75,.05)]],style),brush:style}
  const d=inkPaths(g).outline,probes=[]
  for(let x=3.127;x<88;x+=1.3)for(let y=4.774;y<83;y+=1.3)probes.push(q(x,y))
  const raster=await page.evaluate(({d,probes,g})=>{
    const ctx=document.createElement('canvas').getContext('2d'),path=new Path2D(d)
    return probes.map(p=>ctx.isPointInPath(path,p.x-g.x,p.y-g.y,'nonzero'))
  },{d,probes,g})
  let differences=0
  probes.forEach((p,i)=>{
    if(inkHit(g,p)===raster[i])return
    // Chromium internally approximates SVG elliptical arcs with conics; allow
    // at most 0.12 world units near the mathematical boundary, not whole cells.
    differences++
    assert.ok(raster[i]?inkHit(g,p,.12):!inkHit(g,p,-.12),JSON.stringify(p))
  })
  assert.ok(differences<probes.length*.006)
  t.diagnostic(`Chromium ${browser.version()}, ${probes.length} interior/exterior probes; ${differences} within 0.12 of boundary`)
})
