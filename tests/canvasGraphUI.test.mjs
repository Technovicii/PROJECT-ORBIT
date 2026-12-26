// Offline production UI, entirely synthetic reference material and graph labels.
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {profile} from './browserProfile.mjs'
import {start,create,back,open,nav,surface,button,named,idleFrame,pose,samePose,near,shot,rect} from './canvasBrowserHelpers.mjs'
import {node,nodes,editor,tool,point,dragScreen,dragWorld,clickWorld,textAt,makeImages,select,menu,quotaFault} from './canvasElementHelpers.mjs'
import {getNode,getEdge,graphRows,waitGraph,graphSnapshot,stableRecord,normalizedGraph,edgePath,edgesVisible,anchor,endpoint,center,drawBetween,selectEdge,edgeLabel,mindMenu,mindText,keyAddMind} from './canvasGraphHelpers.mjs'
const shot35=(p,id)=>shot(p,'35-'+id)
const title=n=>n.text
async function rootAt(p,x,y,name){await button(p,'思维导图工具').click();await clickWorld(p,x,y);return mindText(p,name)}
async function deleteNode(p,id){await node(p,id).focus();await p.keyboard.press('Delete')}
async function assertEdgeEndpoint(p,id,side,expected,tolerance=2){
  const ends=await edgePath(p,id).evaluate(el=>{
    const m=el.getScreenCTM(),a=el.getPointAtLength(0),b=el.getPointAtLength(el.getTotalLength())
    return [a,b].map(v=>{const q=new DOMPoint(v.x,v.y).matrixTransform(m);return {x:q.x,y:q.y}})
  })
  const q=ends[side==='from'?0:1];near(q.x,expected.x,tolerance);near(q.y,expected.y,tolerance)
}
test('V2 四类对象与四侧连接点构成环；自由端点、取消、重连、三种路径、标签及删除级联一次撤销',{timeout:150000},async t=>{
  const {page:p}=await profile(t,1440,false);await p.setViewportSize({width:1440,height:900})
  await p.emulateMedia({colorScheme:'light',reducedMotion:'reduce'});await start(p);await create(p,'自由关系流程')
  if(await button(p,'关闭操作提示').isVisible())await button(p,'关闭操作提示').click()
  const text=await textAt(p,'文字','方案草拟',-410,-280,1),note=await textAt(p,'便签','评审意见',140,-280,2)
  await clickWorld(p,-370,290)
  await tool(p,'形状').click();await button(p,'菱形').click();await dragWorld(p,{x:-400,y:85},{x:-160,y:235})
  let g=await waitGraph(p,3,0),shape=g.nodes.find(n=>n.kind==='shape');assert.ok(shape)
  const picture=(await makeImages(p)).png;await p.locator('[data-canvas-image-input]').setInputFiles(picture)
  g=await waitGraph(p,4,0);let img=g.nodes.find(n=>n.kind==='image');assert.ok(img)
  await dragWorld(p,{x:img.x+img.width/2,y:img.y+img.height/2},{x:310,y:160});await named(p).waitFor()
  // Image may overlap; use actual DB coords, never infer from DOM ordering.
  img=await getNode(p,img.id)
  const combinations=[[text,'right',note,'left'],[note,'bottom',img,'top'],[img,'left',shape,'right'],[shape,'top',text,'bottom']]
  const ids=[]
  for(const [a,sideA,b,sideB] of combinations){
    await drawBetween(p,a.id,sideA,b.id,sideB,ids.length===0?async()=>{await p.locator('[data-canvas-snap-target]').waitFor();await shot35(p,'anchor-snap-preview')}:undefined);g=await waitGraph(p,4,ids.length+1)
    const e=g.edges.find(e=>!ids.includes(e.id));assert.ok(e)
    assert.deepEqual(e.from,{kind:'node',nodeId:a.id,anchor:sideA})
    assert.equal(e.to.kind,'node');assert.equal(e.to.nodeId,b.id)
    assert.ok([sideB,'auto'].includes(e.to.anchor))
    ids.push(e.id)
  }
  const e1=ids[0]
  await selectEdge(p,e1)
  const path=p.getByLabel('线型',{exact:true});await path.waitFor()
  const d0=await edgePath(p,e1).getAttribute('d')
  for(const value of ['elbow','curve','straight']){
    await path.selectOption(value);await named(p).waitFor();assert.equal((await getEdge(p,e1)).path,value)
    const d=await edgePath(p,e1).getAttribute('d');assert.ok(d&&d!==''&&!(d.includes('NaN')||d.includes('Infinity')))
    if(value!=='straight')assert.notEqual(d,d0)
  }
  await button(p,'更多连线样式').click();await p.getByLabel('箭头方向',{exact:true}).selectOption('both');await named(p).waitFor();assert.equal((await getEdge(p,e1)).arrow,'both')
  await p.getByLabel('虚线',{exact:true}).check();await named(p).waitFor();assert.equal((await getEdge(p,e1)).dash,true)
  await button(p,'关闭连线样式').click();await edgeLabel(p,e1,'评审 → 修改 <纯文本>');assert.equal((await getEdge(p,e1)).label,'评审 → 修改 <纯文本>')
  // The edge must attach to the text's right side and not slide during zoom/resize.
  let a=await getNode(p,text.id)
  await assertEdgeEndpoint(p,e1,'from',await point(p,a.x+a.width,a.y+a.height/2))
  await button(p,'放大').click();await idleFrame(p)
  await assertEdgeEndpoint(p,e1,'from',await point(p,a.x+a.width,a.y+a.height/2))
  await button(p,'隐藏侧边栏').click();await idleFrame(p)
  await p.getByRole('navigation',{name:'主导航'}).first().waitFor({state:'hidden'})
  await assertEdgeEndpoint(p,e1,'from',await point(p,a.x+a.width,a.y+a.height/2))
  await button(p,'恢复 100% 缩放').click();await named(p).waitFor()
  await selectEdge(p,e1);let end=await center(endpoint(p,e1,'to'))
  await dragScreen(p,end,await point(p,40,-320));await named(p).waitFor();assert.equal((await getEdge(p,e1)).to.kind,'point')
  await selectEdge(p,e1);end=await center(endpoint(p,e1,'to'));const b=await getNode(p,note.id)
  await dragScreen(p,end,await point(p,b.x,b.y+b.height/2));await named(p).waitFor();assert.equal((await getEdge(p,e1)).to.nodeId,b.id)
  // Free-edge preview then Esc must not write. Pointer out of board is not an app scroll.
  await button(p,'连线工具').click();const from=await point(p,-280,320),to=await point(p,-20,360)
  await p.mouse.move(from.x,from.y);await p.mouse.down();await p.mouse.move(to.x,to.y,{steps:6});await p.keyboard.press('Escape');await p.mouse.up()
  assert.equal((await graphRows(p)).edges.length,4)
  await button(p,'连线工具').click();await dragScreen(p,from,to);g=await waitGraph(p,4,5)
  const free=g.edges.find(e=>!ids.includes(e.id));assert.equal(free.from.kind,'point');assert.equal(free.to.kind,'point')
  await shot35(p,'free-connections')
  await button(p,'选择工具').click();await deleteNode(p,text.id);await waitGraph(p,3,3)
  await button(p,'撤销').click();g=await waitGraph(p,4,5)
  assert.equal(g.edges.length,5);assert.equal(g.edges.find(e=>e.id===e1).label,'评审 → 修改 <纯文本>')
  await selectEdge(p,free.id);await p.keyboard.press('Delete');await waitGraph(p,4,4)
  await button(p,'撤销').click();await waitGraph(p,4,5)
})

