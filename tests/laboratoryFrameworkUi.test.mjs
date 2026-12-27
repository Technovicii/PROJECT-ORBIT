// Production application, synthetic local inputs. Profile permits only shipped same-origin assets.
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {mkdir} from 'node:fs/promises'
import {join} from 'node:path'
import {profile,origin} from './browserProfile.mjs'
const btn=(p,name)=>p.getByRole('button',{name,exact:true}), heading=(p,name)=>p.getByRole('heading',{level:2,name,exact:true})
const start=async(p,theme='light')=>{
  p.setDefaultTimeout(30000)
  await p.emulateMedia({colorScheme:theme,reducedMotion:'reduce'});await p.goto(origin)
  await p.locator('.module-card[data-module=laboratory]').click({timeout:45000})
  await heading(p,'工具实验室').waitFor()
}
async function shot(p,name){
  const dir=process.env.ORBIT_LAB_SCREENSHOTS;if(!dir)return
  await mkdir(dir,{recursive:true});await p.evaluate(()=>document.fonts.ready)
  await p.screenshot({path:join(dir,'issue53-'+name+'.jpg'),quality:82,animations:'disabled'})
}
const tab=(p,name)=>p.getByRole('tab',{name,exact:true})
const labHome=p=>btn(p,'工具实验室').click()
const pageFits=p=>p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1 &&
  document.querySelector('main').scrollWidth<=document.querySelector('main').clientWidth+1)
const key='orbit.laboratory.preferences.v1'

