import assert from 'node:assert/strict'
import test from 'node:test'
import {readFile} from 'node:fs/promises'
import {origin,profile} from './browserProfile.mjs'
const button=(p,name)=>p.getByRole('button',{name,exact:true})
async function enter(p){
  await p.addInitScript(()=>{Object.defineProperty(window,'showSaveFilePicker',{value:undefined,configurable:true})})
  await p.goto(origin);await p.locator('.module-card[data-module="laboratory"]').click()
  await button(p,'图片工作台').click();await p.getByLabel('选择图片文件').waitFor()
}
async function sample(p,mime,transparent=false){
  const b=await p.evaluate(([mime,transparent])=>{
    const c=document.createElement('canvas');c.width=80;c.height=40;const ctx=c.getContext('2d')
    ctx.fillStyle='#ef1010';ctx.fillRect(0,0,40,40)
    if(!transparent){ctx.fillStyle='#1030df';ctx.fillRect(40,0,40,40)}
    return c.toDataURL(mime,.95).split(',')[1]
  },[mime,transparent]);return Buffer.from(b,'base64')
}
function rotate6(b){
  // Standard APP1 with TIFF IFD0 orientation 6 (90 degrees clockwise).
  const exif=Buffer.from('45786966000049492a0008000000010012010300010000000600000000000000','hex')
  const marker=Buffer.from([0xff,0xe1,0,exif.length+2]);return Buffer.concat([b.subarray(0,2),marker,exif,b.subarray(2)])
}
async function saved(p,item){
  const [download]=await Promise.all([p.waitForEvent('download'),button(item,'下载此结果').click()])
  return {name:download.suggestedFilename(),buf:await readFile(await download.path())}
}
async function decoded(p,buf){
  return p.evaluate(async bs=>{
    const bmp=await createImageBitmap(new Blob([Uint8Array.from(bs)])),c=document.createElement('canvas');c.width=bmp.width;c.height=bmp.height
    const ctx=c.getContext('2d');ctx.drawImage(bmp,0,0);bmp.close()
    const rgb=(xf,yf)=>[...ctx.getImageData(Math.floor(c.width*xf),Math.floor(c.height*yf),1,1).data]
    return {w:c.width,h:c.height,top:rgb(.5,.2),bottom:rgb(.5,.8),left:rgb(.2,.5),right:rgb(.8,.5)}
  },[...buf])
}
test('离线实际入口：错误扩展名、EXIF 旋转、下载 JPEG 像素/无 EXIF、透明默认白底、同名编号；原件未变',{timeout:120000},async t=>{
  const {page:p}=await profile(t,1440,false);await enter(p)
  const photo=rotate6(await sample(p,'image/jpeg')),alpha=await sample(p,'image/png',true)
  const file=p.getByLabel('选择图片文件')
  // Capture input file references only to verify byte-for-byte immutability after conversion.
  await file.evaluate(input=>input.addEventListener('change',()=>{window.__imageOriginals=[...input.files]},{capture:true,once:true}))
  await file.setInputFiles([{name:'奖项.bin',mimeType:'application/octet-stream',buffer:photo},{name:'奖项.bin',mimeType:'application/octet-stream',buffer:alpha}])
  const rows=p.locator('li[data-image-state]');await p.waitForFunction(()=>document.querySelectorAll('[data-image-state=ready]').length===2)
  assert.match(await rows.nth(0).innerText(),/40 × 80/);assert.match(await rows.nth(1).innerText(),/80 × 40/)
  await button(p,'处理选中').click();await p.waitForFunction(()=>document.querySelectorAll('[data-image-state=done]').length===2)
  const a=await saved(p,rows.nth(0)),b=await saved(p,rows.nth(1))
  assert.notEqual(a.name,b.name);assert.match(a.name,/\.jpg$/);assert.equal(a.buf.subarray(0,2).toString('hex'),'ffd8')
  assert.equal(a.buf.indexOf('Exif\0'),-1)
  const x=await decoded(p,a.buf),y=await decoded(p,b.buf);assert.deepEqual([x.w,x.h],[40,80]);assert.ok(x.top[0]>185&&x.top[2]<60&&x.bottom[2]>160)
  assert.ok(y.right.slice(0,3).every(c=>c>245));assert.ok(y.left[0]>185&&y.left[2]<60)
  const actual=await p.evaluate(()=>Promise.all(window.__imageOriginals.map(async f=>[...new Uint8Array(await f.arrayBuffer())])))
  assert.ok(photo.equals(Buffer.from(actual[0]))&&alpha.equals(Buffer.from(actual[1])))
  await p.getByRole('slider',{name:'原图与结果对比滑杆'}).fill('22');await button(p,'100% 细节').click()
})
test('粘贴和拖放；数值/拖动裁剪；选中参数不破坏独立裁剪；PNG 实际像素/透明正常',{timeout:120000},async t=>{
  const {page:p}=await profile(t,1440,false);await enter(p);const alpha=await sample(p,'image/png',true)
  await p.locator('.lim-workbench').evaluate((el,a)=>{
    for(const typ of ['paste','drop']){
      const data=new DataTransfer();data.items.add(new File([Uint8Array.from(a)],'横图.png',{type:'image/png'}))
      el.dispatchEvent(typ==='paste'?new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}):
        new DragEvent('drop',{dataTransfer:data,bubbles:true,cancelable:true}))
    }
  },[...alpha])
  await p.waitForFunction(()=>document.querySelectorAll('[data-image-state=ready]').length===2)
  const width=p.getByLabel('裁剪宽',{exact:true}),left=p.getByLabel('左',{exact:true})
  await width.fill('40');await width.press('Enter');await left.fill('40');await left.press('Enter')
  await p.getByLabel('输出格式').selectOption('image/png');await button(p,'应用参数到选中项').click()
  assert.equal(await width.inputValue(),'40');assert.equal(await left.inputValue(),'40')
  await button(p,'处理选中').click();await p.waitForFunction(()=>document.querySelectorAll('[data-image-state=done]').length===2)
  const rows=p.locator('li[data-image-state]'),first=await saved(p,rows.nth(0)),second=await saved(p,rows.nth(1))
  assert.equal(first.buf.subarray(1,4).toString(),'PNG')
  const a=await decoded(p,first.buf),b=await decoded(p,second.buf)
  assert.deepEqual([a.w,a.h,a.left[3],a.right[3]],[40,40,0,0]);assert.deepEqual([b.w,b.h,b.left[3],b.right[3]],[80,40,255,0])
  await p.getByLabel('裁剪比例').selectOption('1:1')
  const handle=await p.locator('[data-grip=se]').boundingBox();await p.mouse.move(handle.x+4,handle.y+4);await p.mouse.down();await p.mouse.move(handle.x-40,handle.y-40);await p.mouse.up()
  assert.ok(+await width.inputValue()<40);assert.equal(await width.inputValue(),await p.getByLabel('裁剪高').inputValue())
  await button(p,'重置裁剪').click();assert.equal(await width.inputValue(),'80')
})
test('受限目标体积不静默降像素；部分失败具体说明，重试不重复成功项',{timeout:120000},async t=>{
  const {page:p}=await profile(t,1440,false);await enter(p)
  const png=await p.evaluate(()=>{
    const c=document.createElement('canvas');c.width=128;c.height=128
    const ctx=c.getContext('2d'),d=ctx.createImageData(128,128)
    let state=19
    for(let i=0;i<d.data.length;i++)d.data[i]=i%4===3?255:((state=(Math.imul(1664525,state)+1013904223)>>>0)>>>24)
    ctx.putImageData(d,0,0);return c.toDataURL().split(',')[1]
  })
  await p.getByLabel('输出格式').selectOption('image/png')
  await p.getByLabel('目标体积（KiB，可选）').fill('1')
  const jpeg=await sample(p,'image/jpeg'),mpo=Buffer.concat([jpeg.subarray(0,2),Buffer.from([255,226,0,6,77,80,70,0]),jpeg.subarray(2)])
  const files=[{name:'噪声.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')},
    {name:'动态照片.jpg',mimeType:'image/jpeg',buffer:Buffer.concat([jpeg,Buffer.from('unsupported video trailer')])},
    {name:'多图.jpg',mimeType:'image/jpeg',buffer:mpo}]
  await p.getByLabel('选择图片文件').setInputFiles(files)
  await p.waitForFunction(()=>document.querySelectorAll('[data-image-state=failed]').length===2)
  for(const r of await p.locator('[data-image-state=failed]').all())assert.match(await r.innerText(),/多帧 JPEG/)
  await button(p,'处理选中').click();const status=p.getByRole('status').filter({hasText:'目标未达到'});await status.waitFor()
  assert.match(await status.innerText(),/已尝试 1 次，分辨率未改变/)
  const before=await saved(p,p.locator('[data-image-state=done]'));assert.deepEqual([(await decoded(p,before.buf)).w,(await decoded(p,before.buf)).h],[128,128])
  await button(p,'重试失败项').click();await p.waitForFunction(()=>document.querySelectorAll('[data-image-state=failed]').length===2)
  assert.equal(await p.locator('[data-image-state=done]').count(),1)
  await button(p,'将当前最长边降至 75%').click();await button(p,'处理选中').click()
  await p.locator('[data-image-state=done]').waitFor();const after=await saved(p,p.locator('[data-image-state=done]'))
  assert.equal((await decoded(p,after.buf)).w,96)
})
