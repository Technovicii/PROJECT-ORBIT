// #31 D: production layout, synthetic local files only. No real OS/device claims.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { profile,origin } from './browserProfile.mjs'

const btn=(p,name)=>p.getByRole('button',{name,exact:true})
const toggle=(p,shown)=>btn(p,shown?'隐藏侧边栏':'显示侧边栏')
const fits=p=>p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)
async function shot(p,name){
  const dir=process.env.ORBIT_REMINDER_SCREENSHOTS
  if(!dir)return
  await mkdir(dir,{recursive:true});await p.evaluate(()=>document.fonts.ready)
  for(const ext of ['png','jpg'])await p.screenshot({path:join(dir,name+'.'+ext),animations:'disabled',...(ext==='jpg'?{quality:82}:{})})
}

test('桌面开关保持资料库筛选和预览缩放；刷新记忆且不可聚焦隐藏导航',async t=>{
  const {page:p}=await profile(t,1440)
  await p.emulateMedia({reducedMotion:'reduce',colorScheme:'light'})
  const png=await p.evaluate(()=>{const c=document.createElement('canvas');c.width=300;c.height=160;const x=c.getContext('2d');x.fillStyle='#d5e8ed';x.fillRect(0,0,300,160);x.fillStyle='#29546a';x.fillRect(32,64,230,4);x.fillRect(32,85,168,4);return c.toDataURL().split(',')[1]})
  await p.getByLabel('选择文件',{exact:true}).setInputFiles({name:'设计资料示意.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')})
  await p.getByRole('button',{name:/确认导入/}).click()
  await p.getByLabel('搜索资料').fill('设计资料')
  await btn(p,'预览：设计资料示意.png').click()
  await btn(p,'100% 原始比例').click();await btn(p,'放大图片').click()
  const zoom=p.getByText('125%',{exact:true});await zoom.waitFor()
  await shot(p,'31-sidebar-expanded')
  const main=p.locator('main');await main.evaluate(e=>{e.dataset.testIdentity='same'})
  const w=(await main.boundingBox()).width
  assert.equal(await toggle(p,true).getAttribute('aria-expanded'),'true')
  const controlled=await toggle(p,true).getAttribute('aria-controls');assert.ok(controlled)
  await toggle(p,true).click()
  const closed=toggle(p,false);assert.equal(await closed.getAttribute('aria-expanded'),'false')
  const aside=p.locator('[id="'+controlled+'"]');await aside.waitFor({state:'hidden'})
  assert.ok((await main.boundingBox()).width>w+75);assert.equal(await main.getAttribute('data-test-identity'),'same')
  assert.equal(await p.getByLabel('搜索资料').inputValue(),'设计资料');await zoom.waitFor()
  await shot(p,'31-sidebar-hidden');await p.reload()
  await toggle(p,false).waitFor();await toggle(p,false).click();await toggle(p,true).waitFor()
})
test('899/900 断点与 320px 抽屉：桌面偏好独立，跨断点和 Esc 清除模态，草稿不重挂',async t=>{
  const {page:p}=await profile(t,1100,false);await p.goto(origin)
  await p.locator('.module-card[data-module=tasks]').click()
  const width=w=>p.setViewportSize({width:w,height:760})
  await width(900);await toggle(p,true).click()
  await width(899);await btn(p,'打开导航').click()
  const dialog=p.getByRole('dialog',{name:'移动导航',exact:true});await dialog.waitFor()
  await width(900);await dialog.waitFor({state:'hidden'});await toggle(p,false).waitFor()
  await width(320);await btn(p,'打开导航').click();await dialog.waitFor()
  assert.ok(await fits(p));await p.keyboard.press('Escape');await dialog.waitFor({state:'hidden'})
  await width(1100);await toggle(p,false).waitFor()
  const newTask=btn(p.locator('.task-heading'),'添加任务');await newTask.click()
  const f=p.getByLabel('新任务标题',{exact:true});await f.fill('合成草稿')
  // Native modal makes background inert; keyboard and pointer cannot accidentally toggle behind it.
  await width(320);await f.waitFor();assert.equal(await f.inputValue(),'合成草稿')
  await width(1100);assert.equal(await f.inputValue(),'合成草稿')
  await p.keyboard.press('Escape')
})
test('localStorage.setItem 被拒绝仍可在本次会话切换并导航',async t=>{
  const {page:p}=await profile(t,1280,false)
  await p.addInitScript(()=>{const set=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){
    if(/sidebar/i.test(k))throw new DOMException('Test unavailable','SecurityError')
    return set.call(this,k,v)}})
  await p.goto(origin);await toggle(p,true).click();await p.locator('.module-card[data-module=tasks]').click()
  await toggle(p,false).waitFor();await toggle(p,false).click();await toggle(p,true).waitFor()
})
test('导入期间收展左栏：已选文件和进行中操作保留且最终只保存一次',async t=>{
  const {page:p}=await profile(t,1440)
  await p.evaluate(()=>{
    const read=File.prototype.arrayBuffer
    File.prototype.arrayBuffer=async function(){
      if(this.name==='合成导入示例.txt') {
        File.prototype.arrayBuffer=read
        await new Promise(resolve=>{window.releaseSidebarImport=resolve})
      }
      return read.call(this)
    }
  })
  await p.getByLabel('选择文件',{exact:true}).setInputFiles({name:'合成导入示例.txt',mimeType:'text/plain',buffer:Buffer.from('Synthetic study data only')})
  await p.getByRole('button',{name:/确认导入/}).click()
  await p.waitForFunction(()=>typeof window.releaseSidebarImport==='function')
  try{
    await toggle(p,true).click();await toggle(p,false).waitFor()
    assert.equal(await p.getByRole('list',{name:'待导入文件'}).getByRole('listitem').count(),1)
  }finally{await p.evaluate(()=>window.releaseSidebarImport())}
  await p.getByText('已保存 1 份资料',{exact:true}).waitFor()
  const list=p.getByRole('list',{name:'已保存文件'});assert.equal(await list.getByRole('listitem').count(),1)
  await list.getByText('合成导入示例.txt',{exact:true}).waitFor()
})