test('#53 三个真实入口、搜索别名、常用最近、键盘页签及 899/900 断点',async t=>{
  const {page:p}=await profile(t,1440,false)
  await start(p);await shot(p,'catalog-desktop')
  await p.getByRole('heading',{name:'Laboratory 工具实验室',level:1}).waitFor()
  const search=p.getByRole('searchbox',{name:'搜索工具'})
  for(const [q,id] of [['扫码','qr'],['Qr','qr'],['角度','math'],['字数','text'],['ＪＳＯＮ','text']]){
    await search.fill(q);assert.equal(await p.locator('.lab-card').count(),1)
    assert.equal(await p.locator('[data-tool-entry='+id+']').count(),1)
  }
  await search.fill('没有这个合成工具');await btn(p,'清除搜索').click()
  assert.equal(await p.locator('.lab-card').count(),8)
  for (const id of ['qr','math','text','image','pdf','plot','matrix','engineering']) assert.equal(await p.locator('[data-tool-entry='+id+']').count(),1)
  await btn(p,'设为常用：数学工具').click()
  await btn(p,'单位换算').click();await p.getByLabel('换算数值',{exact:true}).waitFor()
  await tab(p,'单位换算').focus();await p.keyboard.press('ArrowLeft')
  await p.getByLabel('表达式',{exact:true}).waitFor();assert.equal(await tab(p,'科学计算器').getAttribute('aria-selected'),'true')
  await labHome(p);await p.getByRole('heading',{name:'工具实验室',level:2}).waitFor()
  assert.deepEqual(await p.evaluate(k=>JSON.parse(localStorage.getItem(k)),key),{version:1,recent:['math'],favorites:['math'],angleMode:'DEG'})
  const side=p.locator('#desktop-sidebar');await btn(side,'Dashboard').click();await btn(side,'Laboratory 工具实验室').click()
  await heading(p,'工具实验室').waitFor();await btn(p,'隐藏侧边栏').click();assert.ok(await pageFits(p));await btn(p,'显示侧边栏').click()
  await p.setViewportSize({width:900,height:720});await btn(p,'隐藏侧边栏').waitFor()
  await p.setViewportSize({width:899,height:720});await btn(p,'打开导航').waitFor();assert.ok(await pageFits(p))
  await p.setViewportSize({width:320,height:720});await p.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'})
  await btn(p,'打开导航').click();await btn(p.getByRole('dialog',{name:'移动导航'}),'Dashboard').click()
  await btn(p,'打开导航').click();await btn(p.getByRole('dialog',{name:'移动导航'}),'Laboratory 工具实验室').click()
  await heading(p,'工具实验室').waitFor();assert.ok(await pageFits(p));await shot(p,'catalog-narrow')
  // Browser-level touch and composition, not a claim about a physical Android IME.
  const cdp=await p.context().newCDPSession(p)
  await cdp.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1})
  const tap=async el=>{
    await el.scrollIntoViewIfNeeded();const box=await el.boundingBox();assert.ok(box)
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:box.x+box.width/2,y:box.y+box.height/2}]})
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
  }
  await tap(search);await p.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='搜索工具')
  await search.evaluate(el=>{
    window.labQaInput=el;window.labQaComposition=[]
    for(const kind of ['compositionstart','compositionupdate','compositionend','input'])
      el.addEventListener(kind,event=>window.labQaComposition.push({
        type:event.type,trusted:event.isTrusted,data:event.data,isComposing:event.isComposing
      }))
  })
  await cdp.send('Input.imeSetComposition',{text:'数',selectionStart:1,selectionEnd:1})
  await cdp.send('Input.imeSetComposition',{text:'数学',selectionStart:2,selectionEnd:2})
  await cdp.send('Input.insertText',{text:'数学'})
  // Chromium's CDP insertText can report the final compositionend as
  // untrusted, even though start, updates and composing input are trusted.
  // Test the actual transition and retained native input, not that one flag.
  await p.waitForFunction(()=>window.labQaComposition.some(e=>e.type==='compositionend'&&e.data==='数学'))
  const composition=await p.evaluate(()=>window.labQaComposition)
  const begin=composition.findIndex(e=>e.type==='compositionstart'&&e.trusted)
  const update1=composition.findIndex((e,i)=>i>begin&&e.type==='compositionupdate'&&e.trusted&&e.data==='数')
  const input1=composition.findIndex((e,i)=>i>update1&&e.type==='input'&&e.trusted&&e.isComposing&&e.data==='数')
  const update2=composition.findIndex((e,i)=>i>input1&&e.type==='compositionupdate'&&e.trusted&&e.data==='数学')
  const input2=composition.findIndex((e,i)=>i>update2&&e.type==='input'&&e.trusted&&e.isComposing&&e.data==='数学')
  const end=composition.findIndex((e,i)=>i>input2&&e.type==='compositionend'&&e.data==='数学')
  assert.ok(begin>=0&&update1>begin&&input1>update1&&update2>input1&&input2>update2&&end>input2,JSON.stringify(composition))
  assert.ok(await search.evaluate(el=>el===window.labQaInput&&el===document.activeElement))
  assert.equal(await search.inputValue(),'数学');assert.equal(await p.locator('.lab-card').count(),1)
  await tap(btn(p,'单位换算'));await p.getByLabel('换算数值',{exact:true}).waitFor()
  await cdp.detach()
})
test('#53 内容只存本次实验室：切换和清空隔离、复制拒绝、离开取消与确认、损坏偏好',async t=>{
  const {page:p}=await profile(t,1280,false)
  await p.addInitScript(({key})=>{
    localStorage.setItem(key,'{corrupt')
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:()=>Promise.reject(new DOMException('Test denied','NotAllowedError'))}})
  },{key})
  const marker='ORBIT_PRIVATE_FIXTURE_仅本次输入'
  const logs=[];p.on('console',msg=>logs.push(msg.text()))
  await start(p);await btn(p,'JSON').click()
  const original=p.getByLabel('JSON 原文',{exact:true}),value=JSON.stringify({note:marker})
  await original.fill(value);await btn(p,'格式化').click();await btn(p,'复制 JSON').click()
  const manual=p.getByRole('textbox',{name:'手动复制文本',exact:true});await manual.waitFor()
  assert.equal(JSON.parse(await manual.inputValue()).note,marker)
  await labHome(p);await btn(p,'科学计算器').click()
  const expr=p.getByLabel('表达式',{exact:true});await expr.fill('2+3×4');await expr.press('Enter')
  await btn(p,'RAD · 弧度').click();await labHome(p)
  await p.locator('[data-tool-entry=text]').click();assert.equal(await original.inputValue(),value)
  const nav=btn(p.locator('#desktop-sidebar'),'Dashboard')
  p.once('dialog',d=>d.dismiss());await nav.click();assert.equal(await original.inputValue(),value)
  p.once('dialog',d=>d.dismiss());await btn(p,'清空此组').click();assert.equal(await original.inputValue(),value)
  p.once('dialog',d=>d.accept());await btn(p,'清空此组').click();await p.waitForFunction(()=>document.querySelector('textarea.lab-mono')?.value==='')
  await labHome(p);await p.locator('[data-tool-entry=math]').click();assert.equal(await expr.inputValue(),'2+3×4')
  assert.equal(await btn(p,'RAD · 弧度').getAttribute('aria-pressed'),'true')
  const stored=await p.evaluate(async()=>{
    const request=q=>new Promise((resolve,reject)=>{q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error)})
    const rows=[]
    for(const {name} of await indexedDB.databases()){
      const db=await request(indexedDB.open(name))
      try {
        const names=[...db.objectStoreNames];if(!names.length)continue
        const tx=db.transaction(names,'readonly')
        rows.push(...await Promise.all(names.map(n=>request(tx.objectStore(n).getAll()))))
      } finally { db.close() }
    }
    return JSON.stringify([Object.entries(localStorage),Object.entries(sessionStorage),location.href,rows])
  })
  for(const candidate of [marker,'2+3×4']){assert.ok(!stored.includes(candidate));assert.ok(!logs.join(' ').includes(candidate))}
  p.once('dialog',d=>d.accept());await nav.click();await p.locator('.module-card[data-module=laboratory]').click()
  await btn(p,'科学计算器').click();assert.equal(await expr.inputValue(),'')
  assert.equal(await btn(p,'RAD · 弧度').getAttribute('aria-pressed'),'true')
})
test('#53 资源准备后阻断全部资源请求，三组仍能实际运行；首页不预载工具引擎',async t=>{
  const {page:p}=await profile(t,1440,false)
  const requested=[];p.on('request',r=>requested.push(r.url()))
  await start(p);const before=requested.length
  await btn(p,'准备离线使用').click();await p.getByText('本页工具资源已就绪，可断网使用。',{exact:true}).waitFor()
  const extra=requested.slice(before).filter(u=>/\.js$/.test(u));assert.ok(new Set(extra).size>=3,'三组按需追加 JS，而非编入主包')
  const denied=[];await p.route('**/assets/**',r=>{denied.push(r.request().url());return r.abort()})
  await btn(p,'生成').click();await p.getByLabel('需要编码的文本',{exact:true}).fill('离线 QR 示例')
  await p.getByRole('img',{name:'生成的二维码',exact:true}).waitFor();assert.equal(await btn(p,'下载二维码').isEnabled(),true)
  await labHome(p);await btn(p,'科学计算器').click();const input=p.getByLabel('表达式',{exact:true})
  await input.fill('2+3×4');await input.press('Enter');await p.locator('output').filter({hasText:'14'}).waitFor()
  await labHome(p);await btn(p,'JSON').click();await p.getByLabel('JSON 原文',{exact:true}).fill('{"n":9007199254740993}')
  await btn(p,'格式化').click();assert.match(await p.getByLabel('JSON 输出').inputValue(),/9007199254740993/)
  assert.deepEqual(denied,[])
})
test('#53 工具资源临时不可用：故障隔离、返回与重试保留其他组草稿',async t=>{
  const {page:p}=await profile(t,1280,false);await start(p)
  await btn(p,'科学计算器').click();await p.getByLabel('表达式',{exact:true}).fill('6+7');await labHome(p)
  let stopped=0, blocking=true
  await p.route(/\/assets\/qr-[^/]+\.js$/,r=>{if(blocking){stopped++;return r.abort('failed')}return r.fallback()})
  await btn(p,'生成').click();await p.getByRole('alert').filter({hasText:'暂时无法打开'}).waitFor()
  assert.ok(stopped>0);await shot(p,'load-recovery');blocking=false
  await btn(p,'重试加载').click();await p.getByLabel('需要编码的文本',{exact:true}).waitFor()
  await labHome(p);await p.locator('[data-tool-entry=math]').click();assert.equal(await p.getByLabel('表达式',{exact:true}).inputValue(),'6+7')
})

