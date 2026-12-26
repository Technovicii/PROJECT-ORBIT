import test from 'node:test'
import assert from 'node:assert/strict'
import { createNode } from '../src/canvas/nodes.ts'
import { createEdge } from '../src/canvas/edges.ts'
import { edgeGeometry, edgeHit, edgeVisible, hitEdge, nearestPort, resolveEndpoint, snapEndpoint, validEdgePlacement } from '../src/canvas/edgeGeometry.ts'
import { nodePorts } from '../src/canvas/nodeGeometry.ts'
const board='test', n=(kind,id,x,y,other={})=>({...createNode(kind,board,{x,y,width:100,height:60}),id,...other})
const bound=(nodeId,anchor)=>({kind:'node',nodeId,anchor})
const free=(x,y)=>({kind:'point',x,y})
const near=(a,b,e=1e-8)=>assert.ok(Math.abs(a-b)<=e,`${a} != ${b}`)
const same=(a,b)=>{near(a.x,b.x);near(a.y,b.y)}
const edge=(from,to,path='straight')=>({...createEdge(board,from,to),path})
test('V2/V3 所有节点四侧固定锚点随位置/尺寸改变，椭圆菱形位于真实边界',()=>{
  for(const kind of ['text','note','image','shape','mind']){
    for(const shape of ['rectangle','ellipse','diamond']){
      const first=n(kind,'a',-200,-60,{shape}),last=n('note','b',150,80)
      for(const side of ['top','right','bottom','left']){
        const link=edge(bound('a',side),bound('b','left'))
        const g=edgeGeometry(link,[first,last])
        same(g.from,nodePorts(first)[side]);same(g.to,nodePorts(last).left)
        const revised={...first,x:-320,height:100}
        same(edgeGeometry(link,[revised,last]).from,nodePorts(revised)[side])
      }
    }
  }
})
test('自动锚点切换滞后、固定锚点不被覆盖，吸附 12/18 CSS px 可释放',()=>{
  const a=n('shape','a',-50,-30,{shape:'diamond'})
  const map=new Map([['a',a]])
  assert.equal(resolveEndpoint(bound('a','auto'),{x:100,y:105},map,1,'right').side,'right')
  assert.equal(resolveEndpoint(bound('a','auto'),{x:100,y:130},map,1,'right').side,'bottom')
  assert.equal(resolveEndpoint(bound('a','left'),{x:100,y:130},map,1,'right').side,'left')
  for(const s of [0.1,1,4]){
    const t=nodePorts(a).right
    assert.deepEqual(snapEndpoint([a],{x:t.x+11/s,y:t.y},s).endpoint,bound('a','right'))
    assert.deepEqual(snapEndpoint([a],{x:t.x+17/s,y:t.y},s,false,bound('a','right')).endpoint,bound('a','right'))
    assert.equal(snapEndpoint([a],{x:t.x+19/s,y:t.y},s,false,bound('a','right')).endpoint.kind,'point')
  }
})
test('三类路径：负坐标、正交、端点自身不穿透、曲线切线和中点',()=>{
  const a=n('note','a',-300,-100),b=n('note','b',170,130)
  const straight=edgeGeometry(edge(bound('a','right'),bound('b','left')),[a,b])
  same(straight.from,nodePorts(a).right);same(straight.to,nodePorts(b).left)
  same(straight.label,{x:(straight.from.x+straight.to.x)/2,y:(straight.from.y+straight.to.y)/2})
  const elbow=edgeGeometry(edge(bound('a','left'),bound('b','right'),'elbow'),[a,b])
  assert.ok(elbow.points.length>=4)
  for(let i=1;i<elbow.points.length;i++)assert.ok(elbow.points[i].x===elbow.points[i-1].x||elbow.points[i].y===elbow.points[i-1].y)
  same(elbow.startTangent,{x:-1,y:0});same(elbow.endTangent,{x:-1,y:0})
  for(let i=1;i<elbow.points.length;i++){
    const p=elbow.points[i-1],q=elbow.points[i]
    for(const node of [a,b])for(let t=.05;t<1;t+=.1){
      const x=p.x+(q.x-p.x)*t,y=p.y+(q.y-p.y)*t
      assert.ok(!(x>node.x&&x<node.x+node.width&&y>node.y&&y<node.y+node.height))
    }
  }
  const curve=edgeGeometry(edge(bound('a','top'),bound('b','bottom'),'curve'),[a,b])
  assert.match(curve.d,/ C /);same(curve.startTangent,{x:0,y:-1});same(curve.endTangent,{x:0,y:-1})
  assert.ok(curve.points.length>=13);assert.ok(edgeHit(curve,curve.label,2))
})
test('长线穿越视口、细线不同倍率命中；两个端点在屏外也不丢失',()=>{
  const link=edge(free(-5000,-20),free(5000,-20))
  const g=edgeGeometry(link,[])
  assert.ok(edgeVisible(g,{left:-200,right:200,top:-150,bottom:150}))
  assert.ok(!edgeVisible(g,{left:-200,right:200,top:100,bottom:150}))
  assert.ok(edgeHit(g,{x:0,y:-15},5))
  for(const scale of [0.1,1,4]){
    assert.equal(hitEdge([link],[],{x:0,y:-20+5/scale},scale).id,link.id)
    assert.equal(hitEdge([link],[],{x:0,y:-20+30/scale},scale),null)
  }
})
test('自连、重合、近距和缺失引用不产生非法路径；极近但非零端点仍合法',()=>{
  const a=n('note','a',0,0),b=n('note','b',100,0)
  assert.equal(validEdgePlacement(bound('a','right'),bound('a','left'),[a]),false)
  assert.equal(validEdgePlacement(bound('a','right'),bound('b','left'),[a,b]),false)
  assert.equal(validEdgePlacement(bound('a','right'),free(100,30),[a]),false)
  assert.equal(validEdgePlacement(free(-1,-1),free(-0.9999,-1),[],.1),true)
  assert.equal(edgeGeometry(edge(bound('missing','auto'),free(1,1)),[a]),null)
  for(const path of ['straight','elbow','curve']){
    const degenerate=edgeGeometry(edge(bound('a','right'),bound('b','left'),path),[a,b])
    assert.doesNotMatch(degenerate.d,/NaN|Infinity/)
    assert.ok(Number.isFinite(degenerate.label.x)&&Number.isFinite(degenerate.label.y))
  }
})

test('35% 窄屏相距25.2px的双端口：按实际中心确定 44px 热区，不被错误 DOM 顺序或上次吸附遮挡',()=>{
  const left=n('mind','root',-90,-140,{width:190,height:58,z:1})
  const right=n('mind','child',172,-141.5,{width:190,height:61,z:20})
  const nodes=[left,right],p=nodePorts(left).right,q=nodePorts(right).left,scale=.35
  near(Math.abs(p.x-q.x)*scale,25.2)
  for(const order of [nodes,[...nodes].reverse()]){
    assert.deepEqual(nearestPort(order,p,scale,31).endpoint,bound('root','right'))
    assert.deepEqual(nearestPort(order,q,scale,31).endpoint,bound('child','left'))
    assert.deepEqual(snapEndpoint(order,p,scale,true,bound('child','left')).endpoint,bound('root','right'))
    assert.deepEqual(snapEndpoint(order,q,scale,true,bound('root','right')).endpoint,bound('child','left'))
  }
})
