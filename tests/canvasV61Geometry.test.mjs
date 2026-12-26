// Units are canvas-world units. Expected values are derived from analytic
// geometry, not by round-tripping the same render/hit implementation.
import assert from 'node:assert/strict'
import test from 'node:test'
import { createGeometry, geometryPolyline, geometryControlPoints, editGeometryPoint } from '../src/canvas/preciseGeometry.ts'
import { bounds, nodeHit, visibleNodes, nodePorts } from '../src/canvas/nodeGeometry.ts'
import { checkedNode, cloneCanvasNode, nodeEqual, createNode } from '../src/canvas/nodes.ts'
import { buildSelectionIndex, marqueeSelection, selectionBounds } from '../src/canvas/selectionGeometry.ts'
import { edgeGeometry } from '../src/canvas/edgeGeometry.ts'
const p=(x,y)=>({x,y}),box=(left,top,right,bottom)=>({left,top,right,bottom})
const near=(a,b,delta=1e-6)=>assert.ok(Number.isFinite(a)&&Math.abs(a-b)<=delta,`${a} vs ${b} (±${delta})`)
const closePoint=(a,b,e)=>{assert.ok(a&&b,'point exists');near(a.x,b.x,e);near(a.y,b.y,e)}
const pair=(kind,a,b)=>createGeometry(kind,[a,b],'stage-one',1)
const vclip=box(-200,-150,200,150)
const lineDistance=(q,a,b)=>{
  const dx=b.x-a.x,dy=b.y-a.y,s=dx*dx+dy*dy
  const t=s?Math.max(0,Math.min(1,((q.x-a.x)*dx+(q.y-a.y)*dy)/s)):0
  return Math.hypot(q.x-a.x-t*dx,q.y-a.y-t*dy)
}
const polyDistance=(q,path)=>path.slice(1).reduce((min,b,i)=>Math.min(min,lineDistance(q,path[i],b)),Infinity)
const boxAt=(q,r=.125)=>box(q.x-r,q.y-r,q.x+r,q.y+r)

test('有限/无限直线及单向射线：只保存控制点，异地视窗、选择及框选保持延伸语义',()=>{
  const a=p(-150,-60),b=p(-110,-40),distant=p(9000,4515),clip=box(8980,4505,9020,4525)
  for(const kind of ['line','ray','segment']){
    const n=pair(kind,a,b),index=buildSelectionIndex([n],[])
    assert.equal(n.kind,'geometry');checkedNode(n,n.boardId)
    const logical=selectionBounds(index,[`node:${n.id}`])
    assert.ok(logical.left>=-160&&logical.right<=-100&&logical.top>=-70&&logical.bottom<=-30,'no giant simulated line')
    if(kind==='segment'){
      assert.ok(!nodeHit(n,distant));assert.deepEqual(marqueeSelection(index,clip).keys,[])
    }else{
      const path=geometryPolyline(n,clip)
      assert.equal(path.length,2);closePoint(path[0],p(8980,4505));closePoint(path[1],p(9020,4525))
      assert.equal(nodeHit(n,distant),true);assert.equal(nodeHit(n,p(distant.x,distant.y+16)),false)
      assert.deepEqual(marqueeSelection(index,boxAt(distant)).keys,[`node:${n.id}`])
      assert.equal(visibleNodes([n],clip,[],0).length,1)
    }
    assert.equal(nodeHit(n,p(-2150,-1060)),kind==='line','ray must not extend behind origin')
    assert.equal(nodeHit(n,p(-130,-50)),true)
  }
})

test('与坐标轴平行的射线、逆向直线、裁剪矩形背后的射线以及线和视窗无交',()=>{
 const c=box(-5,-7,11,17)
 const cases=[
  ['line',p(100,8),p(120,8),[p(-5,8),p(11,8)]],
  ['line',p(3,100),p(3,90),[p(3,17),p(3,-7)]],
  ['line',p(4,-20),p(14,-20),[]],
  ['ray',p(5,14),p(-3,14),[p(5,14),p(-5,14)]],
  ['ray',p(16,10),p(20,10),[]],
  ['ray',p(9,-24),p(9,-15),[p(9,-7),p(9,17)]],
 ]
 for(const [k,a,b,expected] of cases){const n=pair(k,a,b),r=geometryPolyline(n,c)
   assert.equal(r.length,expected.length,k+JSON.stringify(a));expected.forEach((pt,i)=>closePoint(r[i],pt))}
})

test('三点圆弧忠实经过中间点，顺/逆时针及大弧均不误选短弧',()=>{
 for(const [a,m,b] of [[p(-90,0),p(0,90),p(90,0)],[p(-90,0),p(0,-90),p(90,0)],
     [p(90,0),p(-90,0),p(0,90)]]){
   const n=createGeometry('arc',[a,m,b],'stage-one')
   assert.ok(n);const curve=geometryPolyline(n,vclip,.05)
   closePoint(curve[0],a,.06);closePoint(curve.at(-1),b,.06)
   assert.ok(polyDistance(m,curve)<=.12,'curve goes through specified middle point')
   for(const pt of curve)near(Math.hypot(pt.x,pt.y),90,.1)
   for(const s of [.1,1,4])assert.ok(nodeHit(n,m,1/s),'point on curve at '+s)
 }
 for(const ps of [[p(0,0),p(0,0),p(30,0)],[p(-70,-50),p(0,20),p(10,30)]])
   assert.equal(createGeometry('arc',ps,'stage-one'),null)
})

