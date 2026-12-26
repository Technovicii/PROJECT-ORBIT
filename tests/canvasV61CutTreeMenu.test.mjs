import assert from 'node:assert/strict'
import test from 'node:test'
import {button,rect,idleFrame,shot} from './canvasBrowserHelpers.mjs'
import {node,quotaFault} from './canvasElementHelpers.mjs'
import {dbRows,untilRows} from './canvasV4UiHelpers.mjs'
import {stylePage} from './canvasV61StyleUiHelpers.mjs'
const menu=p=>p.getByRole('menu',{name:'画布快捷菜单',exact:true})
const item=(p,name)=>menu(p).getByRole('menuitem',{name,exact:true})
test('剪切整树含跨选区外连线先确认；取消零修改，确认后剪贴板可独立粘贴并重映射整树',{timeout:120000},async t=>{
 const {page:p,ids}=await stylePage(t,'mind'),before=await dbRows(p)
 const rightRoot=async()=>{const b=await node(p,ids.root).boundingBox();await p.mouse.click(b.x+b.width/2,b.y+b.height/2,{button:'right'});await menu(p).waitFor()}
 const prompt=p.getByRole('dialog',{name:'确认剪切选区',exact:true})
 await rightRoot();await item(p,'剪切').click();await prompt.waitFor()
 assert.match(await prompt.innerText(),/3 个导图节点/);assert.match(await prompt.innerText(),/1 条跨选区连线/)
 await button(prompt,'取消剪切').click();await idleFrame(p)
 const cancelled=await dbRows(p);assert.deepEqual(cancelled.nodes,before.nodes);assert.deepEqual(cancelled.edges,before.edges)
 await rightRoot();await item(p,'剪切').click();await prompt.waitFor();await button(prompt,'确认剪切').click()
 await untilRows(p,r=>!r.nodes.length&&!r.edges.length,'original tree and crossing edge removed')
 const area=await rect(p);await p.mouse.click(area.x+area.width*.6,area.y+area.height*.58,{button:'right'});await menu(p).waitFor()
 await shot(p,'50-09b-paste-tree-menu');await item(p,'粘贴到此处').click()
 const pasted=await untilRows(p,r=>r.nodes.length===3,'independent pasted tree'),byText=new Map(pasted.nodes.map(n=>[n.text,n]))
 for(const n of before.nodes){const c=byText.get(n.text);assert.ok(c&&c.id!==n.id)
   assert.equal(c.parentId,n.parentId===null?null:byText.get(before.nodes.find(p=>p.id===n.parentId).text).id)
   assert.equal(c.order,n.order);assert.equal(c.collapsed,n.collapsed)
 }
 assert.equal(pasted.edges.length,0,'the explicitly announced crossing relation must not rebind to a vanished object')
 await button(p,'撤销').click();await untilRows(p,r=>r.nodes.length===0,'undo paste');await button(p,'撤销').click()
 const restored=await untilRows(p,r=>r.nodes.length===3&&r.edges.length===1,'undo cut')
 assert.deepEqual(restored.nodes.map(n=>n.id).sort(),before.nodes.map(n=>n.id).sort());assert.equal(restored.edges[0].id,ids.edge)
})

test('故障注入：剪切删除失败保留原件和本地副本，明确放弃失败写入后可以粘贴',{timeout:115000},async t=>{
 const {page:p,ids}=await stylePage(t,'mind'),before=await dbRows(p)
 await quotaFault(p,'nodes',true)
 const b=await node(p,ids.root).boundingBox();await p.mouse.click(b.x+b.width/2,b.y+b.height/2,{button:'right'})
 await item(p,'剪切').click();const confirm=p.getByRole('dialog',{name:'确认剪切选区'});await confirm.waitFor();await button(confirm,'确认剪切').click()
 await button(p,'重试保存').waitFor();await p.getByText(/本次未移除原件，副本仍在当前画布剪贴板/).waitFor()
 const failed=await dbRows(p);assert.deepEqual(failed.nodes,before.nodes);assert.deepEqual(failed.edges,before.edges)
 await quotaFault(p,'nodes',false);await button(p,'撤销失败的操作').click();await idleFrame(p)
 const r=await rect(p);await p.mouse.click(r.x+r.width*.65,r.y+r.height*.67,{button:'right'});await item(p,'粘贴到此处').click()
 const both=await untilRows(p,q=>q.nodes.length===6,'captured copy independent after failed cut')
 assert.equal(both.edges.length,1);assert.ok(before.nodes.every(a=>both.nodes.some(b=>a.id===b.id)));assert.equal(new Set(both.nodes.map(n=>n.id)).size,6)
})
