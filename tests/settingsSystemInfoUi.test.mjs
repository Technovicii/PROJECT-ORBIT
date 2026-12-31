// Production dist, offline Playwright. Only the Tauri transport and clipboard are faked;
// native Windows verification is separate. Paths/volumes below are entirely synthetic.
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {readFile, mkdir} from 'node:fs/promises'
import {join} from 'node:path'
import {origin, profile} from './browserProfile.mjs'

const version=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8')).version
const gib=1024**3, path='D:\\合成样本\\'+ '非常长的测试目录'.repeat(16)+'\\ORBIT'
const sample={
  appVersion:'0.4.19',runtime:'desktop-dev',osVersion:'Windows 11 (测试构建)',cpuArch:'ARM64',
  cpuArchKind:'device',totalMemoryBytes:16*gib,appDataDir:path,
  volume:{mountPoint:'D:\\',totalBytes:400*gib,availableBytes:100*gib},fieldErrors:{},
}
const button=(p,name)=>p.getByRole('button',{name})
const panel=p=>p.locator('main [data-module="settings"]')
const field=(p,k)=>panel(p).locator('[data-system-field="'+k+'"]')
const refresh=p=>button(panel(p),/刷新|重试/).first()
const value=async(p,k,pattern)=>{
  await field(p,k).filter({hasText:pattern}).waitFor()
}
const frames=p=>p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))))
const count=p=>p.evaluate(()=>window.settingsQA.calls.length)
const requested=(p,n)=>p.waitForFunction(n=>window.settingsQA.calls.length===n,n)
const reply=(p,i,data)=>p.evaluate(([i,data])=>window.settingsQA.pending[i].resolve(data),[i,data])
const reject=(p,i)=>p.evaluate(i=>window.settingsQA.pending[i].reject('PRIVATE_TEST_DETAIL_NOT_FOR_UI'),i)
async function navigate(p,name) {
  const mobile=await p.getByRole('button',{name:'打开导航'}).isVisible()
  if(mobile)await p.getByRole('button',{name:'打开导航'}).click()
  const nav=mobile?p.getByRole('dialog',{name:'移动导航'}):p.locator('#desktop-sidebar')
  await button(nav,name).click()
}
async function openSettings(p) {
  await navigate(p,/^Settings/)
  await panel(p).waitFor()
}
async function setup(t,{desktop=true,width=1280,theme='light'}={}) {
  const {page:p}=await profile(t,width,false)
  const logs=[],errors=[]
  p.on('console',msg=>logs.push(msg.text()))
  p.on('pageerror',err=>errors.push(err.message))
  await p.emulateMedia({reducedMotion:'reduce',colorScheme:theme})
  await p.addInitScript(({desktop})=>{
    const qa=window.settingsQA={calls:[],pending:[],copies:[],denyCopy:false}
    // @tauri-apps/api v2 core.isTauri() reads this marker, core.invoke uses the transport.
    // Even in web mode install a tripwire: if the page guesses from the bridge object
    // or invokes IPC at startup, assertions fail.
    if(desktop)window.isTauri=true
    Object.defineProperty(window,'__TAURI_INTERNALS__',{value:{
      invoke:(cmd,args)=>{qa.calls.push({cmd,args});return new Promise((resolve,reject)=>qa.pending.push({resolve,reject}))}
    }})
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
      writeText:async text=>{if(qa.denyCopy)throw new DOMException('合成的权限拒绝','NotAllowedError'); qa.copies.push(text)}
    }})
  },{desktop})
  await p.goto(origin)
  await p.locator('.module-card[data-module=knowledge]').waitFor({timeout:45000})
  assert.equal(await count(p),0,'首次展示 Dashboard 不采集')
  t.after(()=>{assert.deepEqual(errors,[]);assert.ok(logs.every(msg=>!msg.includes(path)&&!msg.includes('PRIVATE_TEST_DETAIL_NOT_FOR_UI')),'不得将路径和原始异常记入控制台')})
  return p
}
async function screenshot(p,name) {
  const dir=process.env.ORBIT_SETTINGS_SCREENSHOTS
  if(!dir)return
  await mkdir(dir,{recursive:true})
  await p.evaluate(()=>document.fonts.ready)
  await p.screenshot({path:join(dir,name+'.png'),animations:'disabled',fullPage:true})
}
async function fits(p) {
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1 &&
    document.querySelector('main').scrollWidth<=document.querySelector('main').clientWidth+1))
}

test('#80 网页零 IPC：现有侧栏和移动导航、包版本、一次桌面提示，刷新不猜硬件',async t=>{
  const p=await setup(t,{desktop:false})
  await openSettings(p);await value(p,'runtime',/网页版/)
  assert.ok((await field(p,'appVersion').textContent()).includes(version))
  const hint=panel(p).getByText(/磁盘容量和应用目录仅在桌面版可用/)
  assert.equal(await hint.count(),1)
  assert.equal(await panel(p).getByRole('progressbar').count(),0)
  assert.equal(await button(panel(p),/复制路径/).count(),0)
  await refresh(p).click();await value(p,'runtime',/网页版/)
  await button(p,'隐藏侧边栏').click();await fits(p);await button(p,'显示侧边栏').click()
  await screenshot(p,'web-light')
  await p.setViewportSize({width:320,height:720})
  await navigate(p,'Dashboard');await openSettings(p);await value(p,'runtime',/网页版/)
  await fits(p);assert.equal(await count(p),0)
})