test('卡车导图：键盘三级分支、普通图像虚线关系、折叠刷新/恢复与根移动，其他素材/树不动',{timeout:150000},async t=>{
  const {page:p}=await profile(t,1440,false);await p.setViewportSize({width:1440,height:900})
  await p.emulateMedia({reducedMotion:'reduce',colorScheme:'light'});await start(p);await create(p,'卡车创意设计')
  if(await button(p,'关闭操作提示').isVisible())await button(p,'关闭操作提示').click()
  // Smaller visual reference on left side; the tree expands to the right.
  const f=(await makeImages(p)).png;await p.locator('[data-canvas-image-input]').setInputFiles(f)
  let g=await waitGraph(p,1,0),ref=g.nodes[0]
  const h=await node(p,ref.id).boundingBox();assert.ok(h)
  await dragWorld(p,{x:ref.x+ref.width/2,y:ref.y+ref.height/2},{x:-390,y:160});await named(p).waitFor();ref=await getNode(p,ref.id)
  const root=await rootAt(p,-380,-215,'卡车创意设计')
  const appearance=await keyAddMind(p,root.id,'Tab','外观')
  const drive=await keyAddMind(p,appearance.id,'Enter','动力')
  const battery=await keyAddMind(p,drive.id,'Tab','电池布局')
  const cooling=await keyAddMind(p,battery.id,'Tab','热管理')
  assert.equal(appearance.parentId,root.id);assert.equal(drive.parentId,root.id);assert.equal(battery.parentId,drive.id);assert.equal(cooling.parentId,battery.id)
  await button(p,'回到原点').click();const second=await rootAt(p,140,270,'第二棵独立导图')
  await button(p,'适应全部').click();await idleFrame(p)
  await drawBetween(p,ref.id,'right',appearance.id,'left');g=await waitGraph(p,7,1);const relation=g.edges[0]
  assert.equal(relation.from.nodeId,ref.id);assert.equal(relation.to.nodeId,appearance.id)
  await selectEdge(p,relation.id);await button(p,'更多连线样式').click();await p.getByLabel('虚线',{exact:true}).check();await named(p).waitFor()
  await button(p,'关闭连线样式').click();await edgeLabel(p,relation.id,'参考');const empty=await rect(p);await p.mouse.click(empty.x+empty.width*.93,empty.y+empty.height*.67);await idleFrame(p);await shot35(p,'mixed-mind-map')
  const original=await graphRows(p),old=(id)=>original.nodes.find(n=>n.id===id)
  // Drag root center; check all descendants moved by equal delta and other board materials preserved.
  let q=await getNode(p,root.id),c=await point(p,q.x+q.width/2,q.y+q.height/2)
  await button(p,'选择工具').click()
  await dragScreen(p,c,{x:c.x+64,y:c.y+32});await named(p).waitFor()
  const moved=await graphRows(p),now=(id)=>moved.nodes.find(n=>n.id===id),dx=now(root.id).x-old(root.id).x,dy=now(root.id).y-old(root.id).y
  assert.ok(Math.abs(dx)>10&&Math.abs(dy)>5)
  for(const n of [appearance,drive,battery,cooling]){near(now(n.id).x-old(n.id).x,dx,1);near(now(n.id).y-old(n.id).y,dy,1)}
  assert.deepEqual(stableRecord(now(ref.id)),stableRecord(old(ref.id)));assert.deepEqual(stableRecord(now(second.id)),stableRecord(old(second.id)))
  // Connect appearance to hidden descendant; ordinary line should hide with it and reappear.
  await button(p,'适应全部').click();await idleFrame(p);await drawBetween(p,appearance.id,'right',battery.id,'left')
  g=await waitGraph(p,7,2);const cross=g.edges.find(e=>e.id!==relation.id)
  await mindMenu(p,drive.id,'折叠分支');await named(p).waitFor()
  assert.equal((await getNode(p,drive.id)).collapsed,true)
  await node(p,battery.id).waitFor({state:'hidden'});await node(p,cooling.id).waitFor({state:'hidden'});await edgePath(p,cross.id).waitFor({state:'hidden'});await button(p,'展开 2 个隐藏后代').waitFor()
  assert.equal((await graphRows(p)).nodes.length,7);assert.equal((await graphRows(p)).edges.length,2)
  await shot35(p,'folded')
  const id=g.boards[0].id;await p.reload();await surface(p).waitFor({timeout:45000})
  await node(p,drive.id).waitFor();assert.equal((await getNode(p,drive.id)).collapsed,true);assert.equal(await node(p,battery.id).count(),0)
  await mindMenu(p,drive.id,'展开分支');await named(p).waitFor();await node(p,battery.id).waitFor();await edgePath(p,cross.id).waitFor()
  assert.equal((await graphRows(p)).boards[0].id,id)
})

