// Browser acceptance for board navigation, contextual actions and focus mode.
// Hidden and collapsed rows remain durable, untouched, in every navigation test.
import assert from 'node:assert/strict'
import test from 'node:test'
import {button,surface,rect,pose,idleFrame,shot} from './canvasBrowserHelpers.mjs'
import {clickWorld,point,node,editor,quotaFault} from './canvasElementHelpers.mjs'
import {dbRows,untilRows,get,toggle} from './canvasV4UiHelpers.mjs'
import {inkTool,draw,hideSettings} from './canvasInkUiHelpers.mjs'
import {navPage} from './canvasV61NavigateHelpers.mjs'
const exact=(p,role,name)=>p.getByRole(role,{name,exact:true}),rev=async p=>(await dbRows(p)).boards[0].contentRevision
const close=(v,s,delta=2)=>assert.ok(Math.hypot(v.cx-s.cx,v.cy-s.cy)<delta&&Math.abs(v.scale-s.scale)<.001,JSON.stringify({v,s,delta}))
async function right(p,x,y){const q=await point(p,x,y);await p.mouse.click(q.x,q.y,{button:'right'});await idleFrame(p)}
async function clip(p,l){
 const r=await l.boundingBox(),v=p.viewportSize();assert.ok(r&&r.x>=-1&&r.y>=-1&&r.x+r.width<=v.width+1&&r.y+r.height<=v.height+1,JSON.stringify({r,v}))
}
const menu=p=>exact(p,'menu','画布快捷菜单'),item=(p,name)=>exact(menu(p),'menuitem',name)
const searchBox=p=>p.getByRole('searchbox',{name:'搜索当前画布',exact:true}).or(p.getByRole('textbox',{name:'搜索当前画布',exact:true}))
async function searchPanel(p){const box=searchBox(p);if(!await box.isVisible())await button(p,'板内搜索').click();await box.waitFor();return box.locator('xpath=ancestor::*[@data-canvas-interactive][1]')}
const focusMode=p=>p.locator('.canvas-editor[data-focus-mode=true]')
async function exitBy(p){await button(p,'退出沉浸式全屏').click();await focusMode(p).waitFor({state:'hidden'})}

test('板内搜索：同名类型、上一条下一条、Enter、折叠祖先临时展开及隐藏状态；所有跳转不写内容历史',{timeout:115000},async t=>{
 const {page:p,ids}=await navPage(t),before=await dbRows(p),panel=await searchPanel(p),box=searchBox(p)
 await box.fill('检验基准');const match=key=>panel.getByRole('button',{name:new RegExp(key)})
 for(const k of ['普通文本','远处便签','折叠节点','隐藏图层','外部连线'])await match(k).first().waitFor()
 await box.focus();await box.press('ArrowDown');await box.press('Enter')
 // Results are still keyboard navigable after locating a match.
 await button(p,'下一条').click();await button(p,'上一条').click()
 await match('远处便签').first().dblclick();await idleFrame(p)
 const n=get(before,ids.far),cam=await pose(p);assert.ok(Math.hypot(cam.cx-(n.x+n.width/2),cam.cy-(n.y+n.height/2))<5,'far result centered')
 await match('折叠节点').first().dblclick();await node(p,ids.child).waitFor()
 assert.equal(get(await dbRows(p),ids.root).collapsed,true,'temporary expanded model must not be written')
 await shot(p,'50-08-search')
 await button(p,'关闭板内搜索').click();await node(p,ids.child).waitFor({state:'hidden'})
 const p2=await searchPanel(p);await searchBox(p).fill('检验基准');await p2.getByRole('button',{name:/隐藏图层/}).first().dblclick();await idleFrame(p)
 assert.equal(await node(p,ids.hidden).isVisible(),false);await button(p,'关闭板内搜索').click()
 const end=await dbRows(p);assert.deepEqual(end.nodes,before.nodes);assert.deepEqual(end.edges,before.edges);assert.equal(end.boards[0].contentRevision,before.boards[0].contentRevision)
})

