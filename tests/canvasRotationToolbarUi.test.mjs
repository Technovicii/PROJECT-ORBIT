// Synthetic boards seeded through the regular Canvas service; all interactions under
// test use production controls and trusted browser pointer events, never forced clicks.
import assert from 'node:assert/strict'
import test from 'node:test'
import {profile} from './browserProfile.mjs'
import {fixturePage} from './reminderFixture.mjs'
import {attachService} from './canvasBoardManagementHelpers.mjs'
import {button,start,open,surface,named,pose,shot,idleFrame} from './canvasBrowserHelpers.mjs'
import {clickWorld,point} from './canvasElementHelpers.mjs'
import {dbRows,get,untilRows} from './canvasV4UiHelpers.mjs'

async function scene(t,{width=1440,scale=1,kind='shape',coarse=false,rotation=0,flip=false,huge=false,compound=false}={}){
  const {page:p,context}=await profile(t,width,false)
  await p.setViewportSize({width,height:width===320?720:900})
  await p.emulateMedia({colorScheme:width===320?'dark':'light',reducedMotion:'reduce'})
  if(coarse){
    const c=await context.newCDPSession(p)
    await c.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1})
    t.after(()=>c.detach().catch(()=>{}))
  }
  await fixturePage(p); await attachService(p)
  const data=await p.evaluate(async({scale,kind,rotation,flip,huge,compound})=>{
    const b=await ops.createBoard('旋转手柄 · 选区避让验收'), assets=[],changes=[]
    const w=(huge?1400:96)/scale,h=(huge?1200:72)/scale
    const a=ops.createNode(kind,b.id,{x:-w/2,y:-h/2,width:w,height:h},1)
    if(kind==='image'){
      const c=document.createElement('canvas');c.width=96;c.height=72;const g=c.getContext('2d')
      g.fillStyle='#d8ebe8';g.fillRect(0,0,96,72);g.fillStyle='#438d82';g.fillRect(12,24,52,22);g.fillRect(64,29,18,17)
      g.fillStyle='#414950';for(const x of [24,72]){g.beginPath();g.arc(x,48,6,0,Math.PI*2);g.fill()}
      const blob=await new Promise(r=>c.toBlob(r,'image/png'));a.assetId=crypto.randomUUID();a.alt='合成示意图'
      assets.push({id:a.assetId,boardId:b.id,width:96,height:72,mime:blob.type,bytes:blob.size,blob,preview:blob})
    }else{a.fill='#b9ddd4';a.stroke='#307d6f';a.text='A'}
    if(rotation)a.rotation=rotation;if(flip)a.flipX=true
    changes.push({before:null,after:a})
    if(compound){const n={...a,id:crypto.randomUUID(),revision:crypto.randomUUID(),x:a.x+160/scale,text:'B',z:2};changes.push({before:null,after:n})}
    const result=await ops.commitScene(b.id,b.revision,{changes,assets})
    await ops.persistView(b.id,{cx:0,cy:0,scale},ops.interactionNow(),result.board.lifecycle)
    return {id:b.id,nodes:changes.map(x=>x.after.id)}
  },{scale,kind,rotation,flip,huge,compound})
  await start(p);await open(p,data.id);await named(p).waitFor()
  if(await button(p,'关闭操作提示').isVisible())await button(p,'关闭操作提示').click()
  await idleFrame(p)
  if(coarse)assert.ok(await p.evaluate(()=>matchMedia('(pointer:coarse)').matches))
  assert.equal((await pose(p)).scale,scale)
  await clickWorld(p,0,0)
  await p.locator('[data-rotate]').waitFor()
  return {p,...data}
}
async function hitReport(p){
  return p.locator('[data-rotate]').evaluate(el=>{
    const h=el.getBoundingClientRect(),cx=h.x+h.width/2,cy=h.y+h.height/2
    const samples=[[0,0],[-.38,0],[.38,0],[0,-.38],[0,.38],[-.23,-.23],[.23,.23]].map(([x,y])=>{
      const stack=document.elementsFromPoint(cx+x*h.width,cy+y*h.height),target=stack[0]
      return {ok:el.contains(target),top:target?.getAttribute('aria-label')||target?.className?.toString()||target?.tagName}
    })
    const bars=[...document.querySelectorAll('.canvas-selection-bar,.canvas-batch-bar,.cp-batch')].filter(b=>b.getClientRects().length&&getComputedStyle(b).visibility!=='hidden').map(b=>{
      const r=b.getBoundingClientRect()
      return {x:r.x,y:r.y,w:r.width,h:r.height,gap:Math.max(r.left-h.right,h.left-r.right,r.top-h.bottom,h.top-r.bottom)}
    })
    return {x:cx,y:cy,w:h.width,h:h.height,samples,bars}
  })
}
async function readyHandle(p,{coarse=false}={}){
  await idleFrame(p)
  const r=await hitReport(p),info=JSON.stringify(r)
  assert.ok(r.bars.length>0,'selection actions are visible')
  assert.ok(r.samples.every(s=>s.ok),'handle intercepted: '+info)
  assert.ok(r.bars.every(b=>b.gap>=-.1),'bar touches handle interior: '+info)
  if(coarse)assert.ok(r.w>=44&&r.h>=44,'coarse target at least 44 CSS px: '+info)
  return r
}
async function dragAngle(p,center,degrees,{shift=false,cancel=false,mid}={}){
  const h=await readyHandle(p),dx=h.x-center.x,dy=h.y-center.y
  if(shift)await p.keyboard.down('Shift')
  await p.mouse.move(h.x,h.y);await p.mouse.down()
  try{
    for(let i=1;i<=12;i++){
      const a=degrees*i/12*Math.PI/180
      await p.mouse.move(center.x+dx*Math.cos(a)-dy*Math.sin(a),center.y+dx*Math.sin(a)+dy*Math.cos(a))
      if(process.env.ORBIT_66_RECORD)await p.waitForTimeout(60)
    }
    await idleFrame(p)
    if(mid)await mid()
    if(cancel)await p.keyboard.press('Escape')
  }finally{await p.mouse.up();if(shift)await p.keyboard.up('Shift')}
  await idleFrame(p)
}
const close=(a,b)=>Math.abs((a??0)-b)<1.5

