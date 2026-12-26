import test from 'node:test'
import assert from 'node:assert/strict'
import {vectorPdfPage} from '../src/canvas/exportPdfVector.ts'
import {defaultPdfOptions,planPdf} from '../src/canvas/exportPdfPlan.ts'
import {createGeometry} from '../src/canvas/preciseGeometry.ts'
import {createNode} from '../src/canvas/nodes.ts'
import {createGroup} from '../src/canvas/groups.ts'
import {sceneVersion,encodeScene,checkScene,effectiveLimits,archiveFormat} from '../src/canvas/editableProtocol.ts'
import {remapScene} from '../src/canvas/sceneRemap.ts'
import {buildExportScene} from '../src/canvas/exportScene.ts'

const scene=(nodes,groups=[])=>({nodes,edges:[],groups})
const view={cx:-9,cy:88,scale:.1},limits=effectiveLimits()
const manifest=(version,rows)=>({format:archiveFormat,formatVersion:version,title:'合成实验',counts:{nodes:rows.nodes.length,edges:0,groups:rows.groups.length,assets:0},assets:[]})
test('严格分派 v1/v2 线协议，保留参数与局部点，拒绝伪降级及越权/非有限点',()=>{
 const groups=[{...createGroup('b','合成'),rotation:90,flipY:true,pivotX:5,pivotY:-10}]
 const curves=[['segment',[[0,0],[10,1]]],['circle',[[4,2],[14,2]]],['ellipse',[[0,4],[20,20]]],['arc',[[1,0],[5,6],[10,3]]],['line',[[-3,2],[5,14]]],['ray',[[3,7],[62,2]]],['bezier',[[0,1],[17,11],[33,-5],[45,20]]],['polyline',[[2,2],[3,2],[10,12]]]]
 const nodes=curves.map(([k,ps],i)=>({...createGeometry(k,ps.map(([x,y])=>({x,y})),'b',i),rotation:45,flipX:true,groupId:groups[0].id}))
 const rows=scene(nodes,groups),map=remapScene(rows,'scene',true),encoded=encodeScene(map,view),m=manifest(2,rows)
 assert.equal(sceneVersion(rows),2);assert.equal(sceneVersion(scene([createNode('text','b',{x:0,y:0})])),1)
 const decoded=checkScene(encoded,m,limits)
 for(let i=0;i<nodes.length;i++)for(const k of ['points','geometryKind','strokeWidth','rotation','flipX'])assert.deepEqual(decoded.nodes[i][k],nodes[i][k])
 assert.deepEqual(decoded.groups[0].pivotX,5);assert.equal(decoded.groups[0].flipY,true)
 assert.throws(()=>checkScene(encoded,manifest(1,rows),limits),/字段/)
 for(const mut of [r=>r.points[0].x=Infinity,r=>r.points[0].extra='bad',r=>r.geometryKind='other',r=>r.rotation=-399,r=>r.opacity=2,r=>r.nonportablePath='M 0 0']){
   const bad=structuredClone(encoded);mut(bad.nodes[0]);assert.throws(()=>checkScene(bad,m,limits))
 }
 assert.throws(()=>checkScene(encoded,m,effectiveLimits({points:3})),/点数/)
 const old=scene([Object.assign(createNode('note','b',{x:1,y:2}),{flipY:false})])
 assert.equal(sceneVersion(old),2)
 assert.throws(()=>checkScene(encodeScene(remapScene(old,'scene',true),view),manifest(1,old),limits),/字段/)
})
test('只有延伸线按有限锚点加边距，远处框选仍按真实射线求交；不输出编辑锚点',()=>{
 const n=createGeometry('ray',[{x:-450,y:20},{x:-400,y:20}],'b'),s=scene([n])
 const select=buildExportScene(s,{kind:'selection',keys:['node:'+n.id],extensionMargin:3})
 assert.deepEqual(select.bounds,{left:-477,top:-7,right:-373,bottom:47})
 assert.equal(select.commands[0].d,'M -450 20 L -372 20')
 const cropped=buildExportScene(s,{kind:'region',bounds:{left:100,right:180,top:1,bottom:54}})
 assert.equal(cropped.commands[0].d,'M 99 20 L 181 20')
 const grazing=buildExportScene(s,{kind:'region',bounds:{left:5,right:20,top:20.5,bottom:30}})
 assert.equal(grazing.commands.length,1,'centreline is outside but the thick stroke intersects the region')
 assert.throws(()=>buildExportScene(s,{kind:'region',bounds:{left:-900,right:-800,top:1,bottom:54}}),/没有可见内容/)
})

test('旋转后的矩形向量 PDF 使用局部矩阵；未知本地字段不允许在可编辑导出中静默丢弃',()=>{
 const n={...createNode('shape','b',{x:25,y:20,width:90,height:36}),rotation:90,flipY:true,fill:'#448800',text:''}
 const v=buildExportScene(scene([n]),{kind:'whole'})
 assert.equal(v.commands.length,1);assert.ok(v.commands[0].transform)
 const page=planPdf(v.bounds,defaultPdfOptions()).pages[0],content=vectorPdfPage(v,page,'#ffffff')
 assert.match(content,/0 1 1 0 [\d.-]+ [\d.-]+ cm/);assert.match(content,/0\.26667 0\.53333 0 rg/)
 assert.throws(()=>encodeScene(remapScene(scene([{...n,futureShape:true}]),'scene',true),view),/无法无损保存/)
})
