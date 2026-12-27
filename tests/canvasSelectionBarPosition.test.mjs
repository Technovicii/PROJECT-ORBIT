import test from 'node:test'
import assert from 'node:assert/strict'
import {positionSelectionBar} from '../src/canvas/selectionBarPosition.ts'

const r=(x,y,w,h)=>({left:x,top:y,right:x+w,bottom:y+h})
const safe=(input)=>{
  const out=positionSelectionBar(input),{bar,menu,size}=input
  const footprint=r(out.left,out.top-(out.menuAbove?(menu.height+6):0),
    Math.max(bar.width,menu?.width??0),bar.height+(menu?menu.height+6:0))
  assert.ok(footprint.left>=0&&footprint.top>=0&&footprint.right<=size.width&&footprint.bottom<=size.height,
    JSON.stringify({input,out,footprint}))
  for(const obstacle of [...input.handles,...input.panels])
    assert.ok(footprint.right<=obstacle.left-8 || footprint.left>=obstacle.right+8 ||
      footprint.bottom<=obstacle.top-8 || footprint.top>=obstacle.bottom+8,JSON.stringify({input,out,obstacle}))
  assert.deepEqual(positionSelectionBar(input),out)
  return out
}
const size={width:1440,height:828},bar={width:194,height:44},bounds=r(500,300,160,100)
const handle=r(558,243,44,44)
const base={bounds,size,bar,handles:[handle,r(490,290,20,20)],panels:[]}
test('浮栏优先位于选区上方，预留实际旋转触区（含额外 8px）',()=>{
  const result=safe(base)
  assert.equal(result.placement,'above')
  assert.equal(result.top,243-8-bar.height)
})
test('顶部借位、过宽工具栏、面板占据上方时，找下方或两侧；菜单使用真实展开尺寸',()=>{
  for(const [w,h] of [[1440,820],[900,720],[899,720],[320,640]]){
    const opts={size:{width:w,height:h},bounds:r(w/2-42,22,84,45),bar:{width:Math.min(282,w-16),height:54},
      handles:[r(w/2-22,75,44,44)],panels:[r(0,0,w,16)]}
    assert.equal(safe(opts).placement,'below')
    safe({...opts,menu:{width:Math.min(w-22,250),height:170}})
    safe({...opts,bar:{width:Math.min(w-16,337),height:81}})
  }
  assert.equal(safe({...base,panels:[r(0,0,1440,292)]}).placement,'below')
  assert.equal(safe({...base,menu:{width:250,height:100}}).menuAbove,true)
})
test('超出视口的选区：边缘停靠在未占用的区域；紧凑状态不依赖测量后的工具栏大小',()=>{
  const large={size:{width:320,height:460},bounds:r(-300,-400,900,1200),
    bar:{width:100,height:44},handles:[r(145,22,44,44),r(15,330,45,45)],
    panels:[r(0,0,320,16),r(270,172,50,180),r(0,405,320,55)]}
  for(const w of [100,132,195]){
    const out=safe({...large,bar:{width:w,height:44}})
    assert.equal(out.placement,'dock');assert.equal(out.compact,true)
  }
})
test('画布倍率只影响输入的选区坐标：中央、边、角、小对象或大对象均不覆盖手柄',()=>{
  for(const width of [1440,899,900,320])for(const zoom of [.1,1,4])
    for(const x of [0,width/2,width])for(const y of [0,320,640]){
      const handleX=Math.max(25,Math.min(width-25,x)),handleY=Math.max(25,Math.min(615,y))
      safe({size:{width,height:640},bounds:r(x-28*zoom,y-16*zoom,56*zoom,32*zoom),
        bar:{width:128,height:52},handles:[r(handleX-22,handleY-22,44,44)],panels:[]})
    }
})
test('多面板围出狭窄内部空隙时仍能找到解；无解时优先保护直接操作区',()=>{
  const hole={size:{width:600,height:420},bounds:r(-400,-600,1500,1300),bar:{width:120,height:50},handles:[],
    panels:[r(0,0,600,180),r(0,275,600,145),r(0,180,210,95),r(370,180,230,95)]}
  assert.equal(safe(hole).placement,'dock')
  const packed={...base,panels:[r(0,0,1440,828)]}
  const result=positionSelectionBar(packed)
  assert.ok(result.left+bar.width<=handle.left-8 || result.left>=handle.right+8 ||
    result.top+bar.height<=handle.top-8 || result.top>=handle.bottom+8)
})
test('停靠缝隙的边界可贴线；与独立逐像素穷举比较，不因面板排列丢失可行位置',()=>{
  let seed=66
  const rand=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%n}
  for(let i=0;i<70;i++){
    const size={width:120,height:100},bar={width:30+rand(25),height:18+rand(12)}
    const panels=Array.from({length:4+rand(5)},()=>r(rand(155)-25,rand(130)-20,5+rand(36),5+rand(22)))
    const opts={size,bar,panels,bounds:r(-50,-50,250,200),handles:[]}
    const fits=(x,y)=>panels.every(p=>x+bar.width<=p.left-8||x>=p.right+8||y+bar.height<=p.top-8||y>=p.bottom+8)
    let exists=false
    for(let y=8;!exists&&y<=size.height-bar.height-8;y++)
      for(let x=8;!exists&&x<=size.width-bar.width-8;x++)exists=fits(x,y)
    if(exists)assert.ok(fits(positionSelectionBar(opts).left,positionSelectionBar(opts).top),JSON.stringify(opts))
  }
})
test('4096 个屏内控制点无处可放完整浮栏时仍保护旋转手柄',()=>{
  const point=i=>r(1440*((i*1.618033988749895)%1)-10,800*((i*1.414213562)%1)-10,20,20)
  const rotation=r(670,6,44,44), input={size:{width:1440,height:800},bar:{width:200,height:44},
    bounds:r(-900,-700,3100,3000),handles:[rotation,...Array.from({length:4096},(_,i)=>point(i))],panels:[],rotation}
  const p=positionSelectionBar(input)
  assert.ok(p.left+200<=rotation.left-8||p.left>=rotation.right+8||p.top+44<=rotation.top-8||p.top>=rotation.bottom+8)
})