test('三次贝塞尔、圆和椭圆：绘制/命中在 400% 仍贴合独立解析曲线',()=>{
 const cp=[p(-110,0),p(-100,-120),p(110,115),p(130,-15)]
 const cubic=createGeometry('bezier',cp,'stage-one'),curve=geometryPolyline(cubic,vclip,.07)
 for(let i=0;i<=40;i++){const t=i/40,k=1-t
   const evalAt=axis=>k**3*cp[0][axis]+3*k*k*t*cp[1][axis]+3*k*t*t*cp[2][axis]+t**3*cp[3][axis]
   const pt=p(evalAt('x'),evalAt('y'));assert.ok(polyDistance(pt,curve)<=.25,'at most 1 CSS px at 400%');assert.equal(nodeHit(cubic,pt,.25),true)}
 const c=pair('circle',p(-30,20),p(-18,36)),e=pair('ellipse',p(-80,-40),p(40,20))
 for(const [n,cx,cy,rx,ry] of [[c,-30,20,20,20],[e,-20,-10,60,30]]){
   const r=geometryPolyline(n,vclip,.05)
   for(let i=0;i<72;i++){const θ=i*Math.PI/36;const q=p(cx+rx*Math.cos(θ),cy+ry*Math.sin(θ))
     assert.ok(polyDistance(q,r)<=.25);assert.ok(nodeHit(n,q,.25))}
   assert.equal(nodeHit(n,p(cx,cy)),false,'no solid interior')
 }
})

test('旋转后控制点编辑保留 ID 和未动控制点，草稿与已提交记录分离',()=>{
 const n={...createGeometry('polyline',[p(-130,-20),p(20,22),p(90,-100)],'stage-one'),rotation:37,flipX:true}
 const old=structuredClone(n),before=geometryControlPoints(n)
 const dest=p(before[1].x+77,before[1].y-36),after=editGeometryPoint(n,1,dest)
 assert.ok(after);assert.equal(after.id,n.id);const cp=geometryControlPoints(after)
 closePoint(cp[1],dest,1e-6);closePoint(cp[0],before[0],1e-6);closePoint(cp[2],before[2],1e-6)
 assert.deepEqual(n,old,'edit preview must not mutate original scene')
 const owned=cloneCanvasNode(after),stored=structuredClone(owned)
 assert.ok(nodeEqual(stored,owned),'IDB structured clone is equal to immutable scene')
 assert.ok(!nodeEqual({...stored,rotation:(stored.rotation??0)+15},owned))
 assert.equal(geometryControlPoints(owned).length,3)
})

test('旋转与翻转后：图片实际边界、选中、固定锚点及派生连线保持同一几何',()=>{
 const n={...createNode('image','stage-one',{x:-100,y:-20,width:200,height:40}),rotation:90,flipX:true,assetId:'synthetic'}
 const area=bounds(n);near(area.left,-20);near(area.top,-100);near(area.right,20);near(area.bottom,100)
 // Right side in object space becomes TOP after reflecting about the local Y-axis and rotating +90°.
 const top=p(0,-100)
 closePoint(nodePorts(n).right,top)
 const g=edgeGeometry({path:'straight',from:{kind:'node',nodeId:n.id,anchor:'right'},to:{kind:'point',x:80,y:-120}},[n])
 closePoint(g.from,top);assert.ok(nodeHit(n,p(0,88)));assert.ok(!nodeHit(n,p(82,0)))
 const idx=buildSelectionIndex([n],[])
 assert.deepEqual(marqueeSelection(idx,boxAt(p(0,88))).keys,[`node:${n.id}`]);assert.deepEqual(marqueeSelection(idx,boxAt(p(82,0))).keys,[])
})

test('无效几何不会形成对象；有限数及变换字段被严格校验',()=>{
 const q=p(-10,-10)
 for(const k of ['segment','line','ray','circle'])assert.equal(pair(k,q,q),null)
 assert.equal(pair('ellipse',q,p(-10,14)),null);assert.equal(pair('segment',q,p(Infinity,15)),null)
 const n=pair('segment',q,p(10,13));for(const props of [{rotation:NaN},{flipX:'false'},{flipY:1},{points:[p(NaN,0),p(10,10)]}])
   assert.throws(()=>checkedNode({...n,...props},n.boardId))
})

