import test from 'node:test'
import assert from 'node:assert/strict'
import { createNode, checkedNode, maxNodeCoordinate, maxNodeSize, minNodeSize } from '../src/canvas/nodes.ts'
import { bounds, createBox, moveBox, resizeBox, nodeHit, hitNode, nodePorts, visibleNodes } from '../src/canvas/nodeGeometry.ts'
const box = {x:-180,y:50,width:300,height:180}
const mk=(kind,p={})=>({...createNode(kind,'board',box),...p})
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} != ${b}`)
test('默认创建/反向拖动/Shift 方形与尺寸边界遵循统一世界坐标',()=>{
  assert.deepEqual(createBox('note',{x:-12,y:30},{x:0,y:0},false),{x:-12,y:30,width:240,height:180})
  assert.deepEqual(createBox('rectangle',{x:50,y:10},{x:-60,y:-40},true),{x:-60,y:-40,width:110,height:50})
  assert.deepEqual(createBox('ellipse',{x:50,y:10},{x:-60,y:-40},true,true),{x:-60,y:-100,width:110,height:110})
  assert.deepEqual(createBox('diamond',{x:-5,y:-7},{x:-8,y:-9},true),{x:-29,y:-31,width:minNodeSize,height:minNodeSize})
  const huge=createBox('rectangle',{x:1e9,y:-1e9},{x:2e9,y:2e9},true)
  assert.deepEqual(huge,{x:maxNodeCoordinate,y:-maxNodeCoordinate,width:maxNodeSize,height:maxNodeSize})
  assert.equal(createBox('text',{x:12,y:32},{x:212,y:832},true).height,48)
})
test('缩放固定反侧边缘、禁止翻转，文字只调整宽度，图片始终等比',()=>{
  const n=mk('note')
  const min=resizeBox(n,'tl',{x:999,y:999})
  assert.equal(min.width,minNodeSize);assert.equal(min.height,minNodeSize)
  near(min.x+min.width,n.x+n.width);near(min.y+min.height,n.y+n.height)
  const text=mk('text'), t=resizeBox(text,'tl',{x:-70,y:120})
  near(t.width,370);near(t.height,text.height);near(t.y,text.y)
  for(const [width,height] of [[300,180],[32000,.12],[1,2]]) {
    const img=mk('image',{assetId:'asset',width,height})
    for(const h of ['tl','tr','bl','br','ml','mr','tm','bm']) for(const delta of [{x:1e8,y:-1e8},{x:130,y:-15},{x:-1e4,y:1e4}]){
      const next=resizeBox(img,h,delta)
      assert.doesNotThrow(()=>checkedNode({...img,...next},'board'))
      near(next.width/width,next.height/height)
    }
  }
  const translated=moveBox(n,{x:-5e9,y:3e9});assert.equal(translated.x,-maxNodeCoordinate);assert.equal(translated.y,maxNodeCoordinate)
})
test('透明矩形内部命中下方对象、边框优先；同屏容忍与最上层一致',()=>{
  const bottom=mk('note',{id:'a',z:1}),frame=mk('shape',{id:'b',z:2,fill:'transparent',strokeWidth:2})
  assert.equal(hitNode([frame,bottom],{x:-30,y:140},1).id,'a')
  for(const scale of [.1,1,4]){
    const p={x:frame.x+frame.width/2,y:frame.y-1-3/scale}
    assert.equal(hitNode([frame,bottom],p,scale).id,'b')
  }
  const filled={...frame,fill:'#cccccc'}, sameZ={...bottom,id:'z',z:filled.z}
  assert.equal(hitNode([sameZ,filled],{x:-30,y:140},1).id,'z')
  assert.equal(hitNode([{...frame,stroke:'transparent'}],{x:frame.x,y:frame.y},1),null)
})
test('菱形、椭圆按实际轮廓命中，并保留连接点几何',()=>{
  const d=mk('shape',{shape:'diamond',fill:'#ffffff',strokeWidth:0}), e={...d,shape:'ellipse'}
  assert.equal(nodeHit(d,{x:d.x+5,y:d.y+5}),false)
  assert.equal(nodeHit(e,{x:e.x+5,y:e.y+5}),false)
  assert.equal(nodeHit(d,{x:d.x+d.width/2,y:d.y+d.height/2}),true)
  const large={...e,width:50000,height:20000,fill:'transparent',strokeWidth:2}
  const a=.32319, px=large.x+large.width/2*(1+Math.cos(a)),py=large.y+large.height/2*(1+Math.sin(a))
  assert.equal(nodeHit(large,{x:px,y:py},.25),true)
  assert.equal(nodeHit(large,{x:large.x+large.width/2,y:large.y+large.height/2},.25),false)
  assert.deepEqual(nodePorts(d),{top:{x:-30,y:50},right:{x:120,y:140},bottom:{x:-30,y:230},left:{x:-180,y:140}})
})
test('视区外节点剔除但保留拖动与编辑对象，按照稳定 z 序返回',()=>{
  const nearNode=mk('text',{id:'in',z:3}),buffer=mk('note',{id:'buffer',x:350,z:2})
  const far=mk('text',{id:'out',x:5000,z:1}),keep=mk('text',{id:'edit',x:-5500,z:0})
  const b=bounds(box)
  assert.deepEqual(visibleNodes([far,nearNode,keep,buffer],b,['edit']).map(n=>n.id),['edit','buffer','in'])
  assert.deepEqual(visibleNodes([far,keep],null,['out']).map(n=>n.id),['out'])
})