test('同级重排、菜单改挂、禁止跨树及自/后代循环；删除上移和整枝删除均可一次撤销',{timeout:150000},async t=>{
  const {page:p}=await profile(t,1440,false);await p.setViewportSize({width:1440,height:900})
  await start(p);await create(p,'层级调整方案')
  const r=await rootAt(p,-380,-200,'结构根')
  const a=await keyAddMind(p,r.id,'Tab','分支甲'),b=await keyAddMind(p,a.id,'Enter','分支乙')
  const c=await keyAddMind(p,a.id,'Tab','甲下子节点'),d=await keyAddMind(p,c.id,'Tab','甲下孙节点')
  await button(p,'回到原点').click();const second=await rootAt(p,-300,260,'另一棵树')
  await button(p,'适应全部').click();await idleFrame(p)
  const beforeA=(await getNode(p,a.id)).order,beforeB=(await getNode(p,b.id)).order
  assert.ok(beforeA<beforeB)
  await mindMenu(p,b.id,'上移同级');await named(p).waitFor()
  assert.ok((await getNode(p,b.id)).order<(await getNode(p,a.id)).order)
  await button(p,'适应全部').click();await idleFrame(p)
  let cBox=await getNode(p,c.id),bBox=await getNode(p,b.id)
  const cPoint=await point(p,cBox.x+cBox.width/2,cBox.y+cBox.height/2)
  const bPoint=await point(p,bBox.x+bBox.width*.52,bBox.y+bBox.height*.5)
  // User-visible drag preview and atomic same-tree reparent.
  await button(p,'选择工具').click();await p.mouse.move(cPoint.x,cPoint.y);await p.mouse.down()
  await p.mouse.move(bPoint.x,bPoint.y,{steps:8});await idleFrame(p);await shot35(p,'reparent-drag-preview')
  await p.mouse.up();await named(p).waitFor();assert.equal((await getNode(p,c.id)).parentId,b.id)
  await button(p,'撤销').click();await named(p).waitFor();assert.equal((await getNode(p,c.id)).parentId,a.id)
  await mindMenu(p,c.id,'移动到…')
  const selector=p.getByLabel('移动目标',{exact:true});await selector.waitFor()
  // Neither descendants, self, nor a different tree are eligible move targets.
  const opts=await selector.locator('option').evaluateAll(items=>items.filter(x=>!x.disabled).map(x=>x.value))
  assert.ok(!opts.includes(c.id)&&!opts.includes(d.id)&&!opts.includes(second.id))
  await selector.selectOption(b.id)
  await button(p,'确认移动').click();await named(p).waitFor()
  assert.equal((await getNode(p,c.id)).parentId,b.id);assert.equal((await getNode(p,d.id)).parentId,c.id)
  await shot35(p,'reparented')
  await button(p,'适应全部').click()
  await drawBetween(p,a.id,'right',b.id,'left');await waitGraph(p,6,1)
  await mindMenu(p,b.id,'删除节点')
  const modal=p.getByRole('dialog');await modal.waitFor()
  const deletion=await graphSnapshot(p)
  await shot35(p,'delete-confirm')
  await modal.getByRole('button',{name:/^仅删除此节点，子节点上移/}).click();await waitGraph(p,5,0)
  assert.equal((await getNode(p,c.id)).parentId,r.id);assert.equal((await getNode(p,d.id)).parentId,c.id)
  await button(p,'撤销').click();await waitGraph(p,6,1);assert.deepEqual(await graphSnapshot(p),deletion)
  await mindMenu(p,b.id,'删除节点');await modal.waitFor()
  await modal.getByRole('button',{name:/^删除整个分支/}).click();await waitGraph(p,3,0)
  assert.ok(!(await getNode(p,b.id))&&!(await getNode(p,c.id))&&!(await getNode(p,d.id)))
  await button(p,'撤销').click();await waitGraph(p,6,1);assert.deepEqual(await graphSnapshot(p),deletion)
  // Root confirmation only has entire-tree deletion; cancel leaves everything.
  await mindMenu(p,r.id,'删除节点');await modal.waitFor()
  assert.equal(await modal.getByRole('button',{name:/^仅删除此节点，子节点上移/}).count(),0)
  await button(modal,'取消').click();assert.deepEqual(await graphSnapshot(p),deletion)
})

