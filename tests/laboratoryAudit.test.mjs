// Independent user-entry regression. No live URLs or real personal material.
import assert from 'node:assert/strict'
import test from 'node:test'
import { origin, profile } from './browserProfile.mjs'

const button = (page, name) => page.getByRole('button', {name, exact:true})
async function open(t, title) {
  const {page, context} = await profile(t, 1280, false)
  await page.goto(origin)
  await page.locator('.module-card[data-module="laboratory"]').click({timeout:45_000})
  await button(page,title).click()
  return {page, context}
}

test('#53 同内容换边或重新导入相同文本，比较仍正常完成', async t => {
  const {page:p}=await open(t,'文本对比')
  const text='相同的两份报名说明\n附件：合成材料'
  await p.getByRole('textbox',{name:'原文本',exact:true}).fill(text)
  await p.getByRole('textbox',{name:'新文本',exact:true}).fill(text)
  const done=p.getByText(/共 0 处差异/)
  await done.waitFor()
  await button(p,'交换两侧').click()
  await done.waitFor({timeout:5500})
  p.once('dialog', d=>d.accept())
  await p.locator('input[type=file][aria-label="导入原文本"]').setInputFiles({name:'same.txt',mimeType:'text/plain',buffer:Buffer.from(text)})
  await p.getByText('已在本地读取 UTF-8 文本。',{exact:true}).waitFor()
  await done.waitFor({timeout:5500})
  assert.equal(await p.getByRole('textbox',{name:'新文本',exact:true}).inputValue(),text)
})

test('#53 独立端到端：同页断网报名二维码 → 扫回 → 截面积 → 无损 JSON，检查持久库无内容', async t=>{
  const {page:p,context}=await profile(t,1440,false)
  await p.goto(origin)
  await p.locator('.module-card[data-module="laboratory"]').click({timeout:45_000})
  await button(p,'准备离线使用').click()
  await p.getByText('本页工具资源已就绪，可断网使用。',{exact:true}).waitFor()
  const late=[], marker='ORBIT_PRIVATE_FIXTURE_local_entry'
  await context.route(/^https?:/,r=>{late.push(r.request().resourceType());return r.abort()})
  await button(p,'生成').click()
  await p.locator('.qr-fields select').first().selectOption('url')
  const link='https://example.org/报名?src='+marker
  await p.locator('.qr-workbench textarea').fill(link)
  const [file]=await Promise.all([p.waitForEvent('download'),button(p,'下载二维码').click()])
  const bytes=[]
  for await(const chunk of await file.createReadStream()) bytes.push(chunk)
  await p.getByRole('tab',{name:'识别',exact:true}).click()
  await p.getByLabel('选择二维码图片',{exact:true}).setInputFiles({name:'合成报名码.png',mimeType:'image/png',buffer:Buffer.concat(bytes)})
  await p.waitForFunction(raw=>document.querySelector('textarea[aria-label="二维码原始结果"]')?.value===raw,link)
  assert.equal(new URL(await p.getByRole('link',{name:'打开网址'}).getAttribute('href')).hostname,'example.org')
  await button(p,'工具实验室').click()
  await button(p,'科学计算器').click()
  const expr=p.locator('.lab-expression')
  await expr.fill('π×(18÷2)^2');await expr.press('Enter')
  const val=Number(await p.locator('output[aria-label="计算结果"]').innerText())
  assert.ok(Math.abs(val-Math.PI*81)<1e-9)
  await button(p,'工具实验室').click();await button(p,'JSON').click()
  const json='{"来源":"'+marker+'","编号":987654321098765432109876,"编号":5}'
  await p.locator('textarea.lab-mono').first().fill(json)
  await button(p,'格式化').click()
  assert.ok((await p.getByLabel('JSON 输出').inputValue()).includes('987654321098765432109876'))
  await p.getByText(/发现 1 处重复键/).waitFor()
  await button(p,'工具实验室').click();await p.locator('[data-tool-entry=qr]').click()
  assert.equal(await p.getByLabel('二维码原始结果').inputValue(),link)
  const resources=await p.evaluate(async m=>{
    const contains=(v)=>JSON.stringify(v)?.includes(m)??false
    let diskHits=0
    for(const {name} of await indexedDB.databases()){
      if(!name)continue
      const db=await new Promise((res,rej)=>{const r=indexedDB.open(name);r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)})
      try{
        for(const store of db.objectStoreNames){
          const tx=db.transaction(store,'readonly'),r=tx.objectStore(store).getAll()
          const rows=await new Promise((res,rej)=>{r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)})
          if(contains(rows))diskHits++
        }
      }finally{db.close()}
    }
    return {diskHits,storageHit:contains([Object.entries(localStorage),Object.entries(sessionStorage),location.href]),
      labKeys:Object.keys(localStorage).filter(k=>k.startsWith('orbit.laboratory.')),
      caches:await caches.keys()}
  },marker)
  assert.deepEqual(resources,{diskHits:0,storageHit:false,labKeys:['orbit.laboratory.preferences.v1'],caches:[]})
  assert.deepEqual(late,[],'no HTTP, even to the app, after loading the local tools')
})
