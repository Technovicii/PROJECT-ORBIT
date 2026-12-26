// Independent QA for the editable ink model. Expected pressure and world-space
// geometry are measured from known synthetic samples, not from exported artwork.
import assert from 'node:assert/strict'
import test from 'node:test'
import {createNode,checkedNode} from '../src/canvas/nodes.ts'
import {finalizeInk,inkHit} from '../src/canvas/inkGeometry.ts'
import {eraseInk,joinErasedInk} from '../src/canvas/inkErase.ts'
import {editStrokeBrush,resizeStroke,resizeStrokeBox} from '../src/canvas/inkEdit.ts'
const b='ink-stage-three',pt=(x,y,p)=>({x,y,p})
function legacy(){
 const n=createNode('stroke',b,{x:-180,y:55,width:205,height:100},9)
 return {...n,paths:[[pt(12,42,.11),pt(40,39,.21),pt(66,42,.76),pt(91,48,.32)],[pt(132,45,.62),pt(153,49,.4),pt(177,52,.82)]],
   brush:{...n.brush,width:5.25,color:'#8a385e',smoothing:0,sensitivity:.65,pressure:true,seed:4321}}
}
function world(n,p){
 const theta=(n.rotation??0)*Math.PI/180,x=(p.x-n.width/2)*(n.flipX?-1:1),y=(p.y-n.height/2)*(n.flipY?-1:1)
 return {x:n.x+n.width/2+Math.cos(theta)*x-Math.sin(theta)*y,y:n.y+n.height/2+Math.sin(theta)*x+Math.cos(theta)*y,p:p.p}
}
const pathWorld=(n,key='paths')=>n[key].map(path=>path.map(p=>world(n,p)))
function samePts(expected,actual,eps=1e-7){
 assert.equal(actual.length,expected.length)
 expected.forEach((sub,i)=>{assert.equal(actual[i].length,sub.length);sub.forEach((q,j)=>{const r=actual[i][j];assert.ok(Math.hypot(q.x-r.x,q.y-r.y)<eps,JSON.stringify({q,r}));assert.equal(q.p,r.p)})})
}

test('新笔迹保留有效采样与真实压力；旧笔迹按当前路径起步；重复调平滑不漂移、岛间不补线',()=>{
 const orig={...legacy(),rotation:51,flipX:true},old=structuredClone(orig),base=pathWorld(orig)
 const first=editStrokeBrush(orig,{smoothing:1});assert.ok(first?.basePaths);checkedNode(first,b)
 samePts(base,pathWorld(first,'basePaths'))
 const smooth=pathWorld(first)
 for(let i=0,step=first;i<10;i++){
   step=editStrokeBrush(step,{smoothing:0});assert.ok(step);samePts(base,pathWorld(step))
   step=editStrokeBrush(step,{smoothing:1});samePts(smooth,pathWorld(step));samePts(base,pathWorld(step,'basePaths'))
 }
 assert.deepEqual(orig,old);assert.equal(first.brush.version,1);assert.equal(first.brush.seed,4321)
 const actual=finalizeInk([pt(-125,-90,.12),pt(-90,-80,.2),pt(-57,-77,.63),pt(-25,-64,.45),pt(11,-56,.83),pt(43,-35,.7)],{...orig.brush,smoothing:.8},'pen')
 assert.ok(actual?.basePaths);assert.equal(actual.paths[0].length,actual.basePaths[0].length)
 const pressure=actual.basePaths.flat().map(q=>q.p);assert.ok(Math.min(...pressure)<=.13&&Math.max(...pressure)>=.69)
 assert.deepEqual(pressure,actual.paths.flat().map(q=>q.p))
})