test('普通边事务失败及过期删除确认：同一命令不产生孤儿边；跨页不会覆盖最新树层级',{timeout:130000},async t=>{
  const {page:p,tab}=await profile(t,1440,false);await start(p);await create(p,'关系事务异常')
  if(await button(p,'关闭操作提示').isVisible())await button(p,'关闭操作提示').click()
  const root=await rootAt(p,-360,-160,'树根')
  const branch=await keyAddMind(p,root.id,'Tab','分支')
  const child=await keyAddMind(p,branch.id,'Tab','后代')
  await button(p,'适应全部').click();await drawBetween(p,root.id,'bottom',branch.id,'left')
  let state=await waitGraph(p,3,1);const board=state.boards[0].id
  const old=await graphSnapshot(p)
  await quotaFault(p,'edges',true)
  await mindMenu(p,branch.id,'删除节点');const dialog=p.getByRole('dialog');await dialog.waitFor()
  await dialog.getByRole('button',{name:/^删除整个分支/}).click()
  await button(p,'重试保存').waitFor()
  assert.deepEqual(await graphSnapshot(p),old)
  await shot35(p,'graph-retry')
  await quotaFault(p,'edges',false);await button(p,'重试保存').click();await waitGraph(p,1,0)
  await button(p,'撤销').click();await waitGraph(p,3,1);assert.deepEqual(await graphSnapshot(p),old)
  const q=await tab({enterApp:false});await start(q);await open(q,board);await button(q,'适应全部').click()
  await mindMenu(p,branch.id,'删除节点');await dialog.waitFor()
  // Second tab changes the branch after first tab's confirmation appeared.
  await node(q,child.id).focus();await q.keyboard.press('F2');await mindText(q,'另一标签页最新后代')
  const newer=await graphSnapshot(q)
  await dialog.getByRole('button',{name:/^删除整个分支/}).click()
  await p.getByText(/冲突|其他标签页|没有覆盖/).first().waitFor()
  assert.deepEqual(await graphSnapshot(q),newer)
  assert.equal((await getNode(q,child.id)).text,'另一标签页最新后代')
  await button(p,'重新加载画布').click();await named(p).waitFor()
  assert.deepEqual(await graphSnapshot(p),newer)
})