test('Projects 已移除：主页与桌面/移动导航无占位入口，剩余模块仍可进入',async t=>{
  const {page:p}=await profile(t,1440,false)
  await p.goto(origin)
  const primary=p.locator('.module-grid.primary')
  await primary.waitFor()
  const modules=await primary.locator('.module-card').evaluateAll(cards=>cards.map(x=>x.dataset.module))
  assert.ok(modules.includes('tasks') && modules.includes('knowledge'))
  assert.equal(modules.includes('projects'),false)
  assert.equal(await p.locator('[data-module="projects"]').count(),0)
  assert.equal(await p.getByRole('button',{name:'Projects',exact:true}).count(),0)
  assert.ok(await fits(p))
  await primary.locator('[data-module="tasks"]').click()
  await btn(p.locator('.task-heading'),'添加任务').waitFor()
  await p.getByRole('navigation',{name:'主导航'}).getByRole('button',{name:'Dashboard',exact:true}).click()
  await primary.locator('[data-module="knowledge"]').click()
  await btn(p,'备份与恢复').waitFor()
  await p.setViewportSize({width:320,height:760})
  await btn(p,'打开导航').click()
  const dialog=p.getByRole('dialog',{name:'移动导航',exact:true})
  await dialog.waitFor()
  assert.equal(await dialog.getByRole('button',{name:'Projects',exact:true}).count(),0)
  await dialog.getByRole('button',{name:'Dashboard',exact:true}).click()
  await primary.waitFor()
  assert.ok(await fits(p))
  await primary.locator('[data-module="tasks"]').click()
  await btn(p.locator('.task-heading'),'添加任务').waitFor()
})

test('Canvas 首页卡片：桌面/窄屏两种主题均绘出分层插图，键盘和指针态可辨识',async t=>{
  const {page:p}=await profile(t,1440,false)
  await p.emulateMedia({reducedMotion:'reduce'})
  await p.goto(origin)
  const card=p.locator('.module-grid.primary [data-module="canvas"]')
  await card.waitFor()
  for(const width of [1440,390]){
    await p.setViewportSize({width,height:844})
    const papers=[]
    for(const [theme,label] of [['light','浅色'],['dark','深色']]){
      await p.getByRole('button',{name:/^切换主题/}).click()
      await btn(p.getByRole('group',{name:'外观'}),label).click()
      await p.locator('html[data-theme="'+theme+'"]').waitFor()
      await p.mouse.move(0,0)
      const paint=await card.evaluate(el=>{
        const style=getComputedStyle(el)
        const rects=el.querySelectorAll('.workspace-art rect')
        // Resolve actual SVG paint to RGBA rather than comparing browser-specific
        // color-mix() serializations. The missing tint made both layers black.
        const c=document.createElement('canvas');c.width=c.height=1
        const ctx=c.getContext('2d')
        const pixel=value=>{
          ctx.clearRect(0,0,1,1);ctx.fillStyle='transparent';ctx.fillStyle=value
          ctx.fillRect(0,0,1,1);return [...ctx.getImageData(0,0,1,1).data]
        }
        return {back:pixel(getComputedStyle(rects[0]).fill),paper:pixel(getComputedStyle(rects[1]).fill),
          ink:pixel(getComputedStyle(rects[1]).stroke),background:style.backgroundImage,border:style.borderTopColor}
      })
      for(const color of [paint.back,paint.paper,paint.ink]){
        assert.equal(color[3],255)
        assert.ok(color.slice(0,3).some(v=>v>0),theme+' '+width+': artwork must not fall back to black')
      }
      assert.notDeepEqual(paint.back,paint.paper)
      assert.notDeepEqual(paint.paper,paint.ink)
      assert.notEqual(paint.background,'none')
      papers.push(paint.paper)
      await card.hover()
      const active=await card.evaluate(e=>getComputedStyle(e).borderTopColor)
      assert.notEqual(active,paint.border)
      await p.mouse.move(0,0)
      await card.focus();await card.press('Shift+Tab');await p.keyboard.press('Tab')
      assert.ok(await card.evaluate(e=>e.matches(':focus-visible')))
      assert.equal(await card.evaluate(e=>getComputedStyle(e).borderTopColor),active)
    }
    assert.notDeepEqual(papers[0],papers[1])
  }
  await card.press('Enter')
  await btn(p,'新建画布').first().waitFor()
})