test('旋转翻转旧笔迹局部擦除后，调整平滑/笔宽只改幸存岛，切口和压力与剪切位置一致',()=>{
 const n={...legacy(),rotation:42,flipX:true};n.paths=[[pt(12,50,.1),pt(49,50,.3),pt(100,50,.5),pt(153,50,.7),pt(194,50,.9)]]
 const start=editStrokeBrush(n,{smoothing:.65});assert.ok(start?.basePaths)
 const sample=x=>world(n,pt(x,50,.5)),where=sample(104)
 const cut=eraseInk(start,[where],9,'partial');assert.ok(cut?.length===2)
 const after={...start,...joinErasedInk(start,cut)};checkedNode(after,b);assert.equal(after.paths.length,2)
 assert.equal(inkHit(after,where),false);assert.ok(inkHit(after,sample(47)));assert.ok(inkHit(after,sample(148)))
 const tips=pathWorld(after).map((path,i)=>[i?path[0]:path.at(-1)]),baseTips=pathWorld(after,'basePaths').map((path,i)=>[i?path[0]:path.at(-1)])
 samePts(tips,baseTips);assert.ok(tips[0][0].p>.3&&tips[0][0].p<.5);assert.ok(tips[1][0].p>.5&&tips[1][0].p<.7)
 for(const smoothing of [0,1,.2,.67]){
   const m=editStrokeBrush(after,{smoothing,width:6.75});checkedNode(m,b)
   assert.equal(m.paths.length,2);assert.equal(m.basePaths.length,2)
   assert.equal(inkHit(m,where),false,'erased gap persists')
   samePts(tips,pathWorld(m).map((path,i)=>[i?path[0]:path.at(-1)]))
 }
})

test('非等比缩放默认不缩笔宽；可选同步缩放，保持压力序列、分段、笔刷种子/版本，不接桥',()=>{
 const n=editStrokeBrush(legacy(),{smoothing:.44});assert.ok(n)
 const target={x:n.x-11,y:n.y+7,width:n.width*1.7,height:n.height*1.25}
 for(const sync of [false,true]){
  const result=resizeStroke(n,target,{scaleWidth:sync});assert.ok(result);checkedNode(result,b)
  if(sync)assert.ok(Math.abs(result.brush.width-n.brush.width*Math.sqrt(1.7*1.25))<1e-7)
  else assert.equal(result.brush.width,n.brush.width)
  assert.equal(result.brush.version,n.brush.version);assert.equal(result.brush.seed,n.brush.seed)
  for(const key of ['basePaths','paths']){
    assert.equal(result[key].length,2);assert.deepEqual(result[key].map(p=>p.map(q=>q.p)),n[key].map(p=>p.map(q=>q.p)))
  }
  assert.ok(result.width>n.width*1.2&&result.height>n.height*1.1)
 }
})

test('严格拒绝过期不匹配或越界基准；老记录可不含基准，新记录压力与分段逐点对应',()=>{
 const n=legacy();assert.doesNotThrow(()=>checkedNode(n,b));const ok={...n,basePaths:structuredClone(n.paths)}
 assert.doesNotThrow(()=>checkedNode(ok,b))
 const invalid=[[],[...ok.basePaths,[]],ok.basePaths.map(a=>a.slice(1)),[[{x:Infinity,y:5,p:.2}],ok.basePaths[1]],
   ok.basePaths.map((a,i)=>a.map((q,j)=>!i&&!j?{...q,p:.95}:q)),ok.basePaths.map((a,i)=>a.map((q,j)=>!i&&!j?{...q,x:-123000}:q))]
 for(const basePaths of invalid)assert.throws(()=>checkedNode({...ok,basePaths},b))
})

test('翻转并旋转时右下柄的反侧角保持原位；超限笔宽、尺寸或无穷输入不生成候选',()=>{
 const n={...legacy(),rotation:37,flipY:true},anchor=world(n,{x:0,y:0}),tip=world(n,{x:n.width,y:n.height})
 // A known local increase projected onto the reflected/rotated world axes.
 const projected=world(n,{x:n.width+58,y:n.height+19}),delta={x:projected.x-tip.x,y:projected.y-tip.y}
 const box=resizeStrokeBox(n,'br',delta,false),result=resizeStroke(n,box,{scaleWidth:false});assert.ok(result)
 const fixed=world(result,{x:0,y:0});assert.ok(Math.hypot(anchor.x-fixed.x,anchor.y-fixed.y)<1e-7)
 assert.ok(Math.abs(result.width-(n.width+58))<1e-8&&Math.abs(result.height-(n.height+19))<1e-8)
 assert.equal(resizeStroke(n,{...box,width:100001}),null);assert.equal(editStrokeBrush(n,{width:129}),null)
 assert.equal(editStrokeBrush(n,{smoothing:Infinity}),null);assert.equal(editStrokeBrush(n,{opacity:-.1}),null)
})
