// Cross-module smoke test against the combined production build, using synthetic records only.
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {mkdir} from 'node:fs/promises'
import {join} from 'node:path'
import {profile,origin} from './browserProfile.mjs'
const button=(p,n)=>p.getByRole('button',{name:n,exact:true})
const field=(p,n)=>p.getByLabel(n,{exact:true})
const nav=(p,n)=>button(p.locator('#desktop-sidebar'),n)
async function shot(p,n){const dir=process.env.ORBIT_JOINT_SCREENSHOTS;if(!dir)return;await mkdir(dir,{recursive:true});await p.evaluate(()=>document.fonts.ready);await p.screenshot({path:join(dir,n+'.jpg'),type:'jpeg',quality:85,animations:'disabled'})}
const within=(p,id)=>p.locator('.module-card[data-module='+id+']')
const marker='ORBIT_PRIVATE_FIXTURE_联合测试草稿'; const title='合成学习资源导航'
test('#53/#54 集成真实工作台入口、工具草稿确认、持久书签、侧栏及模块分库',async t=>{
 const {page:p}=await profile(t,1440,false);p.setDefaultTimeout(30000);await p.emulateMedia({colorScheme:'light',reducedMotion:'reduce'});await p.goto(origin)
 await within(p,'bookmarks').waitFor({timeout:45000});assert.equal(await within(p,'assets').count(),0);for(const id of ['knowledge','tasks','canvas','laboratory','intelligence'])await within(p,id).waitFor()
 await shot(p,'53-54-combined-dashboard-light')
 await within(p,'laboratory').click();await button(p,'JSON').click();await field(p,'JSON 原文').fill(JSON.stringify({note:marker}));await button(p,'格式化').click();assert.match(await field(p,'JSON 输出').inputValue(),/联合测试草稿/)
 p.once('dialog',d=>d.dismiss());await nav(p,'Bookmarks 网络收藏中心').click();assert.match(await field(p,'JSON 原文').inputValue(),/联合测试草稿/)
 p.once('dialog',d=>d.accept());await nav(p,'Bookmarks 网络收藏中心').click();await button(p,'添加收藏').click();const editor=p.getByRole('dialog',{name:'添加收藏',exact:true});await field(editor,'网址').fill('https://synthetic.example.org/study');await field(editor,'标题').fill(title);await button(editor,'保存收藏').click();await editor.waitFor({state:'hidden'});await p.getByRole('link',{name:title,exact:true}).waitFor()
 await shot(p,'53-54-combined-bookmarks-light');await nav(p,'Laboratory 工具实验室').click();await button(p,'JSON').click();assert.equal(await field(p,'JSON 原文').inputValue(),'');await field(p,'JSON 原文').fill('{"n":9007199254740993}');await button(p,'格式化').click();assert.match(await field(p,'JSON 输出').inputValue(),/9007199254740993/);await shot(p,'53-54-combined-laboratory-light')
 p.once('dialog',d=>d.accept());await nav(p,'Bookmarks 网络收藏中心').click();await p.getByRole('link',{name:title,exact:true}).waitFor();await button(p,'隐藏侧边栏').click();await p.getByRole('link',{name:title,exact:true}).waitFor();await button(p,'显示侧边栏').click()
 await p.reload();await within(p,'bookmarks').click();await p.getByRole('link',{name:title,exact:true}).waitFor()
 assert.ok(await p.evaluate(({marker})=>!JSON.stringify([Object.entries(localStorage),Object.entries(sessionStorage),location.href]).includes(marker),{marker}));const db=await p.evaluate(async()=>await indexedDB.databases());assert.ok(db.some(d=>d.name==='orbit.bookmarks'&&d.version===10));assert.ok(!db.some(d=>/laboratory/.test(d.name||'')));
 await p.setViewportSize({width:320,height:720});await p.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'});await shot(p,'53-54-combined-bookmarks-narrow');await button(p,'打开导航').click();const drawer=p.getByRole('dialog',{name:'移动导航'});await button(drawer,'Laboratory 工具实验室').click();await button(p,'科学计算器').click();await field(p,'表达式').fill('2+3×4');await field(p,'表达式').press('Enter');await p.locator('output').filter({hasText:'14'}).waitFor();assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await shot(p,'53-54-combined-laboratory-narrow')
})
