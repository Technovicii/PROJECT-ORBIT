import test from 'node:test'
import assert from 'node:assert/strict'
import {vectorPdfPage} from '../src/canvas/exportPdfVector.ts'
import {defaultPdfOptions,planPdf} from '../src/canvas/exportPdfPlan.ts'
import {createGeometry} from '../src/canvas/preciseGeometry.ts'
import {createNode} from '../src/canvas/nodes.ts'
import {cloneCanvasNode,nodeEqual} from '../src/canvas/nodes.ts'
import {createEdge} from '../src/canvas/edges.ts'
import {mindShapes,outlinePath,outlineDetails} from '../src/canvas/outline.ts'
import {createGroup} from '../src/canvas/groups.ts'
import {sceneVersion,encodeScene,checkScene,effectiveLimits,archiveFormat} from '../src/canvas/editableProtocol.ts'
import {remapScene} from '../src/canvas/sceneRemap.ts'
import {buildExportScene} from '../src/canvas/exportScene.ts'
import {buildExportSceneAsync} from '../src/canvas/exportSceneAsync.ts'
import {editStrokeBrush} from '../src/canvas/inkEdit.ts'

const scene=(nodes,groups=[])=>({nodes,edges:[],groups})
const view={cx:-9,cy:88,scale:.1},limits=effectiveLimits()
const manifest=(version,rows)=>({format:archiveFormat,formatVersion:version,title:'合成实验',counts:{nodes:rows.nodes.length,edges:rows.edges.length,groups:rows.groups.length,assets:0},assets:[]})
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

test('全部 15 种导图形状、独立文字开关与各绘制透明度保真；V1 拒绝 V2 专属属性（包括仅含连线的工程）',()=>{
 const nodes=mindShapes.map((mindShape,i)=>({...createNode('mind','b',{x:i*300,y:0,width:250,height:250},i),
   mindShape,fillEnabled:i%2===0,fillOpacity:i/20,stroke:'#ABCDEF',strokeWidth:5,strokeOpacity:.2,textOpacity:.3}))
 for(let i=0;i<4;i++)nodes.push({...createNode('text','b',{x:i*140,y:340,width:120,height:80},i),showBorder:!!(i&1),showBackground:!!(i&2),
   borderColor:'#123456',borderWidth:3,borderOpacity:.12,backgroundColor:'#fedcba',backgroundOpacity:.77,textOpacity:0})
 nodes.push({...createNode('shape','b',{x:0,y:440}),fill:'#224466',fillOpacity:0,strokeOpacity:.42},{...createNode('note','b',{x:200,y:440}),fillOpacity:.31})
 const edge={...createEdge('b',{kind:'node',nodeId:nodes[0].id,anchor:'auto'},{kind:'node',nodeId:nodes[1].id,anchor:'left'}),opacity:.23}
 nodes[1].parentId=nodes[0].id
 const rows={nodes,edges:[edge],groups:[]},map=remapScene(rows,'scene',true),encoded=encodeScene(map,view),m=manifest(2,rows)
 assert.equal(sceneVersion(rows),2)
 const result=checkScene(encoded,m,limits)
 assert.deepEqual(result.nodes,map.nodes);assert.deepEqual(result.edges,map.edges)
 assert.equal(result.nodes[1].parentId,result.nodes[0].id)
 assert.throws(()=>checkScene(encoded,manifest(1,rows),limits),/字段/)
 const free={...createEdge('b',{kind:'point',x:0,y:0},{kind:'point',x:1,y:1}),opacity:0}
 const only={nodes:[],edges:[free],groups:[]},wire=encodeScene(remapScene(only,'scene',true),view)
 assert.equal(sceneVersion(only),2);assert.throws(()=>checkScene(wire,manifest(1,only),limits),/字段/)
 for(const mutate of [s=>s.nodes[0].mindShape='arbitrary-svg',s=>s.nodes[0].fillEnabled=1,s=>s.nodes[0].stroke='url(https://example.com)',s=>s.nodes[0].strokeOpacity=-.1,
   s=>s.nodes[15].showBorder='false',s=>s.nodes[15].borderWidth=33,s=>s.nodes[15].backgroundColor='rgba(0,0,0,.2)',s=>s.nodes[15].textOpacity=NaN,s=>s.edges[0].opacity=2]){
   const bad=structuredClone(encoded);mutate(bad);assert.throws(()=>checkScene(bad,m,limits))
 }
 const plain=createNode('mind','b',{x:4,y:8,width:100,height:40})
 const old=scene([plain]);assert.equal(sceneVersion(old),1)
 const rendered=buildExportScene(old,{kind:'whole'});assert.equal(rendered.commands.length,1);assert.equal(rendered.commands[0].transform,undefined)
 const changed=scene(nodes.slice(0,15).map(n=>({...n,parentId:null,stroke:'#334455',strokeWidth:4,strokeOpacity:.5,fillEnabled:true,fillOpacity:.4})))
 const v2=buildExportScene(changed,{kind:'whole'})
 for(const n of changed.nodes){
   assert.ok(v2.commands.some(op=>op.kind==='path'&&op.d===outlinePath(n.mindShape,n.width,n.height)&&op.fillOpacity===.4&&op.strokeOpacity===.5))
   const detail=outlineDetails(n.mindShape,n.width,n.height)
   if(detail)assert.ok(v2.commands.some(op=>op.kind==='path'&&op.d===detail))
 }
 assert.equal(vectorPdfPage(v2,planPdf(v2.bounds,defaultPdfOptions()).pages[0]),null,'translucent shape cannot be flattened to opaque PDF vector')
})