test('#53 #31 提醒跨页：先取消不丢实验室草稿，再同意后定位原任务',async t=>{
  const {page:p}=await profile(t,1440,false)
  await p.clock.setFixedTime(new Date('2030-05-06T18:30:00'))
  await p.goto(origin);await p.locator('.module-card[data-module=tasks]').click({timeout:45000})
  await btn(p.locator('.task-heading'),'添加任务').click()
  const dialog=p.getByRole('dialog',{name:'添加任务',exact:true})
  const title='用于工具实验室联动验收的合成任务'
  await dialog.getByLabel('新任务标题',{exact:true}).fill(title)
  await dialog.getByRole('button',{name:/^截止提醒：/}).click()
  await dialog.getByLabel('新任务截止日期',{exact:true}).fill('2030-05-06')
  await dialog.getByLabel('新任务截止时间',{exact:true}).fill('20:00')
  const mode=dialog.getByLabel('提醒方式',{exact:true})
  if(!await mode.isVisible())await dialog.getByRole('button',{name:/^截止提醒：/}).click()
  await mode.selectOption('60');await btn(dialog,'创建任务').click();await dialog.waitFor({state:'hidden'})
  await btn(p.locator('#desktop-sidebar'),'Laboratory 工具实验室').click()
  await btn(p,'科学计算器').click();const expr=p.getByLabel('表达式',{exact:true})
  await expr.fill('37×3')
  await p.clock.setFixedTime(new Date('2030-05-06T19:00:00'));await p.evaluate(()=>window.dispatchEvent(new Event('pageshow')))
  const reminder=p.getByRole('region',{name:'截止提醒',exact:true})
  await reminder.waitFor();p.once('dialog',d=>d.dismiss());await btn(reminder,'查看任务').click()
  assert.equal(await expr.inputValue(),'37×3')
  p.once('dialog',d=>d.accept());await btn(reminder,'查看任务').click()
  const task=p.getByRole('dialog',{name:'任务详情',exact:true})
  assert.equal(await task.getByLabel('任务标题',{exact:true}).inputValue(),title)
})

