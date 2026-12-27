import test from 'node:test'
import assert from 'node:assert/strict'
import {bounded,checkSize,defaults,dragCrop,editCrop,encodeTarget,fitRatio,full,IMAGE_LIMITS,outputName,outputSize} from '../src/laboratory/tools/image/model.ts'
test('定向原图坐标、预设和四角拖动：不越界、不依赖屏幕缩放',()=>{
  const s={width:481,height:733}
  for(const ratio of [0,1,4/3,16/9,481/733])for(const grip of ['nw','ne','sw','se','move'])
    for(const d of [-2700,-21,0,24,3000]){
      const base=fitRatio(s,ratio),r=dragCrop(s,base,grip,d,-d/2,ratio)
      assert.deepEqual(r,bounded(s,r));assert.ok(r.width>=1&&r.height>=1)
      if(ratio)assert.ok(Math.abs(r.width-ratio*r.height)<=1+ratio)
      if(grip==='move')assert.deepEqual([r.width,r.height],[base.width,base.height])
    }
  assert.deepEqual(editCrop(s,{x:10,y:12,width:24,height:28},'width',900,0),{x:10,y:12,width:471,height:28})
  assert.deepEqual(editCrop(s,{x:10,y:12,width:24,height:28},'height',66,1),{x:10,y:12,width:66,height:66})
  assert.deepEqual(fitRatio(s,0),full(s))
})
test('尺寸、像素、质量与目标分开：默认不放大，只有显式选择才放大；PNG 不假装量化',async()=>{
  const s={width:600,height:200}
  assert.deepEqual(outputSize(s,{...defaults,width:1200}),s)
  assert.deepEqual(outputSize(s,{...defaults,width:1200,upscale:true}),{width:1200,height:400})
  assert.deepEqual(outputSize(s,{...defaults,width:900,height:80}),{width:240,height:80})
  assert.deepEqual(outputSize(s,{...defaults,width:320,height:180,locked:false,longest:160}),{width:160,height:90})
  assert.throws(()=>checkSize({width:8193,height:1}));assert.throws(()=>checkSize({width:4001,height:4000}));checkSize({width:4000,height:4000})
  const q=[];const enc=async level=>{q.push(level);return {size:Math.round(100+1000*level)}}
  const a=await encodeTarget('image/jpeg',90,555,enc)
  assert.ok(a.best.size<=555&&a.best.size>520);assert.equal(q.length,a.tries);assert.ok(a.tries<=IMAGE_LIMITS.attempts)
  const b=await encodeTarget('image/webp',100,40,enc);assert.equal(b.tries,2);assert.equal(b.best.size,110)
  const c=await encodeTarget('image/png',95,10,enc);assert.equal(c.tries,1)
  assert.equal(outputName('合成.作品.png','{n}-{name}','image/jpeg',4),'5-合成.作品.jpg')
})