test('组合以共同中心变换；内部关联线仅随端点移动一次；翻转与归零保留成员先前独立朝向',async()=>{
  const {createGroup}=await import('../src/canvas/groups.ts'),{createEdge}=await import('../src/canvas/edges.ts'),{transformSelection}=await import('../src/canvas/selectionTransform.ts')
  const group=createGroup('stage-one','测试组')
  const a={...createNode('text','stage-one',{x:-120,y:-35,width:48,height:30}),rotation:22,groupId:group.id}
  const b={...createNode('shape','stage-one',{x:54,y:22,width:88,height:34}),flipY:true,groupId:group.id}
  const edge={...createEdge('stage-one',{kind:'node',nodeId:a.id,anchor:'right'},{kind:'node',nodeId:b.id,anchor:'left'}),groupId:group.id}
  let ns=[a,b],gs=[group]
  const k='group:'+group.id
  const index=()=>buildSelectionIndex(ns,[edge],gs)
  const apply=o=>{const t=transformSelection(index(),[k],o);assert.ok(!t.reason&&t.mutation)
    ns=t.mutation.changes.map(c=>c.after)
    gs=t.mutation.groupChanges.map(c=>c.after)
    assert.equal((t.mutation.edgeChanges??[]).length,0,'no rewrites of bound endpoints or phantom second rotation')
    return ns
  }
  const corners=n=>[nodePorts(n).left,nodePorts(n).right,nodePorts(n).top,nodePorts(n).bottom]
  const before=ns.map(corners);const signed=(r,c,q)=>p(c.x+Math.cos(r)*(q.x-c.x)-Math.sin(r)*(q.y-c.y),c.y+Math.sin(r)*(q.x-c.x)+Math.cos(r)*(q.y-c.y))
  const bbox=selectionBounds(index(),[k]),pivot=p((bbox.left+bbox.right)/2,(bbox.top+bbox.bottom)/2)
  apply({rotate:37});ns.forEach((n,i)=>corners(n).forEach((pt,j)=>closePoint(pt,signed(37*Math.PI/180,pivot,before[i][j]))))
  const rotated=ns.map(corners);apply({flip:'x'});apply({flip:'x'})
  ns.forEach((n,i)=>corners(n).forEach((pt,j)=>closePoint(pt,rotated[i][j])))
  apply({flip:'y'});apply({reset:true})
  ns.forEach((n,i)=>corners(n).forEach((pt,j)=>closePoint(pt,before[i][j])))
  assert.equal(ns[0].rotation,22);assert.ok(ns[1].flipY)
  for(const idx of [buildSelectionIndex([a,{...b,locked:true}],[edge],[group]),buildSelectionIndex([a,b],[{...edge,locked:true}],[group])]){
    const reject=transformSelection(idx,[k],{rotate:90});assert.equal(reject.mutation,null);assert.match(reject.reason,/锁定/)}
})

test('旋转笔迹局部擦除保留压力与画布交点，没有在变换前的原位置误擦',async()=>{
 const {frameInk,inkHit}=await import('../src/canvas/inkGeometry.ts'),{eraseInk}=await import('../src/canvas/inkErase.ts')
 const brush={kind:'pen',color:'#235580',width:4,opacity:1,smoothing:.75,sensitivity:1,pressure:true,seed:913,version:1}
 const n={...frameInk([[{x:-60,y:0,p:.15},{x:60,y:0,p:.9}]],brush),brush,rotation:90,flipX:true}
 const {localToWorld}=await import('../src/canvas/nodeTransform.ts')
 const a=localToWorld(n,n.paths[0][0]),b=localToWorld(n,n.paths[0][1])
 const c=p((a.x+b.x)/2,(a.y+b.y)/2)
 assert.equal(eraseInk(n,[p(40,-3),p(40,3)],1,'partial'),null)
 const split=eraseInk(n,[p(c.x-22,c.y),p(c.x+22,c.y)],2,'partial')
 assert.equal(split.length,2)
 const survivors=split.map(f=>({...n,...f}))
 for(const item of survivors)assert.ok(!inkHit(item,c))
 assert.ok(survivors.some(f=>inkHit(f,a)));assert.ok(survivors.some(f=>inkHit(f,b)))
 for(const f of survivors)for(const point of f.paths.flat()){const wp=localToWorld(f,point)
   const t=(wp.y-a.y)/(b.y-a.y);near(wp.x,a.x);near(point.p,.15+t*.75)}
})

test('精确吸附屏幕距离稳定、数值优先、Shift 排除不兼容候选；Alt 不取消方向约束',async()=>{
 const {precisionSnap}=await import('../src/canvas/preciseSnap.ts'),o=p(-100,-100)
 const c=pair('circle',p(20,20),p(20,46)),l=pair('segment',p(-90,80),p(-52,95))
 for(const s of [.1,1,4]){
  const q=p(20+2/s,20)
  const got=precisionSnap(q,[c],s);closePoint(got.point,p(20,20));assert.match(got.mark.label,/圆心/)
  closePoint(precisionSnap(q,[c],s,{alt:true}).point,q)
  const far=p(-200/s-100,-200/s-100);assert.equal(precisionSnap(far,[c],s).mark,undefined)
  const num=p(14.125,19.875);closePoint(precisionSnap(q,[c,l],s,{origin:o,numeric:num,shift:true}).point,num)
 }
 const miss=precisionSnap(p(-52,93),[l],1,{origin:p(-70,94),shift:true});near(miss.point.y,94)
 const constraint=precisionSnap(p(-55,-58),[l],1,{origin:o,shift:true,alt:true})
 near(constraint.point.x,constraint.point.y)
})