test('笔迹双套点列严格 V2：压感、分段、点数预算、旧笔迹 V1 与克隆所有权',()=>{
 const n={...createNode('stroke','b',{x:15,y:-20,width:98,height:76}),
   brush:{kind:'pen',version:1,width:6,color:'#258060',opacity:.75,smoothing:.2,sensitivity:.8,pressure:true,seed:17111},
   paths:[[{x:8,y:8,p:.2},{x:20,y:14,p:.62},{x:34,y:19,p:.9}],[{x:49,y:23,p:.75},{x:58,y:28,p:.4},{x:72,y:28,p:.55}]]}
 const raw=structuredClone(n)
 raw.basePaths=n.paths.map(part=>part.map((p,i)=>({...p,y:p.y+(i===1?2:0)})))
 const old=scene([n]),modern=scene([raw])
 assert.equal(sceneVersion(old),1);assert.equal(sceneVersion(modern),2)
 assert.equal(sceneVersion(scene([editStrokeBrush(n,{color:'#123456',opacity:.7})])),1)
 const v1=encodeScene(remapScene(old,'scene',true),view),v2=encodeScene(remapScene(modern,'scene',true),view),m=manifest(2,modern)
 assert.equal(checkScene(v1,manifest(1,old),limits).nodes[0].basePaths,undefined)
 assert.throws(()=>checkScene(v2,manifest(1,modern),limits),/字段/)
 const checked=checkScene(v2,m,effectiveLimits({points:12})).nodes[0]
 assert.deepEqual(checked.basePaths,raw.basePaths);assert.deepEqual(checked.paths,raw.paths)
 assert.throws(()=>checkScene(v2,m,effectiveLimits({points:11})),/点数/)
 for(const mut of [r=>r.basePaths=null,r=>r.basePaths=[],r=>r.basePaths[0]=[],r=>r.basePaths[0].pop(),r=>r.basePaths[0][1].p=.1,
   r=>r.basePaths[0][0].x=Infinity,r=>r.basePaths[0][0].x=-5,r=>r.basePaths[0][0].x++,r=>r.basePaths[0][0].p=2,r=>r.basePaths[0][0].script='no',
   r=>r.basePaths=[r.basePaths[0]]]){
   const bad=structuredClone(v2);mut(bad.nodes[0]);assert.throws(()=>checkScene(bad,m,limits))
 }
 const clone=cloneCanvasNode(raw),duplicate=cloneCanvasNode(clone)
 assert.ok(Object.isFrozen(clone.basePaths)&&Object.isFrozen(clone.basePaths[0])&&Object.isFrozen(clone.basePaths[0][0]))
 raw.basePaths[0][1].y+=5;assert.notEqual(clone.basePaths[0][1].y,raw.basePaths[0][1].y)
 assert.ok(nodeEqual(clone,duplicate));assert.equal(nodeEqual(clone,raw),false)
 const remap=remapScene(scene([clone]),'independent')
 assert.notEqual(remap.nodes[0].id,clone.id);assert.deepEqual(remap.nodes[0].basePaths,clone.basePaths)
 // The share stream uses displayed paths, not editing-only coordinates.
 assert.deepEqual(buildExportScene(scene([n]),{kind:'whole'}),buildExportScene(scene([clone]),{kind:'whole'}))
})

test('后台绘制消息边界只发送当前笔迹坐标，不复制可编辑基准（拦截测试替身）',async()=>{
 const before={Worker:globalThis.Worker,OffscreenCanvas:globalThis.OffscreenCanvas}
 let posted,terminated=false
 try{
   globalThis.Worker=class{
     postMessage(v){posted=structuredClone(v);queueMicrotask(()=>this.onmessage({data:{scene:buildExportScene(v.snapshot,v.scope)}}))}
     terminate(){terminated=true}
   }
   globalThis.OffscreenCanvas=class{}
   const paths=[Array.from({length:105},(_,i)=>({x:i+4,y:10,p:.5}))],basePaths=paths.map(p=>p.map((q,i)=>({...q,y:i===53?25:q.y})))
   const n={...createNode('stroke','b',{x:0,y:0,width:120,height:40}),paths,basePaths}
   const actual=await buildExportSceneAsync(scene([n]),{kind:'whole'})
   assert.ok(posted&&terminated)
   assert.equal(Object.hasOwn(posted.snapshot.nodes[0],'basePaths'),false)
   assert.deepEqual(posted.snapshot.nodes[0].paths,paths)
   assert.deepEqual(n.basePaths,basePaths)
   assert.deepEqual(actual,buildExportScene(scene([n]),{kind:'whole'}))
 }finally{
   for(const key of Object.keys(before)){if(before[key]===undefined)delete globalThis[key];else globalThis[key]=before[key]}
 }
})
