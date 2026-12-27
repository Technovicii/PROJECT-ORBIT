// #61: independent production journey. Input strings and rendered screenshots are synthetic.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { origin, profile } from './browserProfile.mjs'

const btn=(p,name)=>p.getByRole('button',{name,exact:true})
const field=(p,name)=>p.getByLabel(name,{exact:true})
const home=p=>btn(p,'工具实验室').click()
const shots=process.env.ORBIT_LAB_V11_SCREENSHOTS
async function fit(p){
  const dims=await p.evaluate(()=>{
    const m=document.querySelector('main')
    return [innerWidth,document.documentElement.scrollWidth,m.clientWidth,m.scrollWidth]
  })
  assert.ok(dims[1]<=dims[0]+1 && dims[3]<=dims[2]+1,'viewport and main must not overflow horizontally: '+dims)
}
async function shot(p,name,locator){
  if(!shots)return
  await mkdir(shots,{recursive:true});await p.evaluate(()=>document.fonts.ready)
  if(locator)await locator.scrollIntoViewIfNeeded()
  await p.screenshot({path:join(shots,name+'.png'),animations:'disabled'})
}
async function width(p,n){
  await p.setViewportSize({width:n,height:n===320?740:900})
  await p.emulateMedia({colorScheme:n===320?'dark':'light',reducedMotion:'reduce'})
  if(n===899||n===320)await btn(p,'打开导航').waitFor()
  else await btn(p,'隐藏侧边栏').waitFor()
  await fit(p)
}
async function stored(p){
  return p.evaluate(async()=>{
    const request=q=>new Promise((ok,fail)=>{q.onsuccess=()=>ok(q.result);q.onerror=()=>fail(q.error)})
    const rows=[]
    for(const {name} of await indexedDB.databases()){
      const db=await request(indexedDB.open(name))
      try{
        const keys=[...db.objectStoreNames]
        if(keys.length){
          const tx=db.transaction(keys,'readonly')
          rows.push(...await Promise.all(keys.map(k=>request(tx.objectStore(k).getAll()))))
        }
      }finally{db.close()}
    }
    return JSON.stringify([Object.entries(localStorage),Object.entries(sessionStorage),rows,await caches.keys(),location.href])
  })
}
async function open(p){await p.goto(origin);await p.locator('.module-card[data-module=laboratory]').click({timeout:45000});await p.getByRole('heading',{level:2,name:'工具实验室',exact:true}).waitFor()}