test('#80 合成桌面：刷新期间保留快照、单请求、0 字节可用、切换运行模式',async t=>{
  const p=await setup(t)
  await openSettings(p);await requested(p,1)
  assert.ok(await refresh(p).isDisabled())
  await panel(p).locator('.sys-skeleton').waitFor()
  await reply(p,0,sample)
  await value(p,'runtime',/桌面开发版/);await value(p,'appVersion',/0\.4\.19/)
  await value(p,'osVersion',/Windows 11/);await value(p,'cpuArch',/ARM64/i)
  await value(p,'totalMemoryBytes',/16(?:\.0+)?\s*GiB/)
  await value(p,'mountPoint',/D:/);await value(p,'totalBytes',/400(?:\.0+)?\s*GiB/)
  await value(p,'availableBytes',/100(?:\.0+)?\s*GiB/)
  const bar=panel(p).getByRole('progressbar')
  assert.equal(await bar.evaluate(el=>el.value),75)
  await screenshot(p,'desktop-mock-light')
  await p.clock.install();await p.clock.fastForward(65_000);assert.equal(await count(p),1,'不得后台轮询')
  await refresh(p).evaluate(b=>{b.click(); b.click(); b.click()})
  await requested(p,2);assert.ok(await refresh(p).isDisabled())
  await value(p,'appVersion',/0\.4\.19/)
  await reply(p,1,{...sample,runtime:'desktop-release',volume:{...sample.volume,availableBytes:0}})
  await value(p,'runtime',/桌面发布版/);await value(p,'availableBytes',/0/)
  assert.equal(await bar.evaluate(el=>el.value),100)
  const calls=await p.evaluate(()=>window.settingsQA.calls)
  assert.equal(calls.length,2);assert.ok(calls.every(c=>c.cmd==='get_system_info' && !Object.keys(c.args??{}).length),'仅允许无参数只读命令')
})

test('#80 局部失败与错误重试：未知容量无比例、初始失败无旧快照、刷新失败明确上次成功',async t=>{
  const p=await setup(t)
  await openSettings(p);await requested(p,1);await reject(p,0)
  await button(panel(p),/重试/).first().waitFor()
  assert.equal(await panel(p).getByText(/上次成功读取/).count(),0)
  await button(panel(p),/重试/).first().click();await requested(p,2)
  await reply(p,1,{...sample,osVersion:null,totalMemoryBytes:null,volume:{...sample.volume,totalBytes:0},fieldErrors:{osVersion:'unavailable',totalMemoryBytes:'unavailable'}})
  await value(p,'appVersion',/0\.4\.19/);await value(p,'osVersion',/暂不可用/);await value(p,'totalMemoryBytes',/暂不可用/)
  assert.equal(await panel(p).getByRole('progressbar').count(),0)
  await refresh(p).click();await requested(p,3);await reject(p,2)
  await panel(p).getByText(/上次成功读取/).first().waitFor()
  await value(p,'appVersion',/0\.4\.19/)
  assert.ok(!(await panel(p).innerText()).includes('PRIVATE_TEST_DETAIL_NOT_FOR_UI'))
  await refresh(p).click();await requested(p,4)
  await reply(p,3,{...sample,appVersion:'0.4.20',volume:{...sample.volume,availableBytes:451*gib}})
  await value(p,'appVersion',/0\.4\.20/);assert.equal(await panel(p).getByRole('progressbar').count(),0)
  assert.equal(await panel(p).getByText(/上次成功读取/).count(),0)
})

test('#80 正在读取时离开，重新进入后只接受本次结果；无系统快照落盘',async t=>{
  const p=await setup(t)
  await openSettings(p);await requested(p,1)
  await navigate(p,'Dashboard');await p.locator('.module-card[data-module=knowledge]').waitFor()
  await openSettings(p);await requested(p,2)
  await reply(p,1,{...sample,appVersion:'0.6.31'});await value(p,'appVersion',/0\.6\.31/)
  await reply(p,0,{...sample,appVersion:'0.1.11'});await frames(p)
  await value(p,'appVersion',/0\.6\.31/);assert.equal(await count(p),2)
  const saved=await p.evaluate(()=>[...Object.values(localStorage),...Object.values(sessionStorage)])
  assert.ok(saved.every(x=>!x.includes('合成样本')&&!x.includes('0.6.31')))
})

test('#80 合成桌面窄屏暗色：长中文路径完整可复制、失败后手动选择、键盘可达',async t=>{
  const p=await setup(t,{width:320,theme:'dark'})
  await openSettings(p);await requested(p,1);await reply(p,0,sample)
  await value(p,'runtime',/桌面开发版/)
  const code=panel(p).locator('[data-system-path]'), copy=button(panel(p),/复制路径/)
  assert.equal(await code.inputValue(),path)
  await fits(p);await screenshot(p,'desktop-mock-320-dark')
  await copy.focus();await p.keyboard.press('Enter')
  await p.waitForFunction(()=>window.settingsQA.copies.length===1)
  assert.deepEqual(await p.evaluate(()=>window.settingsQA.copies),[path])
  await p.evaluate(()=>window.settingsQA.denyCopy=true);await copy.focus();await p.keyboard.press('Space')
  await panel(p).getByText(/手动选|手动复制/).first().waitFor()
  assert.ok(await code.evaluate(el=>getComputedStyle(el).userSelect!=='none'))
  await code.focus();await p.keyboard.press('ControlOrMeta+a')
  assert.equal(await code.evaluate(el=>el.value.slice(el.selectionStart,el.selectionEnd)),path)
  assert.equal(await count(p),1)
})
