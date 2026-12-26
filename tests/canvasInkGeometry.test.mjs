import test from 'node:test'
import assert from 'node:assert/strict'
import { clearInkPathCache, finalizeInk, frameInk, inkHit, inkIntersectsBox, inkPaths, inkRadius, linePoint } from '../src/canvas/inkGeometry.ts'
import { eraseInk, makeInkSweep } from '../src/canvas/inkErase.ts'
import { recognizeInk } from '../src/canvas/inkRecognition.ts'
import { contactInterval } from '../src/canvas/inkContact.ts'
const brush={kind:'pen',color:'#4235b0',width:8,opacity:1,smoothing:.7,sensitivity:1,pressure:true,seed:234,version:1}
const q=(x,y,p=.5)=>({x,y,p})
const near=(a,b,eps=1e-7)=>assert.ok(Math.abs(a-b)<=eps,`${a} ≠ ${b}`)
const world=s=>s.paths.map(path=>path.map(q=>({...q,x:s.x+q.x,y:s.y+q.y})))
const stroke=(points,style=brush,pointer='pen')=>({...finalizeInk(points,style,pointer),brush:style})
const inBox=(x,y,r=.01)=>({left:x-r,right:x+r,top:y-r,bottom:y+r})

test('点、重复采样、均匀世界宽度，负坐标与重复笔端压力可靠',()=>{
  const s=stroke([q(-123.4,-58.5,.7),q(-123.4,-58.5,.7),q(-123.4,-58.5,0)])
  near(s.width,8);near(s.height,8);assert.equal(s.paths[0].length,1)
  assert.ok(inkHit(s,{x:-123.4,y:-54.5}));assert.ok(!inkHit(s,{x:-123.4,y:-54.4}))
  assert.ok(inkHit(s,{x:-123.4,y:-53.55},1))
  assert.match(inkPaths(s).outline,/^M/);assert.equal(inkPaths(s).texture,'')
  assert.equal(finalizeInk([],brush),null); assert.equal(finalizeInk([q(NaN,3)],brush),null)
  assert.equal(finalizeInk([q(2e7,1)],brush),null)
})
test('压感真实变化（含同坐标突变）、压力插值；恒定笔、触摸、鼠标和高亮固定宽度',()=>{
  const data=[q(0,0,.3),q(20,0,.85),q(20,0,.15),q(40,0,.7),q(50,0,0)]
  const s=stroke(data),p=s.paths[0].map(k=>k.p)
  assert.ok(p.includes(.85)&&p.includes(.15));assert.equal(p.at(-1),.7)
  near(inkRadius(brush,.85),6.24)
  assert.ok(inkHit(s,q(20,6.22)));assert.ok(!inkHit(s,q(20,6.27)))
  for(const [samples,style,pointer] of [[data,brush,'touch'],[data,brush,'mouse'],[data,{...brush,pressure:false},'pen'],
    [data,{...brush,kind:'highlighter'},'pen'],[[q(0,0,.77),q(6,0,.77),q(8,0,0)],brush,'pen']]){
    const ss=stroke(samples,style,pointer);assert.ok(ss.paths[0].every(p=>p.p===.5));near(ss.height,8)
  }
})
test('慢画折角/首尾、最大采样间距与近直线简化；平滑不抹掉拐角',()=>{
  const samples=[]
  for(let i=-500;i<=0;i++)samples.push(q(i,9))
  for(let i=10;i<70;i++)samples.push(q(0,i))
  const s=stroke(samples),path=world(s)[0]
  assert.deepEqual(path[0],q(-500,9));assert.deepEqual(path.at(-1),q(0,69));assert.ok(path.some(k=>k.x===0&&k.y===9))
  assert.ok(path.length<45);assert.ok(path.every((p,i)=>!i||Math.hypot(p.x-path[i-1].x,p.y-path[i-1].y)<=32.00001))
})
test('荧光笔单一闭合轮廓/自交，铅笔纹理固定，移位和再加载不改变样式',()=>{
  const path=[q(0,0),q(20,20),q(40,0),q(0,0),q(20,20)]
  const h=stroke(path,{...brush,kind:'highlighter',opacity:.35})
  assert.equal(inkPaths(h).texture,''); assert.ok(inkPaths(h).outline.includes('Z'))
  const a=stroke(path,{...brush,kind:'pencil'}),original=inkPaths(a)
  assert.equal(inkPaths({...a,x:-400,y:-300}),original)
  assert.ok(original.texture.length>20)
  clearInkPathCache();assert.deepEqual(inkPaths(structuredClone(a)),original)
  assert.notEqual(inkPaths({...a,brush:{...a.brush,seed:a.brush.seed+1}}).texture,original.texture)
})
test('路径实际命中而非边框；方框只在可见路径接触时选中，间隔不桥接',()=>{
  const paths=[[q(-10,-10,.1),q(90,-10,1),q(90,90,.5),q(-10,90,.1),q(-10,-10,.1)],
    [q(40,10,.5),q(55,10,.5)]],s={...frameInk(paths,brush),brush}
  for(const [x,y,hit] of [[30,40,false],[90,-4,true],[90,30,true],[45,12,true],[25,10,false]]){
    assert.equal(inkHit(s,q(x,y)),hit);assert.equal(inkIntersectsBox(s,inBox(x,y)),hit)
  }
  assert.ok(inkIntersectsBox(s,{left:-20,right:105,top:-20,bottom:105}))
  assert.ok(inkIntersectsBox(s,{left:30,right:35,top:-40,bottom:10}))
})
test('高速橡皮扫过锥形笔迹，切口精确插值压力及位置；只碰可见轮廓也能整笔擦',()=>{
  const style={...brush,width:10},s={...frameInk([[q(-100,1,0),q(100,1,1)]],style),brush:style}
  const sweep=makeInkSweep([q(-3,-2000),q(-3,2000)])
  const fragments=eraseInk(s,sweep,3,'partial')
  assert.equal(fragments.length,2);const a=world(fragments[0])[0].at(-1),b=world(fragments[1])[0][0]
  near(a.p,(a.x+100)/200);near(b.p,(b.x+100)/200)
  near(-3-a.x,3+inkRadius(style,a.p));near(b.x+3,3+inkRadius(style,b.p))
  for(const f of fragments)assert.ok(!inkHit({...f,brush:style},q(-3,1)))
  assert.deepEqual(eraseInk(s,[q(100,10.01)],.02,'whole'),[])
  assert.equal(eraseInk(s,[q(-100,9)],.02,'whole'),null)
})
test('一笔反复越过橡皮、离散路径、整笔全擦及单点命中不会补线',()=>{
  const s={...frameInk([[q(-50,0),q(50,0),q(-50,35),q(50,35)],[q(80,10)]],brush),brush}
  const line=[q(0,-999),q(0,999)],fs=eraseInk(s,line,2,'partial')
  assert.equal(fs.length,5);assert.ok(fs.every(f=>!inkHit({...f,brush},q(0,0))))
  assert.equal(eraseInk(s,[q(2,888)],1,'partial'),null)
  assert.deepEqual(eraseInk(s,[q(80,10)],1000,'partial'),[])
  assert.deepEqual(eraseInk(s,line,2,'whole'),[]);assert.equal(eraseInk(s,[],2,'whole'),null)
  const dot=stroke([q(15,15)]);assert.deepEqual(eraseInk(dot,[q(20.9,15)],2,'partial'),[])
  assert.equal(eraseInk(dot,[q(21.1,15)],2,'partial'),null)
})
test('精确扫掠：长距离、零长度、相切、半径斜率 ≥ 线段长度及近平行',()=>{
  assert.deepEqual(contactInterval(q(0,0),q(0,0),3,3,q(3,0),q(3,0)),[0,1])
  const t=contactInterval(q(0,0),q(1e5,0),.5,.5,q(50000,.5),q(50000,.5));near(t[0],.5);near(t[1],.5)
  const u=contactInterval(q(0,0),q(1,0),1,10,q(9,0),q(9,0));near(u[0],.8);near(u[1],1)
  assert.ok(contactInterval(q(-500,0),q(500,-.001),.5,.5,q(-400,.1),q(600,.101)))
})
test('复核：固定随机种子，变宽扫掠解析区间与 129 点直接距离谓词一致',()=>{
  let seed=143;const rand=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2**32}
  const pt=()=>q(rand()*120-60,rand()*120-60)
  for(let run=0;run<500;run++){
    const a=pt(),b=pt(),c=pt(),d=run%6?pt():c,ra=rand()*10,rb=rand()*10,interval=contactInterval(a,b,ra,rb,c,d)
    for(let i=0;i<=128;i++){
      const t=i/128,p=linePoint(a,b,t),dx=d.x-c.x,dy=d.y-c.y,L=dx*dx+dy*dy
      const h=L?Math.max(0,Math.min(1,((p.x-c.x)*dx+(p.y-c.y)*dy)/L)):0
      const dist=Math.hypot(p.x-c.x-dx*h,p.y-c.y-dy*h)
      assert.equal(!!interval&&t>=interval[0]-1e-8&&t<=interval[1]+1e-8,dist<=ra+(rb-ra)*t+1e-8)
    }
  }
})
test('规整按置信度建议：直线、矩形、椭圆；歧义笔划、多圈和旋转菱形拒绝',()=>{
  const line=[q(0,0),q(20,10),q(80,40)],rect=[q(0,0),q(100,1),q(99,81),q(0,80),q(0,1)]
  const ellipse=Array.from({length:81},(_,i)=>q(80*Math.cos(i*Math.PI/40),40*Math.sin(i*Math.PI/40)))
  for(const [input,kind] of [[line,'line'],[rect,'rectangle'],[ellipse,'ellipse']]){
    const prev=structuredClone(input),candidate=recognizeInk(input);assert.equal(candidate?.kind,kind);assert.ok(candidate.confidence>.85)
    assert.deepEqual(input,prev)
  }
  for(const input of [[q(0,0)],[q(0,0),q(1,0)],rect.slice(0,3),[...ellipse,...ellipse],
    [q(0,0),q(100,30),q(10,90),q(70,-3)],[q(0,-30),q(30,0),q(0,30),q(-30,0),q(0,-30)]])assert.equal(recognizeInk(input),null)
})
test('1000 笔 + 1 条 16384 点长绘制：向量产物/缓存/擦除广相均可重复',t=>{
  const start=performance.now(),records=Array.from({length:1000},(_,i)=>stroke([q((i%50)*70,Math.floor(i/50)*70),q((i%50)*70+28,Math.floor(i/50)*70+22)]))
  const raw=Array.from({length:16384},(_,i)=>q(-100+i*.6,Math.sin(i*.02)*50+(i%2000===0?10:0),.5+Math.sin(i*.003)*.4))
  const tick=performance.now(),long=stroke(raw),processed=performance.now(),first=inkPaths(long),plotted=performance.now()
  assert.ok(first.outline.length>1000);assert.ok(long.paths[0].length<raw.length/2);assert.equal(inkPaths(long),first)
  const sweep=makeInkSweep([q(0,-2000),q(0,4000)]),matches=records.filter(s=>eraseInk(s,sweep,3,'whole')).length
  assert.equal(matches,20)
  t.diagnostic(`synthetic CPU only: 1000 strokes built ${(tick-start).toFixed(1)} ms; long ${raw.length}→${long.paths[0].length}; finalize ${(processed-tick).toFixed(1)} ms; first vector ${(plotted-processed).toFixed(1)} ms; hit sweep 1000 ${(performance.now()-plotted).toFixed(1)} ms`)
})
test('极限世界坐标边缘的残片不可表示时完整拒绝，不静默丢弃原笔迹',()=>{
  const wide={...frameInk([[q(9_999_980,0),q(10_000_080,0)]],brush),brush}
  const before=structuredClone(wide)
  assert.throws(()=>eraseInk(wide,[q(10_000_000,-100),q(10_000_000,100)],2,'partial'),/未删除/)
  assert.deepEqual(wide,before)
})
test('完全透明的笔迹不阻挡选择，也不作为可见橡皮命中',()=>{
  const s=stroke([q(0,0),q(10,10)],{...brush,opacity:0})
  assert.ok(!inkHit(s,q(0,0)));assert.ok(!inkIntersectsBox(s,inBox(3,3,20)))
  assert.equal(eraseInk(s,[q(0,0)],10,'whole'),null)
})
