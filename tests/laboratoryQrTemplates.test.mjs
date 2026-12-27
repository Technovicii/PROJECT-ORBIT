import assert from 'node:assert/strict'
import test from 'node:test'
import jsQR from 'jsqr'
import { defaults, payload, structured } from '../src/laboratory/tools/qr/templates.ts'
import { encodeQr, layout, forRuns, gradientContrast } from '../src/laboratory/tools/qr/model.ts'
import { art, artXml, defaultArt } from '../src/laboratory/tools/qr/artwork.ts'

const fixtures={text:'汉字;\\,\n例',url:'https://example.test/报名?值=%5C%3B%0A',ssid:'网;络\\A,"\n乙',security:'WPA',password:'合成;密\\码:',hidden:true,
  name:'李;甲,\\',phone:'+81 101',contactEmail:'sample@example.test',org:'组织;甲,乙\\\n实验室',address:'合成@example.test',subject:'主题;符号\\ &+',body:'第一行;\\\n第二行 ?&+中文'}
for(const mode of ['text','url','wifi','contact','email'])test('#61 模板本地矩阵往返：'+mode,()=>{
  const text=payload(mode,{...defaults,...fixtures}), grid=encodeQr(text,'text','H')
  const l=layout(grid,512,'#000000','#ffffff'),rgba=new Uint8ClampedArray(512**2*4).fill(255)
  forRuns(l,(x,y,w,h)=>{for(let j=y;j<y+h;j++)for(let i=x;i<x+w;i++)rgba.fill(0,(512*j+i)*4,(512*j+i)*4+3)})
  assert.equal(jsQR(rgba,512,512).data,text)
  const d=structured(text)
  if(mode==='wifi'){assert.equal(d.password,fixtures.password);assert.equal(d.rows[0][1],fixtures.ssid);assert.equal(d.rows[2][1],'是')}
  else if(mode==='contact')assert.deepEqual(d.rows.map(([,v])=>v),[fixtures.name,fixtures.phone,fixtures.contactEmail,fixtures.org])
  else if(mode==='email')assert.deepEqual(d.rows.map(([,v])=>v),[fixtures.address,fixtures.subject,fixtures.body])
  else assert.equal(d,null)
})
test('#61 校验：必填错误不泄露字段；开放网络不编码密码；H 容量不截断；拒绝任意 Logo 引用',()=>{
  for(const m of ['url','wifi','contact','email'])assert.throws(()=>payload(m,defaults))
  assert.throws(()=>payload('wifi',{...fixtures,password:''}),/密码/)
  assert.doesNotMatch(payload('wifi',{...fixtures,security:'nopass'}),/;P:|合成/)
  assert.throws(()=>payload('contact',{...fixtures,contactEmail:'ORBIT_PRIVATE_FIXTURE'}),e=>!e.message.includes('ORBIT_PRIVATE_FIXTURE'))
  assert.ok(gradientContrast('#000000','#ffffff','#777777').ratio<1.05,'a gradient can cross the background between its endpoints')
  const source='x'.repeat(1274)
  assert.doesNotThrow(()=>encodeQr(source,'text','M'));assert.throws(()=>encodeQr(source,'text','H'),/容量/)
  const l=layout(encodeQr('A','text','M'),512,'#112233','#ffffff')
  assert.throws(()=>art(l,{...defaultArt,logo:'https://example.test/logo.png'}))
  assert.throws(()=>art(l,{...defaultArt,to:'"><script>'}));assert.throws(()=>art(l,{...defaultArt,percent:21}))
  assert.match(artXml(art(l,{...defaultArt,to:'#224466',rounded:true})),/linearGradient/)
})
test('#61 高版本码：Logo 裁切仅包含中央非功能模块、所有深色功能模块保持方形且不渐变；静区保留',()=>{
  const l=layout(encodeQr('x'.repeat(1150),'text','H'),1024,'#112233','#ffffff')
  const a=art(l,{...defaultArt,to:'#223344',rounded:true,percent:20,logo:'data:image/png;base64,QQ=='})
  const allowed=new Set([...a.stamp.matchAll(/M(\d+) (\d+)h/g)].map(m=>m[1]+','+m[2]))
  const dark=new Set([...a.protect.matchAll(/M(\d+) (\d+)h/g)].map(m=>m[1]+','+m[2]))
  let protectedInCenter=0
  for(let y=0;y<l.grid.size;y++)for(let x=0;x<l.grid.size;x++){
    const k=l.scale,px=l.offset+x*k,py=l.offset+y*k,n=y*l.grid.size+x,key=px+','+py
    const center=px+k>a.boxAt&&py+k>a.boxAt&&px<a.boxAt+a.boxSide&&py<a.boxAt+a.boxSide
    if(center&&l.grid.reservedBit[n])protectedInCenter++
    assert.equal(allowed.has(key),center&&!l.grid.reservedBit[n])
    assert.equal(dark.has(key),Boolean(l.grid.data[n]&&l.grid.reservedBit[n]))
  }
  assert.ok(protectedInCenter>0);assert.ok(l.offset>=4*l.scale)
})