test('小地图跨极远负坐标定位、拖动视框和返回；无内容改动且视口平移不重画简图',{timeout:85000},async t=>{
 const {page:p}=await navPage(t),original=await pose(p),before=await rev(p)
 await button(p,'小地图').click();const art=p.locator('[data-minimap-world]'),viewport=p.locator('[data-minimap-viewport]')
 await art.waitFor();await viewport.waitFor()
 const svg=p.getByRole('img',{name:'画布缩略导航，点击跳转或拖动视框',exact:true}),r=await svg.boundingBox();assert.ok(r&&r.width>24&&r.height>12)
 const artwork=await art.evaluate(e=>e.outerHTML)
 const moveStats=await art.evaluateHandle(el=>{const counts={world:0};new MutationObserver(records=>counts.world+=records.length).observe(el,{subtree:true,attributes:true,childList:true});return counts})
 await p.mouse.click(r.x+r.width*.18,r.y+r.height*.33);await idleFrame(p)
 const jumped=await pose(p);assert.ok(Math.hypot(jumped.cx-original.cx,jumped.cy-original.cy)>250)
 await button(p,'返回上次视角').click();await idleFrame(p);close(await pose(p),original)
 const b=await viewport.boundingBox();assert.ok(b);const x=b.x+b.width/2,y=b.y+b.height/2
 await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x+8,y-4,{steps:8});await p.mouse.up();await idleFrame(p)
 assert.ok(Math.hypot((await pose(p)).cx-original.cx,(await pose(p)).cy-original.cy)>20)
 assert.equal(await art.evaluate(e=>e.outerHTML),artwork);assert.equal((await moveStats.jsonValue()).world,0)
 assert.equal(await rev(p),before);await shot(p,'50-09-minimap');await button(p,'小地图').click();await art.waitFor({state:'hidden'})
})

test('右键保持多选、切换目标、空白位置粘贴生成新 ID；键盘菜单约束屏幕边界且文本编辑保留原生右键', {timeout:95000},async t=>{
 const {page:p,ids}=await navPage(t,'menu'),start=await dbRows(p)
 await clickWorld(p,-255,-100);await toggle(p,5,18);const board=p.locator('.canvas-editor')
 assert.equal(await board.getAttribute('data-canvas-selection-count'),'2');await right(p,-255,-100)
 await menu(p).waitFor();assert.equal(await board.getAttribute('data-canvas-selection-count'),'2');await item(p,'组合').waitFor()
 await p.keyboard.press('Escape');await menu(p).waitFor({state:'hidden'})
 await right(p,-230,139);await menu(p).waitFor();assert.equal(await board.getAttribute('data-canvas-selection-count'),'1')
 await item(p,'复制').click();await menu(p).waitFor({state:'hidden'});await p.getByText(/已复制到当前画布剪贴板/).first().waitFor()
 // Bottom/right blank: popover must fit both axes; anchor is not a toolbar.
 const s=await rect(p),x=s.x+s.width-7,y=s.y+s.height-96
 await p.mouse.click(x,y,{button:'right'});await menu(p).waitFor();await clip(p,menu(p));await item(p,'粘贴到此处').click()
 const posted=await untilRows(p,r=>r.nodes.length===start.nodes.length+1,'new node from context paste'),copy=posted.nodes.find(n=>!start.nodes.some(o=>o.id===n.id))
 assert.equal(copy.text,get(start,ids.third).text);assert.equal(copy.kind,'shape');assert.notEqual(copy.id,ids.third)
 await right(p,-225,4);await item(p,'新建文本').click();await editor(p).waitFor()
 await editor(p).click({button:'right'});assert.equal(await menu(p).isVisible(),false);await button(p,'取消正文').click()
 await surface(p).focus();await p.keyboard.press('Shift+F10');await menu(p).waitFor();await clip(p,menu(p))
 await p.keyboard.press('Escape');await menu(p).waitFor({state:'hidden'})
 assert.ok(await p.evaluate(()=>!!document.activeElement?.closest('.canvas-editor')),'focus returned to editor')
})

test('320px 移动入口可打开菜单，空板小地图有界不产生空数据', {timeout:65000},async t=>{
 const {page:p}=await navPage(t,'blank',320),r=await rev(p)
 await button(p,'画布更多').click();await menu(p).waitFor();await clip(p,menu(p))
 for(const name of ['新建文本','新建便签','适应全部'])await item(p,name).waitFor()
 await shot(p,'50-10-context-320');await p.keyboard.press('Escape');await menu(p).waitFor({state:'hidden'})
 await button(p,'小地图').click();const v=p.locator('[data-minimap-viewport]');await v.waitFor()
 const html=await v.evaluate(e=>e.outerHTML);assert.doesNotMatch(html,/NaN|Infinity/)
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));assert.equal(await rev(p),r);assert.equal((await dbRows(p)).nodes.length,0)
})

