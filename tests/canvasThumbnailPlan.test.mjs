import assert from 'node:assert/strict'
import test from 'node:test'
import { createNode } from '../src/canvas/nodes.ts'
import { createEdge } from '../src/canvas/edges.ts'
import { thumbnailPlan, thumbnailWidth, thumbnailHeight } from '../src/canvas/thumbnailPlan.ts'

const board='synthetic'
const n=(kind,id,x,y,extra={})=>({...createNode(kind,board,{x,y,width:100,height:60}),id,...extra})
const bound=nodeId=>({kind:'node',nodeId,anchor:'auto'})
const free=(x,y)=>({kind:'point',x,y})

test('缩略图边界包含负坐标、自由线段和曲线控制范围；固定尺寸等比居中',()=>{
  const nodes=[n('shape','left',-9_999_990,-8_000_000),n('note','right',9_900_000,8_000_000)]
  const edges=[{...createEdge(board,free(-10_000_000,0),free(10_000_000,7_999_000)),path:'curve'}]
  const p=thumbnailPlan(nodes,edges)
  assert.equal(p.empty,false)
  assert.ok(p.scale>0 && Number.isFinite(p.scale)&&Number.isFinite(p.tx)&&Number.isFinite(p.ty))
  const projection=(x,y)=>({x:x*p.scale+p.tx,y:y*p.scale+p.ty})
  for(const item of p.visible)for(const [x,y] of [[item.x,item.y],[item.x+item.width,item.y+item.height]]){
    const px=projection(x,y)
    assert.ok(px.x>=11.9&&px.x<=thumbnailWidth-11.9&&px.y>=11.9&&px.y<=thumbnailHeight-11.9)
  }
  for(const {geometry:{bounds:b}} of p.ordinary)for(const [x,y] of [[b.left,b.top],[b.right,b.bottom]]){
    const px=projection(x,y);assert.ok(px.x>=11.9&&px.x<=thumbnailWidth-11.9&&px.y>=11.9&&px.y<=thumbnailHeight-11.9)
  }
})
test('折叠节点的后代和连接到后代的普通边均不进入缩略图，展开后重新计入',()=>{
  const root=n('mind','root',-120,20,{collapsed:true}), child=n('mind','child',100_000,40,{parentId:'root'})
  const other=n('shape','other',60,50)
  const edge=createEdge(board,bound('child'),bound('other'))
  const hidden=thumbnailPlan([root,child,other],[edge])
  assert.deepEqual(hidden.visible.map(a=>a.id).sort(),['other','root'])
  assert.equal(hidden.ordinary.length,0);assert.equal(hidden.trees.length,0)
  const shown=thumbnailPlan([{...root,collapsed:false},child,other],[edge])
  assert.equal(shown.visible.length,3);assert.equal(shown.ordinary.length,1);assert.equal(shown.trees.length,1)
  assert.ok(shown.scale<hidden.scale)
})
test('真正空板与只有自由连线的画板可区分，退化单一维度有限',()=>{
  const blank=thumbnailPlan([],[])
  assert.equal(blank.empty,true);assert.equal(blank.scale,1)
  const edge=createEdge(board,free(-19,-5),free(21,-5))
  const only=thumbnailPlan([],[edge])
  assert.equal(only.empty,false);assert.equal(only.ordinary.length,1)
  assert.ok(only.scale>0&&Number.isFinite(only.tx)&&Number.isFinite(only.ty))
})