test('320px 深色键盘与触屏连线菜单、导图 ESC 退出正常 Tab、聚焦分支和适应全部',{timeout:120000},async t=>{
  const {page:p,context}=await profile(t,320,false);await p.setViewportSize({width:320,height:680})
  await p.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'});await start(p);await create(p,'窄屏混合导图')
  if(await button(p,'关闭操作提示').isVisible())await button(p,'关闭操作提示').click()
  const r=await rootAt(p,-90,-140,'主题')
  const a=await keyAddMind(p,r.id,'Tab','子项')
  await node(p,a.id).focus();await p.keyboard.press('Tab');await editor(p).waitFor()
  await editor(p).dispatchEvent('compositionstart',{data:'中文'})
  await editor(p).dispatchEvent('keydown',{key:'Enter',isComposing:true});assert.equal(await editor(p).isVisible(),true)
  await editor(p).dispatchEvent('compositionend',{data:'中文'});await editor(p).press('Escape')
  await editor(p).waitFor({state:'hidden'});assert.equal((await graphRows(p)).nodes.length,2)
  await button(p,'适应全部').click();await idleFrame(p)
  // Keyboard menu alternative to dragging anchors.
  await node(p,r.id).focus();await button(p,'更多操作').click()
  await button(p,'从当前项连接').click();const dest=p.getByLabel('连接目标',{exact:true})
  await dest.selectOption(a.id);await button(p,'完成连接').click();let g=await waitGraph(p,2,1)
  assert.equal(g.edges[0].from.nodeId,r.id);assert.equal(g.edges[0].to.nodeId,a.id)
  await mindMenu(p,a.id,'聚焦此分支');await idleFrame(p);await node(p,a.id).waitFor()
  await node(p,a.id).focus();await p.keyboard.press('Escape');await p.keyboard.press('Tab')
  assert.equal((await graphRows(p)).nodes.length,2,'Escape demotes the focused mind-node creation context')
  await button(p,'适应全部').click();await idleFrame(p)
  await node(p,r.id).focus();await button(p,'更多操作').click();await shot35(p,'narrow-menu')
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1&&document.documentElement.scrollHeight<=innerHeight+1))
  await button(p,'更多操作').click()
  await clickWorld(p,90,170)
  const cdp=await context.newCDPSession(p);await cdp.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:5})
  await p.waitForFunction(()=>matchMedia('(pointer:coarse)').matches)
  await button(p,'连线工具').click()
  // Tap two connection handles (same endpoint direction already exists, choose different direction).
  const aRec=await getNode(p,a.id),rRec=await getNode(p,r.id)
  await p.evaluate(()=>{window.qaGraphTouches=[];document.addEventListener('pointerdown',e=>{
    const anchor=e.target.closest?.('[data-canvas-anchor]'),node=e.target.closest?.('[data-canvas-node-id]')
    window.qaGraphTouches.push({x:e.clientX,y:e.clientY,port:anchor?.dataset.canvasAnchor,nodeId:node?.dataset.canvasNodeId,target:e.target.tagName})
  },{capture:true})})
  const tap=async q=>{await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:q.x,y:q.y}]});await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await idleFrame(p)}
  // At fit scale (~35%) the inner ports are only ~25 CSS px apart, less
  // than their 44px touch targets. The nearest intended port must win.
  await tap(await point(p,aRec.x,aRec.y+aRec.height/2))
  await tap(await point(p,rRec.x+rRec.width,rRec.y+rRec.height/2))
  t.diagnostic(JSON.stringify(await p.evaluate(()=>window.qaGraphTouches)))
  g=await waitGraph(p,2,2);const reverse=g.edges.find(e=>e.from.nodeId===a.id)
  assert.ok(reverse);assert.equal(reverse.to.nodeId,r.id)
  assert.equal(reverse.from.anchor,'left');assert.equal(reverse.to.anchor,'right')
  await cdp.detach()
})

