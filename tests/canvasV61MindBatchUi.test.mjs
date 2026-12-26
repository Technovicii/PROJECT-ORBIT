// Distinct from switching every shape on one node: explicitly select two
// related nodes on a narrow board and verify the remainder stays untouched.
import assert from 'node:assert/strict'
import test from 'node:test'
import {button,idleFrame,shot} from './canvasBrowserHelpers.mjs'
import {node} from './canvasElementHelpers.mjs'
import {dbRows,get,untilRows} from './canvasV4UiHelpers.mjs'
import {stylePage} from './canvasV61StyleUiHelpers.mjs'
const shape=n=>n.mindShape??null
test('320px 导图属性抽屉按明确勾选的目标批改外观，单步撤销且不改父子关系',{timeout:100000},async t=>{
 const {page:p,ids}=await stylePage(t,'mind',320),before=await dbRows(p)
 // Keyboard-focus the actual selected node, not a synthetic state setter.
 await node(p,ids.child).focus();await idleFrame(p);await button(p,'导图节点属性').click()
 const panel=p.getByRole('region',{name:'导图外观设置'})
 await panel.waitFor()
 const panelBox=await panel.boundingBox();assert.ok(panelBox.x>=0&&panelBox.x+panelBox.width<=321)
 const buttonLayout=await panel.getByRole('button',{name:'平行四边形',exact:true}).evaluate(e=>{
   const r=e.getBoundingClientRect(),caption=e.querySelector('span').getBoundingClientRect(),icon=e.querySelector('svg').getBoundingClientRect()
   return caption.top>=icon.bottom-1&&caption.left>=r.left-1&&caption.right<=r.right+1&&caption.bottom<=r.bottom+1
 })
 assert.ok(buttonLayout,'full narrow shape label below icon, not cut off beside it')
 assert.equal(await panel.getByRole('group',{name:'导图节点形状',exact:true}).getByRole('button').count(),15)
 await panel.getByRole('button',{name:/批量目标/}).click();await panel.getByRole('checkbox',{name:/实施记录/}).check()
 await panel.getByRole('button',{name:'菱形',exact:true}).click()
 const after=await untilRows(p,r=>[ids.child,ids.grand].every(id=>shape(get(r,id))==='diamond'),'two opt-in targets')
 await shot(p,'50-04b-mind-batch-320')
 assert.equal(shape(get(after,ids.root)),shape(get(before,ids.root)))
 for(const id of [ids.root,ids.child,ids.grand]){
   const a=get(before,id),b=get(after,id);assert.deepEqual([a.parentId,a.order,a.text,a.collapsed],[b.parentId,b.order,b.text,b.collapsed])
 }
 await button(p,'收起属性面板').click();await button(p,'撤销').click()
 await untilRows(p,r=>[ids.child,ids.grand].every(id=>shape(get(r,id))===shape(get(before,id))),'one step restored both')
 assert.equal((await dbRows(p)).edges.length,1)
})