test('#53 320px 工具长页：返回再打开恢复子工具、输入和真实滚动位置',async t=>{
  const {page:p}=await profile(t,320,false);await p.setViewportSize({width:320,height:640})
  await start(p,'dark');await btn(p,'科学计算器').click()
  const expr=p.getByLabel('表达式',{exact:true});await expr.fill('12×12')
  await p.locator('main').evaluate(e=>{e.scrollTop=200})
  const y=await p.locator('main').evaluate(e=>e.scrollTop);assert.ok(y>100)
  const back=btn(p,'工具实验室');assert.ok(await back.evaluate(e=>e.getBoundingClientRect().top>=0))
  await back.click();await p.locator('[data-tool-entry=math]').click()
  assert.equal(await expr.inputValue(),'12×12')
  await p.waitForFunction(y=>Math.abs(document.querySelector('main').scrollTop-y)<=2,y)
})

test('#53 样式资源暂时缺失后重试必须真正恢复样式，不显示无样式假成功',async t=>{
  const {page:p}=await profile(t,1280,false);await start(p)
  let blocking=true,stopped=0,retried=0
  await p.route(/\/assets\/qr-[^/]+\.css$/,r=>{if(blocking){stopped++;return r.abort('failed')}retried++;return r.fallback()})
  await btn(p,'生成').click()
  await p.getByRole('alert').filter({hasText:'暂时无法打开'}).waitFor();assert.ok(stopped>0)
  blocking=false;await btn(p,'重试加载').click();const pane=p.locator('.qr-workbench')
  await pane.waitFor();assert.ok(retried>0);assert.equal(await pane.evaluate(e=>getComputedStyle(e).display),'grid')
})
