import test from 'node:test'
import assert from 'node:assert/strict'
import {navPage} from './canvasV61NavigateHelpers.mjs'
import {button,surface,pose,idleFrame,shot} from './canvasBrowserHelpers.mjs'
import {node} from './canvasElementHelpers.mjs'
import {dbRows,get} from './canvasV4UiHelpers.mjs'
const inside=(p,b)=>p.x>=b.x&&p.y>=b.y&&p.x<=b.x+b.width&&p.y<=b.y+b.height
test('320px 深色板内搜索：模拟 IME 忽略 Enter，临时展开只读且定位目标不被搜索面板遮挡；Esc 恢复原记录',{timeout:90000},async t=>{
 const {page:p,ids}=await navPage(t,'navigate',320),before=await dbRows(p),original=await pose(p)
 await surface(p).focus();await p.keyboard.press('Control+f')
 const search=p.getByRole('searchbox',{name:'搜索当前画布',exact:true}),panel=p.getByRole('search',{name:'板内搜索面板'})
 await search.waitFor();await search.fill('检验基准 · 折叠节点')
 const match=panel.getByRole('button',{name:/折叠节点/});await match.waitFor()
 await search.dispatchEvent('compositionstart',{data:'检'})
 await search.press('Enter');await idleFrame(p)
 assert.equal(await node(p,ids.child).isVisible(),false,'composing Enter does not locate')
 await search.dispatchEvent('compositionend',{data:'检验'})
 await search.press('Enter');await node(p,ids.child).waitFor()
 await idleFrame(p)
 const editor=p.locator('.canvas-editor'),pb=await panel.boundingBox(),target=await node(p,ids.child).boundingBox()
 assert.ok(pb&&target&&pb.x>=0&&pb.x+pb.width<=321)
 assert.equal(await editor.getAttribute('data-navigation-preview'),'true')
 assert.equal(await p.locator('.canvas-world').getAttribute('inert'),'')
 const center={x:target.x+target.width/2,y:target.y+target.height/2}
 assert.ok(!inside(center,pb),'located target centre must remain visible on narrow board: '+JSON.stringify({center,pb}))
 await shot(p,'50-14-search-320')
 await surface(p).focus();await p.keyboard.press('Delete');await idleFrame(p)
 assert.equal(get(await dbRows(p),ids.root).collapsed,true)
 await p.keyboard.press('Escape');await panel.waitFor({state:'hidden'});await node(p,ids.child).waitFor({state:'hidden'})
 const final=await dbRows(p);assert.deepEqual(final.nodes,before.nodes);assert.deepEqual(final.edges,before.edges);assert.equal(final.boards[0].contentRevision,before.boards[0].contentRevision)
 assert.ok(Math.hypot((await pose(p)).cx-original.cx,(await pose(p)).cy-original.cy)>100)
})
