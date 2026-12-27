import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { origin,profile } from './browserProfile.mjs'
import { defaults,payload } from '../src/laboratory/tools/qr/templates.ts'

const btn=(p,name)=>p.getByRole('button',{name,exact:true}), tab=(p,name)=>p.getByRole('tab',{name,exact:true})
async function open(t,width=1440){
  const {page:p,context}=await profile(t,width,false)
  await p.goto(origin);await p.locator('.module-card[data-module="laboratory"]').click({timeout:45000})
  await btn(p,'生成').click({timeout:45000});await p.getByRole('heading',{name:'二维码预览'}).waitFor()
  p.setDefaultTimeout(30000)
  return {p,context}
}
async function bytes(p){
  const [d]=await Promise.all([p.waitForEvent('download'),btn(p,'下载二维码').click()])
  const chunks=[];for await (const chunk of await d.createReadStream())chunks.push(chunk)
  return Buffer.concat(chunks)
}
async function shot(p,name) {
  const dir=process.env.ORBIT_QR_V11_SCREENSHOT_DIR;if(!dir)return
  await mkdir(dir,{recursive:true});await p.evaluate(()=>document.fonts.ready);await p.screenshot({path:join(dir,name+'.png'),animations:'disabled'})
}
async function asPng(p,w,h,color='#ee7744'){
  return Buffer.from(await p.evaluate(async([w,h,fill])=>{
    const c=document.createElement('canvas');c.width=w;c.height=h;const g=c.getContext('2d')
    g.fillStyle=fill;g.fillRect(0,0,w,h);g.fillStyle='white';g.fillRect(w*.25,h*.25,w*.5,h*.5)
    return [...new Uint8Array(await(await new Promise(r=>c.toBlob(r,'image/png'))).arrayBuffer())]
  },[w,h,color]))
}
const upload=(p,buffer,name='logo.png')=>p.getByLabel('选择本地 Logo').setInputFiles({name,mimeType:'image/png',buffer})
const passed=p=>p.getByText('本地回读通过',{exact:true}).waitFor({timeout:45000})
const setColor=(p,label,value)=>p.getByLabel(label,{exact:true}).evaluate((el,v)=>{
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,v)
  el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}))
},value)
test('#61 二维码：独立条件表单和草稿，Wi-Fi PNG → 只读结构化结果，私密值默认遮挡，断网且无持久化', {timeout:180000},async t=>{
  const {p,context}=await open(t),late=[]
  await context.route(/^https?:/,r=>{late.push(r.request().resourceType());return r.abort()})
  const sel=p.getByLabel('内容类型'), fields={...defaults,ssid:'ORBIT合成;\\网络\n实验室',password:'ORBIT_PRIVATE_FIXTURE_P;X\\!',hidden:true}
  await p.getByLabel('需要编码的文本').fill('初始文本')
  await sel.selectOption('wifi')
  await p.getByLabel('网络名称（必填）',{exact:true}).fill(fields.ssid)
  const pwd=p.getByLabel('Wi-Fi 密码（必填）',{exact:true})
  assert.equal(await pwd.getAttribute('type'),'password')
  await pwd.fill(fields.password);await p.getByLabel('隐藏网络',{exact:true}).check()
  await btn(p,'临时显示密码').click();assert.equal(await pwd.getAttribute('type'),'text');await btn(p,'隐藏密码').click()
  await passed(p); const png=await bytes(p)
  await sel.selectOption('contact');await p.getByLabel('联系人姓名（必填）').fill('合成;李\\甲')
  await p.getByLabel('单位',{exact:true}).fill('合成单位;\\\n分部');await passed(p)
  await sel.selectOption('email');await p.getByLabel('收件人邮箱（必填）').fill('sample@example.test')
  await p.getByLabel('邮件正文',{exact:true}).fill('合成;\\\n第二行');await passed(p)
  await btn(p,'清空当前模板').click();assert.equal(await p.getByRole('img',{name:'生成的二维码'}).count(),0)
  await sel.selectOption('contact');assert.equal(await p.getByLabel('联系人姓名（必填）').inputValue(),'合成;李\\甲')
  await sel.selectOption('text');assert.equal(await p.getByLabel('需要编码的文本').inputValue(),'初始文本')
  await sel.selectOption('wifi');assert.equal(await pwd.inputValue(),fields.password)
  await tab(p,'识别').click()
  await p.getByLabel('选择二维码图片').setInputFiles({name:'合成.png',mimeType:'image/png',buffer:png})
  await p.getByText('Wi-Fi · 结构化预览').waitFor()
  assert.equal(await p.getByLabel('二维码原始结果').inputValue(),'含 Wi-Fi 密码的原文已隐藏。')
  assert.ok(!(await p.locator('#qr-scan-result').innerText()).includes(fields.password))
  await btn(p,'临时显示密码和原文').click();assert.equal(await p.getByLabel('二维码原始结果').inputValue(),payload('wifi',fields))
  await btn(p,'重新隐藏密码和原文').click();assert.equal(await p.locator('#qr-scan-result a').count(),0)
  assert.deepEqual(late,[])
  const stored=await p.evaluate(()=>JSON.stringify([Object.entries(localStorage),Object.entries(sessionStorage)]))
  for(const value of [fields.password,'ORBIT合成','合成单位','sample@example.test'])assert.ok(!stored.includes(value))
})
test('#61 二维码：渐变圆角和本地 Logo 的 SVG/PNG 实际回读、失败/清除/重置、窄屏无溢出',{timeout:180000},async t=>{
  const {p}=await open(t),field=p.getByLabel('需要编码的文本'),synthetic='设计开放日｜合成报名样例\nWorkshop;\\2026'
  await field.fill(synthetic);await p.getByText('高级样式',{exact:true}).click()
  for(const group of ['Logo','颜色','圆角'])await p.locator('.qr-style-group summary').filter({hasText:new RegExp('^'+group+'$')}).click()
  await p.getByLabel('填充方式').selectOption('gradient');await p.getByLabel('模块圆角').check()
  await upload(p,await asPng(p,48,48));await p.getByLabel('Logo 边长占比').waitFor()
  assert.equal(await p.getByLabel('纠错级别').inputValue(),'H');assert.ok(await p.getByLabel('纠错级别').isDisabled())
  await passed(p);await shot(p,'qr-desktop-styled')
  await p.getByLabel('文件格式').selectOption('svg')
  const xml=(await bytes(p)).toString()
  assert.match(xml,/<linearGradient/);assert.match(xml,/href="data:image\/png;base64,/);assert.doesNotMatch(xml,/报名|<script|foreignObject|(?:src|href)="https?:/)
  // Independently rasterize the exported self-contained SVG, not the preview element.
  const outPng=Buffer.from(await p.evaluate(async xml=>{
    const u=URL.createObjectURL(new Blob([xml],{type:'image/svg+xml'})), i=new Image();i.src=u
    try{await i.decode();const c=document.createElement('canvas');c.width=i.naturalWidth;c.height=i.naturalHeight;c.getContext('2d').drawImage(i,0,0)
      return [...new Uint8Array(await(await new Promise(r=>c.toBlob(r,'image/png'))).arrayBuffer())]
    }finally{URL.revokeObjectURL(u)}
  },xml))
  await tab(p,'识别').click()
  await p.getByLabel('选择二维码图片').setInputFiles({name:'离线导出.png',mimeType:'image/png',buffer:outPng})
  await p.waitForFunction(v=>document.querySelector('textarea[aria-label="二维码原始结果"]')?.value===v,synthetic)
  await tab(p,'生成').click();await p.getByText('高级样式',{exact:true}).click()
  for(const group of ['Logo','颜色','圆角'])await p.locator('.qr-style-group summary').filter({hasText:new RegExp('^'+group+'$')}).click()
  await upload(p,await asPng(p,2001,1000));await p.getByRole('alert').filter({hasText:'像素超限'}).waitFor()
  assert.ok(await btn(p,'下载二维码').isDisabled())
  await btn(p,'移除 Logo').click();await setColor(p,'背景颜色','#13232d');await setColor(p,'渐变终点','#13232d')
  await p.getByText('本地回读未通过',{exact:true}).waitFor();await p.getByText(/对比不足/).waitFor();await shot(p,'qr-readback-failed')
  await btn(p,'恢复默认样式').click();await passed(p);assert.equal(await p.getByLabel('模块圆角').isChecked(),false)
  assert.equal(await p.getByLabel('填充方式').inputValue(),'solid');assert.equal(await field.inputValue(),synthetic)
  await p.getByText('高级样式',{exact:true}).click()
  await p.setViewportSize({width:320,height:800});await btn(p,'定位结果').click();assert.equal(await p.locator('#qr-generate-result').evaluate(a=>document.activeElement===a),true)
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await shot(p,'qr-320-result')
})
