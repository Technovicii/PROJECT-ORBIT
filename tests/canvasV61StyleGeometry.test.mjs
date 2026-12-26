// Independent geometry checks. Browser tests additionally exercise actual SVG edges and DOM glyph layout.
import assert from 'node:assert/strict'
import test from 'node:test'
import {mindShapes,mindTextFrame,outlineContains,outlineDistance,outlineMinimum,outlinePath,outlinePorts} from '../src/canvas/outline.ts'
import {createNode,checkedNode} from '../src/canvas/nodes.ts'
const near=(a,b,e=.07)=>assert.ok(Number.isFinite(a)&&Math.abs(a-b)<=e,JSON.stringify({a,b,e}))
const make=(kind,w,h,fs=21)=>({...createNode('mind','stage-two',{x:-170,y:-45,width:w,height:h},0),mindShape:kind,fontSize:fs,strokeWidth:2,text:'长中文是用于验证的合成文本'})
const sq=(a,b)=>a*a+b*b

test('15种可控轮廓：四个锚点恰在内外边界、实际文字安全区不穿尖角/泡尾，三档尺寸无 NaN',()=>{
 assert.equal(new Set(mindShapes).size,15)
 for(const kind of mindShapes){
  for(const [w0,h0,fs] of [[90,45,12],[235,136,21],[520,330,38]]){
   const min=outlineMinimum(kind,fs,2),w=Math.max(min.width,w0),h=kind==='circle'?w:Math.max(min.height,h0)
   const n=make(kind,w,h,fs),rect=mindTextFrame(n)
   assert.ok(rect.width>=fs*3.9&&rect.height>=fs*1.39,'room for four glyphs and one line: '+kind)
   for(let i=0;i<=8;i++)for(let j=0;j<=8;j++){
    const q={x:rect.x+rect.width*i/8,y:rect.y+rect.height*j/8}
    assert.ok(outlineContains(kind,w,h,q),'text safe region escaped '+kind+' '+JSON.stringify({q,w,h}))
   }
   const ports=outlinePorts(kind,w,h)
   for(const [s,p] of Object.entries(ports)){
    near(outlineDistance(kind,w,h,p),0)
    const [dx,dy]=({top:[0,-1],right:[1,0],bottom:[0,1],left:[-1,0]})[s]
    assert.ok(!outlineContains(kind,w,h,{x:p.x+.15*dx,y:p.y+.15*dy}),kind+' exterior '+s)
    assert.ok(outlineContains(kind,w,h,{x:p.x-.15*dx,y:p.y-.15*dy}),kind+' interior '+s)
   }
   const d=outlinePath(kind,w,h);assert.match(d,/^M/);assert.match(d,/Z$/);assert.doesNotMatch(d,/NaN|Infinity/)
  }
 }
})

test('独立解析三角、椭圆、菱形和气泡端口：不可直接退回外接矩形角点',()=>{
 const w=240,h=130
 const t=outlinePorts('triangle',w,h);near(t.left.x,w/4);near(t.right.x,3*w/4);near(t.top.x,w/2)
 const b=outlinePorts('bubble',w,h);near(b.bottom.y,h*.8)
 for(let x=8;x<=230;x+=17)for(let y=7;y<=125;y+=13){
   const dx=(x-w/2)/(w/2),dy=(y-h/2)/(h/2),pt={x,y}
   assert.equal(outlineContains('ellipse',w,h,pt),sq(dx,dy)<=1)
   assert.equal(outlineContains('diamond',w,h,pt),Math.abs(dx)+Math.abs(dy)<=1+1e-10)
 }
})

test('未知轮廓和不合法样式数值在持久化层拒绝，不给旧导图引入任意 SVG/路径字段',()=>{
 const n=make('ellipse',200,90);assert.doesNotThrow(()=>checkedNode(n,'stage-two'))
 for(const p of [{mindShape:'path'}, {mindShape:'<svg/>'}, {fillOpacity:NaN}, {fillOpacity:1.02}, {stroke:'rgba(4,4,4,.2)'},{strokeOpacity:Infinity},{strokeWidth:-1},{fillEnabled:'false'}, {textOpacity:-.01}]){
   assert.throws(()=>checkedNode({...n,...p},'stage-two'),JSON.stringify(p))
 }
})

test('复制连线/笔刷兼容样式时保留连线两端、压力点和笔迹断口；整批遇锁不产生一半变更',async()=>{
 const {formatSource,formatApply}=await import('../src/canvas/formatBrush.ts'),{buildSelectionIndex}=await import('../src/canvas/selectionGeometry.ts'),{createEdge}=await import('../src/canvas/edges.ts')
 const b='stage-two',g=createNode('stroke',b,{x:45,y:-60,width:155,height:85},2)
 const before={...g,paths:[[{x:24,y:23,p:.25},{x:45,y:38,p:.78}],[{x:81,y:40,p:.34},{x:123,y:52,p:.65}]],brush:{...g.brush,pressure:true,sensitivity:.6}}
 const sample={...createNode('stroke',b,{x:-230,y:-80,width:90,height:80},9),brush:{...g.brush,color:'#794976',width:4,opacity:.42}}
 const locked={...before,id:'locked-test',locked:true},index=buildSelectionIndex([before,sample,locked],[])
 const source=formatSource(sample),initial=structuredClone(before)
 const r=formatApply(index,source,[before.id],[]);assert.ok(r.mutation,'compatible');assert.equal(r.mutation.changes.length,1)
 const n=r.mutation.changes[0].after;checkedNode(n,b)
 assert.deepEqual(before,initial,'source record not mutated');assert.deepEqual(n.paths,before.paths)
 for(const k of ['id','x','y','height','width','z'])assert.equal(n[k],before[k],k)
 assert.equal(n.brush.color,sample.brush.color)
 const no=formatApply(index,source,[before.id,locked.id],[]);assert.ok(no.reason&&!no.mutation,'same transaction rejected, no partial application')
 const ep=(x,y)=>({kind:'point',x,y}),a={...createEdge(b,ep(-250,25),ep(-172,41)),label:'内轮廓',stroke:'#cb623f',strokeWidth:7,dash:true},dest={...createEdge(b,ep(72,-15),ep(125,30)),label:'轴线注释'}
 const e=formatApply(buildSelectionIndex([],[a,dest]),formatSource(a),[],[dest.id]).mutation.edgeChanges[0].after
 for(const k of ['id','from','to','label'])assert.deepEqual(e[k],dest[k],k);assert.equal(e.stroke,a.stroke);assert.equal(e.dash,true)
})