test('选区操作栏可见：合成矩形中心与边缘均可命中；拖动45°后直接打开对象属性，未移动/缩放/复制对象',{timeout:100000},async t=>{
  const {p,nodes:[id]}=await scene(t,{coarse:true})
  // Under coarse input the original 44px toolbar buttons cover the rotation target.
  await shot(p,'66-01-selected')
  const before=get(await dbRows(p),id),v=await pose(p)
  await readyHandle(p,{coarse:true})
  await dragAngle(p,await point(p,0,0),45,{mid:async()=>{
    assert.equal((await dbRows(p)).nodes[0].rotation,undefined,'no premature commit')
    assert.match(await p.locator('.cp-readout').innerText(),/°/)
  }})
  await button(p,'对象属性').click()
  const angle=p.getByRole('spinbutton',{name:'旋转角度',exact:true});await angle.waitFor()
  assert.ok(close(Number(await angle.inputValue()),45))
  const rows=await untilRows(p,r=>close(get(r,id)?.rotation,45),'45° persisted')
  assert.equal(rows.nodes.length,1)
  for(const k of ['x','y','width','height'])assert.ok(Math.abs(get(rows,id)[k]-before[k])<.01,'unchanged '+k)
  assert.deepEqual(await pose(p),v)
  await shot(p,'66-02-rotated-properties')
  await p.reload();await surface(p).waitFor();assert.ok(close(get(await dbRows(p),id).rotation,45))
})

test('已旋转并翻转的图片：Esc 取消，Shift 吸附，撤销重做，刷新保留角度',{timeout:100000},async t=>{
  const {p,nodes:[id]}=await scene(t,{kind:'image',width:900,rotation:17,flip:true})
  const center=await point(p,0,0),v=await pose(p),before=get(await dbRows(p),id)
  await dragAngle(p,center,33,{cancel:true})
  assert.deepEqual(get(await dbRows(p),id),before)
  await dragAngle(p,center,41,{shift:true})
  await untilRows(p,r=>close(get(r,id)?.rotation,62),'17° + snapped 45°')
  await button(p,'对象属性').click();await button(p,'收起属性面板').click()
  await button(p,'撤销').click();await untilRows(p,r=>close(get(r,id)?.rotation,17),'undo rotation')
  await button(p,'重做').click();await untilRows(p,r=>close(get(r,id)?.rotation,62),'redo rotation')
  assert.deepEqual(await pose(p),v)
  await p.reload();await surface(p).waitFor()
  const n=get(await dbRows(p),id);assert.ok(n.flipX&&close(n.rotation,62));assert.equal(n.assetId,before.assetId)
})

test('多选和单层编组：实际拖动绕共同中心旋转，不分离成员或改写成副本',{timeout:100000},async t=>{
 const {p,nodes}=await scene(t,{compound:true,width:899})
 await surface(p).focus();await p.keyboard.press('Control+a');await p.locator('.canvas-batch-bar').waitFor()
 const center=await point(p,80,0)
 await dragAngle(p,center,45,{shift:true})
 await untilRows(p,r=>r.nodes.every(n=>close(n.rotation,45)),'multi-rotate')
 await surface(p).focus();await p.keyboard.press('Control+g')
 await untilRows(p,r=>r.groups.length===1,'group created')
 await dragAngle(p,center,-45,{shift:true})
 const rows=await untilRows(p,r=>r.nodes.every(n=>close(n.rotation,0)),'group rotate')
 assert.deepEqual(rows.nodes.map(n=>n.id).sort(),nodes.slice().sort())
 assert.ok(rows.nodes.every(n=>n.groupId===rows.groups[0].id))
})
for(const [width,scale,huge] of [[320,.1,false],[320,4,true],[1440,4,true]]){
 test(width+'px / '+scale*100+'% / '+(huge?'超大选区':'中央选区')+'：手柄可直接操作且属性入口可达',{timeout:100000},async t=>{
  const {p,nodes:[id]}=await scene(t,{width,scale,huge})
  await readyHandle(p)
  // Use a short angle for an oversized board so the physical drag stays in the viewport.
  const center=await point(p,0,0),h=await hitReport(p)
  const r=await surface(p).boundingBox()
  const angle=[20,-20].find(k=>{const a=k*Math.PI/180,dx=h.x-center.x,dy=h.y-center.y,x=center.x+dx*Math.cos(a)-dy*Math.sin(a),y=center.y+dy*Math.cos(a)+dx*Math.sin(a);return x>r.x+1&&x<r.x+r.width-1&&y>r.y+1&&y<r.y+r.height-1})
  assert.notEqual(angle,undefined,'one drag endpoint fits the viewport')
  await dragAngle(p,center,angle);await untilRows(p,r=>close(get(r,id)?.rotation,angle),'rotated, not panned')
  await button(p,'对象属性').click();await button(p,'收起属性面板').waitFor()
 })
}
