import assert from 'node:assert/strict'
import {test} from 'node:test'
import {inkPage} from './canvasInkUiHelpers.mjs'
import {button,surface,open,start,named,idleFrame} from './canvasBrowserHelpers.mjs'
import {clickWorld,quotaFault} from './canvasElementHelpers.mjs'
import {dbRows,untilRows,key,get} from './canvasV4UiHelpers.mjs'
test('新几何写入故障不留半行，重试只生成一个对象；另一标签删除后旧控制柄不能复活它',{timeout:145000},async t=>{
 const {page:p,tab,id}=await inkPage(t)
 await button(p,'几何绘制').click()
 await button(p.getByRole('group',{name:'几何子工具'}),'线段').click()
 const previous=(await dbRows(p)).boards[0].contentRevision
 await quotaFault(p,'nodes',true)
 await clickWorld(p,-169,12);await clickWorld(p,-20,12)
 await button(p,'重试保存').waitFor()
 const failed=await dbRows(p);assert.equal(failed.nodes.length,0);assert.equal(failed.boards[0].contentRevision,previous)
 await quotaFault(p,'nodes',false);await button(p,'重试保存').click()
 const r=await untilRows(p,r=>r.nodes.length===1,'geometry restored from pending change'),n=r.nodes[0]
 assert.equal(n.geometryKind,'segment');assert.equal(n.points.length,2)
 await button(p,'选择工具').click();await clickWorld(p,-84,12)
 const h=p.locator('[data-geo-point="1"]');await h.waitFor()
 const other=await tab({enterApp:false});await start(other);await open(other,id);await named(other).waitFor()
 if(await button(other,'关闭操作提示').isVisible())await button(other,'关闭操作提示').click()
 const q=await h.boundingBox(),x=q.x+q.width/2,y=q.y+q.height/2
 await p.mouse.move(x,y);await p.mouse.down()
 try{await p.mouse.move(x+15,y-28,{steps:5});await idleFrame(p)
  await clickWorld(other,-84,12);await key(other,'Delete')
  await untilRows(other,r=>!get(r,n.id),'competing delete committed')
 }finally{await p.mouse.up()}
 await idleFrame(p)
 assert.equal((await dbRows(p)).nodes.length,0)
 await p.reload();await surface(p).waitFor();assert.equal((await dbRows(p)).nodes.length,0)
})