test('页面内专注：浏览器拒绝全屏仍可工作，先关菜单再退出，浮栏拖动/缩屏可找回；原面板、视图和侧栏偏好恢复',{timeout:115000},async t=>{
 const {page:p,ids}=await navPage(t,'menu')
 await p.evaluate(()=>Object.defineProperty(Element.prototype,'requestFullscreen',{configurable:true,value:async()=>{window.qaFocusRejected=true;throw new DOMException('disabled','NotAllowedError')}}))
 await clickWorld(p,-255,-100);await button(p,'对象属性').click()
 const original=await pose(p),before=await rev(p);await shot(p,'50-11-before-focus')
 await button(p,'沉浸式全屏').click();await focusMode(p).waitFor();await p.waitForFunction(()=>window.qaFocusRejected===true);assert.equal(await p.evaluate(()=>document.fullscreenElement),null)
 assert.equal(await p.getByRole('navigation',{name:'主导航'}).isVisible(),false);assert.equal(await button(p,'收起属性面板').isVisible(),false)
 const drag=button(p,'拖动浮动工具栏'),bar=p.locator('[data-focus-toolbar]');let handle=await drag.boundingBox();assert.ok(handle)
 await p.mouse.move(handle.x+handle.width/2,handle.y+handle.height/2);await p.mouse.down();await p.mouse.move(1300,720,{steps:12});await p.mouse.up()
 await clip(p,bar);await p.setViewportSize({width:650,height:560});await idleFrame(p);await clip(p,bar);await p.setViewportSize({width:1440,height:900});await idleFrame(p)
 await right(p,-170,170);await menu(p).waitFor();await p.keyboard.press('Escape');await menu(p).waitFor({state:'hidden'});assert.equal(await focusMode(p).isVisible(),true)
 await shot(p,'50-12-focus');await button(p,'退出沉浸式全屏').focus();await p.keyboard.press('Escape');await focusMode(p).waitFor({state:'hidden'})
 assert.equal(await p.getByRole('navigation',{name:'主导航'}).isVisible(),true)
 // Blank right-click intentionally clears selection; the board and sidebar must survive.
 close(await pose(p),original);assert.equal(await rev(p),before)
 await clickWorld(p,-255,-100);if(!await button(p,'收起属性面板').isVisible())await button(p,'对象属性').click()
 await button(p,'沉浸式全屏').click();await focusMode(p).waitFor();await exitBy(p)
 assert.equal(await button(p,'收起属性面板').isVisible(),true);assert.equal((await dbRows(p)).nodes.some(n=>n.id===ids.one),true)
 await button(p,'隐藏侧边栏').click();await button(p,'沉浸式全屏').click();await focusMode(p).waitFor();await exitBy(p);await button(p,'显示侧边栏').waitFor()
})

test('浏览器原生全屏系统退出后恢复；专注时保存错误仍可见、可重试，未确认笔迹不丢失',{timeout:115000},async t=>{
 const {page:p}=await navPage(t,'blank');const before=await rev(p)
 await button(p,'沉浸式全屏').click();await focusMode(p).waitFor()
 await p.waitForFunction(()=>document.fullscreenElement!==null,null,{timeout:12000});assert.equal(await p.evaluate(()=>!!document.fullscreenElement),true,'Chromium user activation actually entered native fullscreen')
 await p.evaluate(()=>document.exitFullscreen());await focusMode(p).waitFor({state:'hidden'});assert.equal(await rev(p),before)
 await button(p,'沉浸式全屏').click();await focusMode(p).waitFor()
 await quotaFault(p,'nodes',true);await inkTool(p);await hideSettings(p);await draw(p,[[-114,-38,.2],[-75,-21,.55],[-32,-41,.8]],{kind:'mouse'})
 const retry=button(p,'重试保存');await retry.waitFor();await clip(p,retry);assert.equal((await dbRows(p)).nodes.length,0)
 await quotaFault(p,'nodes',false);await retry.click();await untilRows(p,r=>r.nodes.some(n=>n.kind==='stroke'),'recover from focus mode')
 await exitBy(p);await p.reload();await surface(p).waitFor();assert.equal((await dbRows(p)).nodes.length,1)
})