test('长自由边两端均在屏外仍绘制；相同端点误重复拒绝，空白/取消不写入',{timeout:90000},async t=>{
  const {page:p}=await profile(t,1440,false);await p.setViewportSize({width:1440,height:900})
  await start(p);await create(p,'长线与裁剪')
  if(await button(p,'关闭操作提示').isVisible())await button(p,'关闭操作提示').click()
  await button(p,'连线工具').click();const a=await point(p,-410,0),b=await point(p,410,0)
  await dragScreen(p,a,b);const g=await waitGraph(p,0,1),edge=g.edges[0]
  assert.equal(edge.from.kind,'point');assert.equal(edge.to.kind,'point')
  const old=await graphSnapshot(p)
  await clickWorld(p,0,115);await endpoint(p,edge.id,'from').waitFor({state:'hidden'})
  await button(p,'连线工具').click();await dragScreen(p,a,b)
  // Validation can reject before a write or retain an explicit failed draft.
  await p.getByText(/重复|已存在.*连线/).first().waitFor()
  assert.deepEqual(await graphSnapshot(p),old)
  if(await button(p,'撤销失败的操作').isVisible())await button(p,'撤销失败的操作').click()
  await button(p,'选择工具').click()
  const zoom=button(p,'放大')
  await zoom.evaluate(async el=>{for(let i=0;i<32&&!el.disabled;i++){el.click();await new Promise(requestAnimationFrame)}})
  near((await pose(p)).scale,4,.001);await edgePath(p,edge.id).waitFor({state:'attached'})
  const data=await edgePath(p,edge.id).evaluate(el=>{
    const p=el.getPointAtLength(0),q=el.getPointAtLength(el.getTotalLength()),m=el.getScreenCTM()
    const a=new DOMPoint(p.x,p.y).matrixTransform(m),b=new DOMPoint(q.x,q.y).matrixTransform(m),r=document.querySelector('.canvas-surface').getBoundingClientRect()
    return {a:a.x,b:b.x,left:r.left,right:r.right}
  })
  assert.ok(data.a<data.left&&data.b>data.right,JSON.stringify(data));assert.equal((await graphRows(p)).edges.length,1)
})