test('#61 独立联合验收：三组真实入口、错误与恢复、刷新隔离、离线与响应式',async t=>{
  const {page:p,context}=await profile(t,1440,false)
  const secret='ORBIT_PRIVATE_FIXTURE_simulated_WiFi'
  const textToken='ORBIT_PRIVATE_FIXTURE_离线公开样本'
  const mathToken='254381'
  const logged=[]
  p.on('console',v=>logged.push(v.text()))
  const exceptions=[]
  p.on('pageerror',v=>{exceptions.push(v.name);logged.push(v.message)})
  await p.addInitScript(tokens=>{
    window.crossToolPrivateWrites=0
    const seen=values=>{try{if(tokens.some(s=>JSON.stringify(values).includes(s)))++window.crossToolPrivateWrites}catch{/* non-JSON legacy values are not a fixture */}}
    for(const [obj,method] of [[Storage.prototype,'setItem'],[IDBObjectStore.prototype,'add'],[IDBObjectStore.prototype,'put']]){
      const original=obj[method]
      obj[method]=function(...args){seen(args);return original.apply(this,args)}
    }
  },[secret,textToken,mathToken])
  await p.emulateMedia({colorScheme:'light',reducedMotion:'reduce'});await open(p)
  assert.equal(await p.locator('.lab-card').count(),8)
  for (const id of ['qr','math','text','image','pdf','plot','matrix','engineering']) assert.equal(await p.locator('[data-tool-entry='+id+']').count(),1)
  await btn(p,'准备离线使用').click()
  await p.getByText('本页工具资源已就绪，可断网使用。',{exact:true}).waitFor()
  const attempts=[]
  const noNet=r=>{attempts.push(r.request().resourceType());return r.abort()}
  await context.route(/^https?:/,noNet)
  await btn(p,'生成').click()
  await p.locator('.qr-fields select').first().selectOption('wifi')
  await field(p,'网络名称（必填）').fill('轨道开放日；展区 A')
  const pwd=field(p,'Wi-Fi 密码（必填）')
  assert.equal(await pwd.getAttribute('type'),'password')
  await pwd.fill(secret)
  await p.getByText('本地回读通过',{exact:true}).waitFor()
  assert.equal(await pwd.getAttribute('type'),'password')
  await width(p,1440);await shot(p,'01-wifi-desktop',p.locator('#qr-preview-h'))
  await width(p,320);await shot(p,'02-wifi-320-dark',p.locator('.qr-readback'))
  await width(p,899);await width(p,900);await width(p,1440)
  await field(p,'网络名称（必填）').fill('')
  await p.getByText('请填写 Wi-Fi 网络名称。',{exact:true}).waitFor()
  assert.ok(await btn(p,'下载二维码').isDisabled())
  assert.equal(await p.getByText('本地回读通过',{exact:true}).count(),0)
  assert.equal(await pwd.inputValue(),secret)
  await shot(p,'03-wifi-invalid',p.getByRole('alert').filter({hasText:'网络名称'}))
  // Returning to the catalog preserves drafts; it must not write them to disk.
  await home(p)
  await btn(p,'科学计算器').click()
  const exp=field(p,'表达式')
  await exp.fill('π×(10÷2)^2');await exp.press('Enter')
  const answer=p.locator('output[aria-label="计算结果"]')
  await answer.waitFor()
  assert.ok(Math.abs(Number(await answer.textContent())-25*Math.PI)<1e-9)
  const drawer=p.locator('summary').filter({hasText:'历史 / 我的公式'})
  await drawer.click();await btn(p,'我的公式').click();await btn(p,'新建公式').click()
  await field(p,'公式名称').fill('圆截面积 · 合成样例')
  await field(p,'公式表达式').fill('π×(d/2)^2');await field(p,'变量 d').fill('10')
  await btn(p,'保存公式').click();await btn(p,'编辑公式').waitFor()
  const formula=p.locator('output[aria-label="公式试算结果"]');await formula.waitFor()
  assert.ok(Math.abs(Number(await formula.textContent())-25*Math.PI)<1e-9)
  await shot(p,'04-math-desktop',formula)
  await width(p,320);await shot(p,'05-math-320-dark',formula)
  await width(p,899);await width(p,900);await width(p,1440)
  await exp.fill(mathToken+'/0');await exp.press('Enter')
  const zero=p.getByRole('alert').filter({hasText:'除以零'})
  await zero.waitFor();assert.equal(await answer.count(),0)
  await shot(p,'06-math-invalid',zero)
  await exp.fill(mathToken+'+1');await exp.press('Enter')
  await p.getByText('254382',{exact:true}).first().waitFor()
  await home(p);await btn(p,'查找替换').click()
  const source=field(p,'待替换原文'), find=field(p,'规则 1 查找'), swap=field(p,'规则 1 替换为')
  const original=textToken+'\n讲座：待定\n实验：待定'
  await source.fill(original);await find.fill('待定');await swap.fill('已排期')
  await btn(p,'预览替换').click()
  const result=field(p,'替换完整结果')
  await result.waitFor()
  assert.equal(await result.inputValue(),original.replaceAll('待定','已排期'))
  assert.equal(await source.inputValue(),original)
  await shot(p,'07-text-desktop',p.getByRole('heading',{name:'替换预览',exact:true}))
  await width(p,320);await shot(p,'08-text-320-dark',p.locator('.lab-diff-grid'))
  await width(p,899);await width(p,900);await width(p,1440)
  await swap.fill('已确认')
  assert.equal(await result.count(),0,'edits must invalidate a prior result and Apply action')
  await btn(p,'预览替换').click();await btn(p,'确认替换原文').click()
  assert.equal(await source.inputValue(),original.replaceAll('待定','已确认'))
  await btn(p,'撤销上次替换').click();assert.equal(await source.inputValue(),original)
  await p.getByRole('group',{name:'规则 1',exact:true}).getByRole('combobox').selectOption('regex');await find.fill('[');await btn(p,'预览替换').click()
  const invalid=p.getByRole('alert').filter({hasText:'正则表达式无效'})
  await invalid.waitFor();assert.equal(await result.count(),0);assert.equal(await source.inputValue(),original)
  await shot(p,'09-text-invalid',invalid)
  // A cross-group return keeps the draft in memory but not in preference/history or database records.
  await home(p);await btn(p,'生成').click();assert.equal(await pwd.inputValue(),secret)
  const onDisk=await stored(p)
  assert.ok(onDisk.includes('圆截面积 · 合成样例'),'explicitly saved favorite must survive')
  for(const m of [secret,textToken,mathToken])assert.ok(!onDisk.includes(m),'synthetic input must not be in persistent state')
  assert.equal(await p.evaluate(()=>window.crossToolPrivateWrites),0,'no transient write of synthetic private inputs')
  assert.deepEqual(exceptions,[])
  assert.deepEqual(attempts,[],'no HTTP during the three-tool workflow, even to the application')
  assert.ok(!logged.some(line=>[secret,textToken,mathToken].some(m=>line.includes(m))))
  // Reopen the application on the same origin/profile; only the legitimate preferences survive.
  await context.unroute(/^https?:/,noNet)
  p.once('dialog',d=>d.accept())
  await open(p);await btn(p,'生成').click();await p.locator('.qr-fields select').first().selectOption('wifi')
  assert.equal(await pwd.inputValue(),'')
  await home(p);await btn(p,'查找替换').click();assert.equal(await source.inputValue(),'')
  await home(p);await btn(p,'科学计算器').click();assert.equal(await exp.inputValue(),'')
  await drawer.click();await p.getByText('尚无记录。',{exact:true}).waitFor()
  await btn(p,'我的公式').click()
  await p.getByRole('button',{name:/圆截面积 · 合成样例/}).click()
  assert.equal(await field(p,'变量 d').inputValue(),'','a saved formula must not save its last substitution')
  await field(p,'变量 d').fill('10');await formula.waitFor()
  assert.ok(Math.abs(Number(await formula.textContent())-25*Math.PI)<1e-9)
})
