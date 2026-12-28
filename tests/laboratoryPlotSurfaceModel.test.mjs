import test from 'node:test'
import assert from 'node:assert/strict'
import {buildSurfacePair,checkBox,DEFAULT_BOX,MESH_LIMIT} from '../src/laboratory/tools/plot/surfaceMesh.ts'
import {HOME3,moveCamera} from '../src/laboratory/tools/plot/surfacePaint.ts'
const base={box:DEFAULT_BOX,angle:'RAD',quality:'normal'}
const mesh=(kind,expr,opts={})=>buildSurfacePair({...base,...opts,kind,expr},()=>0)
function inspect(fine){
  assert.ok(fine.triangles instanceof Float64Array);assert.equal(fine.triangles.length%9,0)
  const points=[]
  for(let i=0;i<fine.triangles.length;i+=3){const p=[fine.triangles[i],fine.triangles[i+1],fine.triangles[i+2]]
    assert.ok(p.every(Number.isFinite));points.push(p)}
  return points
}
test('抛物面显式 z 网格在视体边缘裁切，不把范围外的面压扁在边界',()=>{
  const pair=mesh('explicit','z=x^2+y^2'),points=inspect(pair.fine)
  assert.ok(points.length>300);assert.ok(points.length>pair.fast.triangles.length/3)
  assert.equal(pair.fine.note,'');assert.ok(points.every(([x,y,z])=>z>=0&&z<=4&&Math.abs(z-x*x-y*y)<.05))
  assert.ok(points.some(p=>p[2]===4));assert.ok(points.some(p=>Math.abs(p[2])<1e-8))
  for(let i=0;i<points.length;i+=3)assert.ok(points[i][2]!==4||points[i+1][2]!==4||points[i+2][2]!==4)
})
test('球面半径 3、两边含变量的等式、透明叠加所需的独立网格',()=>{
  const {fine}=mesh('implicit','x^2+y^2=9-z^2')
  const p=inspect(fine),res=p.map(([x,y,z])=>x*x+y*y+z*z)
  assert.ok(p.length>1000);assert.ok(res.every(r=>Math.abs(r-9)<.18))
  const signs=new Set(p.map(v=>v.map(n=>n>=0?'+':'-').join('')));assert.equal(signs.size,8)
  const {fine:plane}=mesh('explicit','z=0');assert.ok(plane.triangles.length>0);assert.ok(inspect(plane).every(p=>p[2]===0))
})
test('丢失 z 项仍从底面延伸到顶面；双叶曲面两张分支分离',()=>{
  for(const [expr,measure,threshold] of [
    ['x^2+y^2=4',([x,y])=>x*x+y*y-4,.12],
    ['x^2-2y^2=1',([x,y])=>x*x-2*y*y-1,.12],
    ['x^2+3y^2-2z^2=-1',([x,y,z])=>x*x+3*y*y-2*z*z+1,.25]]){
    const {fine}=mesh('implicit',expr);assert.equal(fine.note,'');const p=inspect(fine);assert.ok(p.length>100)
    assert.ok(p.some(([, ,z])=>z===-4)&&p.some(([, ,z])=>z===4))
    assert.ok(p.every(v=>Math.abs(measure(v))<threshold))
    if(expr.includes('z^2'))for(let i=0;i<p.length;i+=3){const z=p.slice(i,i+3).map(v=>v[2]);assert.ok(z.every(a=>a>0)||z.every(a=>a<0))}
  }
})
test('退化、非法与超域情形可诊断，符号变换跨极点不能伪造曲面',()=>{
  assert.match(mesh('implicit','x=x').fine.note,/单一曲面/)
  assert.equal(mesh('implicit','1/x=0').fine.triangles.length,0)
  assert.match(mesh('implicit','1=2').fine.note,/未解析/)
  assert.match(mesh('implicit','sqrt(-1)').fine.note,/有限/)
  assert.throws(()=>mesh('explicit','z=x+z'),/自变量/)
  assert.throws(()=>mesh('implicit','x+t=1'),/自变量/)
  assert.throws(()=>mesh('implicit','x+('))
  assert.throws(()=>mesh('explicit','z=1',{box:[-4,4,0,1,1,1]}),/范围/)
  assert.throws(()=>checkBox([-Infinity,4,-4,4,-4,4]),/范围/)
  assert.throws(()=>mesh('explicit','z=1',{quality:'unbounded'}),/档位/)
})
test('粗细网格分离，输出和计算均受限；耗时预算拒绝而非假装有结果',()=>{
  const low=mesh('implicit','x^2+y^2+z^2=9',{quality:'low'}),high=mesh('implicit','x^2+y^2+z^2=9',{quality:'high'})
  assert.equal(low.fast.cells,high.fast.cells);assert.ok(high.fine.cells>low.fine.cells)
  for(const m of [high.fine,high.fast,low.fine,low.fast]){
    assert.equal(m.note,'');assert.ok(m.triangles.length/9<=MESH_LIMIT);assert.ok(m.evaluations<70000)
  }
  let simulated=0;assert.throws(()=>buildSurfacePair({...base,kind:'implicit',expr:'x=y'},()=>simulated+=2000),/超时/)
})
test('视角旋转、缩放和平移有界，且不改网格坐标或原始相机',()=>{
  const moved=moveCamera(HOME3,.2,-1,6,-9,50)
  assert.ok(moved.yaw!==HOME3.yaw&&moved.pitch!==HOME3.pitch);assert.equal(moved.zoom,4.5)
  assert.equal(moved.px,1.2);assert.equal(moved.py,-1.2)
  assert.equal(moveCamera(moved,0,-10,0,0,.00001).pitch,-1.53)
  assert.equal(HOME3.zoom,1);assert.equal(HOME3.px,0)
})
