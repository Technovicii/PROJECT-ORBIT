import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { origin, profile } from './browserProfile.mjs'
import { encodeQr } from '../src/laboratory/tools/qr/model.ts'

const btn=(p,name)=>p.getByRole('button',{name,exact:true})
const tab=(p,name)=>p.getByRole('tab',{name,exact:true})
const result=p=>p.getByLabel('二维码原始结果')
const input=p=>p.getByLabel('选择二维码图片')
async function open(t,width=1440,action='生成'){
  const {page:p,context}=await profile(t,width,false)
  await p.goto(origin); await p.locator('.module-card[data-module="laboratory"]').click({timeout:45000})
  await btn(p,action).click({timeout:45000})
  await p.getByRole('heading',{name:action==='生成' ? '二维码预览' : '读取二维码'}).waitFor()
  return {p,context}
}
async function download(p,name='下载二维码'){
  const [f]=await Promise.all([p.waitForEvent('download'),btn(p,name).click()])
  const stream=await f.createReadStream(), chunks=[]
  for await(const chunk of stream) chunks.push(chunk)
  return {name:f.suggestedFilename(),buffer:Buffer.concat(chunks)}
}
async function shot(p,name) {
  const dir=process.env.ORBIT_QR_SCREENSHOT_DIR
  if(!dir) return
  await mkdir(dir,{recursive:true}); await p.evaluate(()=>document.fonts.ready)
  await p.screenshot({path:join(dir,'issue53-qr-'+name+'.jpg'),quality:83,animations:'disabled'})
}
async function raster(p,type) {
  return Buffer.from(await p.locator('svg[aria-label="生成的二维码"]').evaluate(async(el,mime)=>{
    const xml=new XMLSerializer().serializeToString(el), blob=new Blob([xml],{type:'image/svg+xml'})
    const u=URL.createObjectURL(blob);const i=new Image();i.src=u
    try{
      await i.decode();const c=document.createElement('canvas');c.width=c.height=512
      const g=c.getContext('2d');g.drawImage(i,0,0,512,512)
      const out=await new Promise(r=>c.toBlob(r,mime,.94))
      return Array.from(new Uint8Array(await out.arrayBuffer()))
    }finally{URL.revokeObjectURL(u)}
  },type))
}
async function transfer(p,bytes,mime,kind){
  await p.locator('.qr-drop').evaluate((el,{b,m,kind})=>{
    const dt=new DataTransfer();dt.items.add(new File([new Uint8Array(b)],'合成图片',{type:m}))
    if(kind==='paste') document.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}))
    else el.dispatchEvent(new DragEvent('drop',{dataTransfer:dt,bubbles:true,cancelable:true}))
  },{b:[...bytes],m:mime,kind})
}
async function scanResult(p,value) {
  try {
    await p.waitForFunction(v=>document.querySelector('textarea[aria-label="二维码原始结果"]')?.value===v,value)
  } catch(err) {
    const state=await p.locator('.qr-status,.qr-error,.lab-failure h3').allTextContents()
    throw new Error('未得到预期识别结果：'+state.join(' / '),{cause:err})
  }
}
test('QR 生产工作台：断网后生成真实 PNG/SVG、弱对比与过量作废；PNG/JPEG/WebP 分别选取、粘贴和拖入，本地原样回读', {timeout:150000},async t=>{
  const {p,context}=await open(t)
  // After QR resources have loaded there must be no remaining HTTP requests, even for the worker.
  const late=[]
  await context.route(/^https?:/,r=>{late.push(r.request().resourceType());return r.abort()})
  const source='机械设计竞赛🧑🏽‍🔧\n报名说明（合成样例）', field=p.getByLabel('需要编码的文本',{exact:true})
  await field.fill(source); await p.getByRole('img',{name:'生成的二维码'}).waitFor()
  assert.ok((await p.locator('.qr-count').first().innerText()).includes(String(Buffer.byteLength(source))))
  await shot(p,'generate')
  const out=await download(p);assert.equal(out.name,'ORBIT-QR-512.png');assert.equal(out.buffer.readUInt32BE(16),512);assert.equal(out.buffer.readUInt32BE(20),512)
  const jpg=await raster(p,'image/jpeg'),webp=await raster(p,'image/webp')
  await p.getByLabel('文件格式',{exact:true}).selectOption('svg')
  await p.getByLabel('输出尺寸').selectOption('1024')
  const svg=await download(p);assert.equal(svg.name,'ORBIT-QR-1024.svg');assert.match(svg.buffer.toString(),/width="1024"/);assert.doesNotMatch(svg.buffer.toString(),/报名说明|<image|<script/)
  await p.getByLabel('前景颜色').evaluate(el=>{
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'#eeeeee')
    el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}))
  })
  await p.getByText(/对比不足/).waitFor()
  await field.fill('长'.repeat(1000));await p.getByRole('alert').filter({hasText:'容量'}).waitFor()
  assert.equal(await btn(p,'下载二维码').isEnabled(),false);assert.equal(await p.getByRole('img',{name:'生成的二维码'}).count(),0)
  await field.fill(source)
  await tab(p,'识别').click()
  await input(p).setInputFiles({name:'报名.png',mimeType:'image/png',buffer:out.buffer});await scanResult(p,source)
  for(const [bytes,mime,kind] of [[jpg,'image/jpeg','paste'],[webp,'image/webp','drop']]){
    await transfer(p,bytes,mime,kind);await scanResult(p,source)
  }
  await shot(p,'scan')
  assert.equal(await p.getByRole('link',{name:'打开网址'}).count(),0)
  await tab(p,'生成').click();assert.equal(await field.inputValue(),source)
  assert.deepEqual(late,[])
  const storage=await p.evaluate(()=>JSON.stringify([Object.entries(localStorage),Object.entries(sessionStorage)]))
  assert.ok(!storage.includes('报名说明'))
})
test('QR 窄屏：完整目标主机与手动外链、非网页只显文本；空白、损坏、文件大小和权限拒绝分别提示', {timeout:100000},async t=>{
  const {p}=await open(t,320)
  await p.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'})
  async function generated(text) {
    await p.getByLabel('需要编码的文本').fill(text)
    return (await download(p)).buffer
  }
  const url='https://例子.测试:8080/报名?local=合成'
  const web=await generated(url),nonweb='javascript:ORBIT_PRIVATE_FIXTURE',other=await generated(nonweb)
  await p.getByLabel('内容类型').selectOption('url')
  await p.getByRole('alert').filter({hasText:'HTTP'}).waitFor()
  assert.equal(await btn(p,'下载二维码').isEnabled(),false)
  await tab(p,'识别').click()
  await input(p).setInputFiles({name:'site.png',mimeType:'image/png',buffer:web})
  await scanResult(p,url)
  const link=p.getByRole('link',{name:'打开网址'})
  assert.equal(await link.getAttribute('target'),'_blank');assert.equal(await link.getAttribute('referrerpolicy'),'no-referrer')
  assert.match(await p.locator('.qr-host').innerText(),/xn--fsqu00a\.xn--0zwm56d:8080/)
  await input(p).setInputFiles({name:'plain.png',mimeType:'image/png',buffer:other})
  await scanResult(p,nonweb);assert.equal(await link.count(),0)
  const blank=Buffer.from(await p.evaluate(async()=>{
    const c=document.createElement('canvas');c.width=c.height=256;const g=c.getContext('2d');g.fillStyle='white';g.fillRect(0,0,256,256)
    return [...new Uint8Array(await (await new Promise(r=>c.toBlob(r,'image/png'))).arrayBuffer())]
  }))
  const err=p.getByRole('alert')
  for(const [buffer,msg] of [[blank,'未识别'],[Buffer.from('not a raster'),'损坏'],[Buffer.alloc(0),'为空']]){
    await input(p).setInputFiles({name:'合成.png',mimeType:'image/png',buffer});await err.filter({hasText:msg}).waitFor()
    assert.equal(await result(p).count(),0)
  }
  // Construct the boundary fixture in the browser: do not marshal a 10 MiB buffer through CDP.
  await p.locator('.qr-drop').evaluate(el=>{
    const dt=new DataTransfer();dt.items.add(new File([new Uint8Array(10*1024**2+1)],'过大.png',{type:'image/png'}))
    el.dispatchEvent(new DragEvent('drop',{dataTransfer:dt,bubbles:true,cancelable:true}))
  })
  await err.filter({hasText:'10 MiB'}).waitFor()
  await p.evaluate(()=>{navigator.mediaDevices.getUserMedia=async()=>{throw new DOMException('denied','NotAllowedError')}})
  await btn(p,'开启摄像头').click(); await err.filter({hasText:'未获得摄像头权限'}).waitFor()
  assert.equal(await p.locator('.qr-camera [role=alert]').count(),1,'permission error stays beside the camera action on narrow screens')
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await err.scrollIntoViewIfNeeded();await shot(p,'narrow-error')
})
test('QR 摄像头生命周期：真实合成 MediaStream 识别后/手动停止/转后台/离开/延迟授权后 track 均结束', {timeout:100000},async t=>{
  const {p}=await open(t,1440,'识别')
  const expected='仅本地的合成摄像头样本',grid=encodeQr(expected,'text','M')
  await p.evaluate(({size,data})=>{
    const picture=document.createElement('canvas');picture.width=picture.height=512
    const pg=picture.getContext('2d'),scale=Math.floor(512/(size+8)),offset=Math.floor((512-size*scale)/2)
    pg.fillStyle='#fff';pg.fillRect(0,0,512,512);pg.fillStyle='#151515'
    for(let y=0;y<size;y++)for(let x=0;x<size;x++)if(data[y*size+x])pg.fillRect(offset+x*scale,offset+y*scale,scale,scale)
    window.qaCameraMode='visible-code';window.qaTracks=[]
    navigator.mediaDevices.getUserMedia=async()=>{
      const c=document.createElement('canvas');c.width=c.height=512
      const draw=()=>{ const g=c.getContext('2d');g.fillStyle='white';g.fillRect(0,0,512,512)
        if(window.qaCameraMode==='visible-code')g.drawImage(picture,0,0,512,512)}
      const stream=c.captureStream(8), track=stream.getVideoTracks()[0];window.qaTracks.push(track)
      draw();const timer=setInterval(()=>{if(track.readyState==='ended')clearInterval(timer);else draw()},120)
      if(window.qaCameraMode==='late')await new Promise(r=>{window.qaAllowCamera=r})
      return stream
    }
  },{size:grid.size,data:[...grid.data]})
  const tracksEnded=()=>p.waitForFunction(()=>window.qaTracks.length && window.qaTracks.every(t=>t.readyState==='ended'))
  await btn(p,'开启摄像头').click();await scanResult(p,expected);await tracksEnded()
  await p.evaluate(()=>{window.qaCameraMode='blank'})
  const live=()=>p.waitForFunction(()=>document.querySelector('video')?.srcObject && window.qaTracks.at(-1)?.readyState==='live')
  await btn(p,'开启摄像头').click();await live();await btn(p,'停止摄像头').click();await tracksEnded()
  await btn(p,'开启摄像头').click();await live()
  await p.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));delete document.hidden})
  await tracksEnded()
  await btn(p,'开启摄像头').click();await live();await tab(p,'生成').click();await tracksEnded()
  await tab(p,'识别').click();await p.evaluate(()=>{window.qaCameraMode='late'})
  await btn(p,'开启摄像头').click();await p.waitForFunction(()=>typeof window.qaAllowCamera==='function')
  await tab(p,'生成').click();await p.evaluate(()=>window.qaAllowCamera());await tracksEnded()
})
