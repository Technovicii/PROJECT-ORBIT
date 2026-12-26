import assert from 'node:assert/strict'
import test from 'node:test'
import jsQR from 'jsqr'
import { contrast, encodeQr, forRuns, layout,levels, sizes, svgBlob, utf8Length, webLink } from '../src/laboratory/tools/qr/model.ts'

function independentDecode(text,level,pixels=256) {
  const g=encodeQr(text,'text',level), l=layout(g,pixels,'#000000','#ffffff')
  const rgba=new Uint8ClampedArray(pixels*pixels*4).fill(255)
  forRuns(l,(x,y,w,h)=>{
    assert.ok([x,y,w,h].every(Number.isInteger))
    for(let yy=y;yy<y+h;yy++) for(let xx=x;xx<x+w;xx++) {
      const i=4*(yy*pixels+xx); rgba[i]=rgba[i+1]=rgba[i+2]=0
    }
  })
  const result=jsQR(rgba,pixels,pixels)
  assert.ok(result); assert.deepEqual(result.binaryData,[...new TextEncoder().encode(text)])
  assert.equal(result.data,text)
}
test('UTF-8 字节段：四级纠错、空白/多行/组合字符、URL 与中文 emoji 分别由独立解码器回读',()=>{
  for(const [i,text] of ['  \r\n','竞赛报名\n机械🧑🏽‍🔧','https://例子.测试/报名?a=1#会场','\uFEFFe\u0301\tA'].entries()){
    assert.equal(utf8Length(text),Buffer.byteLength(text))
    independentDecode(text,levels[i])
  }
  assert.throws(()=>encodeQr('','text','M'),/输入/)
  assert.throws(()=>encodeQr('\uD800','text','M'),/Unicode/)
})
test('字节容量按纠错级别精确校验；最终矩阵、四模块静区和像素尺寸均为整数',()=>{
  for(const [i,max] of [2953,2331,1663,1273].entries()){
    const g=encodeQr('x'.repeat(max),'text',levels[i])
    assert.equal(g.size,177)
    assert.throws(()=>encodeQr('x'.repeat(max+1),'text',levels[i]),/容量/)
    for(const n of sizes){
      const l=layout(g,n,'#111111','#ffffff')
      assert.ok(l.offset>=4*l.scale)
      assert.ok(n-(l.offset+g.size*l.scale)>=4*l.scale)
      assert.ok(l.scale>=1)
    }
  }
  assert.throws(()=>encodeQr('🙂'.repeat(739),'text','L'),/容量/)
})
test('只允许显式完整安全网页链接；保留原始文本，可辨认国际化域名，拒绝含凭据、控制字符与非网页方案',()=>{
  for(const raw of ['javascript:void(0)','data:text/plain,x','file:///tmp/a','example.com','//host.test','https:host.test','https:///path','https://host.test/a b','https://h.test/\0x','https://h.test/\u007f','https://host.test\\a','https://u:p@host.test','https://foo.test\n']){
    assert.equal(webLink(raw),null)
    assert.throws(()=>encodeQr(raw,'url','M'),/网址/)
    assert.ok(encodeQr(raw,'text','M').size>0)
  }
  assert.equal(webLink('HTTPS://例子.测试:8080/a?q=乙#i').host,'xn--fsqu00a.xn--0zwm56d:8080')
})
test('对比警示可计算；SVG 输出只含安全图元，拒绝注入式颜色且不包含原文',async()=>{
  assert.equal(contrast('#000000','#ffffff').ratio,21);assert.equal(contrast('#cccccc','#cccccc').ratio,1)
  assert.equal(contrast('#dddddd','#111111').inverse,true)
  const marker='<marker title="ORBIT_PRIVATE_FIXTURE">', g=encodeQr(marker,'text','M')
  assert.throws(()=>layout(g,512,'red"','white'),/颜色/)
  const svg=await svgBlob(layout(g,1024,'#13232d','#ffffff')).text()
  assert.match(svg,/^<svg[^>]*width="1024"[^>]*height="1024"/)
  assert.match(svg,/<rect /); assert.match(svg,/<path fill="#13232d" d="M\d+ /)
  assert.doesNotMatch(svg,/ORBIT_PRIVATE_FIXTURE|<image|<script|foreignObject|href=/)
})
