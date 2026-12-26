// Synthetic scenes are seeded through the production Canvas service. Every
// action under test is performed on the actual built app, with no network.
import assert from 'node:assert/strict'
import { fixturePage } from './reminderFixture.mjs'
import { attachService } from './canvasBoardManagementHelpers.mjs'
import { button, start, open, idleFrame, named, surface } from './canvasBrowserHelpers.mjs'
import { point, clickWorld, dragScreen } from './canvasElementHelpers.mjs'

export async function boardFixture(p,scenario) {
  await fixturePage(p); await attachService(p)
  const ids = await p.evaluate(async scenario=>{
    const board=await ops.createBoard({'truck':'卡车方案对比板','paths':'路径与框选',
      'layers':'参考图层','stress':'1,000 个对象 · 局部编排','touch':'触控编排','swatches':'隐藏图层预览'}[scenario])
    const nodes=[], edges=[], assets=[], ids={board:board.id}
    const node=(key,kind,x,y,width,height,props={})=>{
      const n={...ops.createNode(kind,board.id,{x,y,width,height},nodes.length+1),...props}
      nodes.push(n);ids[key]=n.id;return n
    }
    const ep=(n,anchor='auto')=>({kind:'node',nodeId:n.id,anchor})
    const edge=(key,from,to,props={})=>{
      const e={...ops.createEdge(board.id,from,to),...props};edges.push(e);ids[key]=e.id
    }
    if(scenario==='truck') {
      const palette=['#326c7d','#b77839','#728f63']
      for(const [i,color] of palette.entries()){
        const c=document.createElement('canvas');c.width=240;c.height=128
        const g=c.getContext('2d');g.fillStyle='#dfebec';g.fillRect(0,0,240,128)
        g.fillStyle='#adbbb9';g.fillRect(0,91,240,37)
        g.fillStyle=color;g.fillRect(12,37,131,48);g.fillRect(148,45,57,40)
        g.fillStyle='#344a55';g.fillRect(156,47,28,16)
        for(const x of [37,121,182]){g.beginPath();g.arc(x,88,12,0,2*Math.PI);g.fill()}
        const blob=await new Promise(r=>c.toBlob(r,'image/png'))
        const asset={id:crypto.randomUUID(),boardId:board.id,blob,preview:blob,mime:blob.type,width:c.width,height:c.height,bytes:blob.size}
        assets.push(asset)
        node('pic'+i,'image',[-340,-90,145][i],[-100,-62,-83][i],[105,130,155][i],[56,69,83][i],{assetId:asset.id,alt:['设计 A','设计 B','设计 C'][i]})
      }
      node('title','text',-340,-210,340,52,{text:'车型方案比较',bold:true})
      node('background','note',-300,140,180,80,{text:'背景色样 · 比较基准',fill:'#d6e7ff'})
    }
    if(scenario==='swatches'){
      node('magenta','shape',-170,-70,130,90,{fill:'#f000e0',stroke:'#f000e0'})
      node('blue','shape',65,-70,130,90,{fill:'#1044fe',stroke:'#1044fe'})
    }
    if(scenario==='paths'){
      edge('diagonal',{kind:'point',x:-50000,y:-25000},{kind:'point',x:50000,y:25000},{arrow:'none'})
      node('ring','shape',85,-220,150,100,{shape:'ellipse',fill:'transparent',stroke:'#477585',strokeWidth:4})
    }
    if(scenario==='layers'){
      const a=node('a','note',-300,-95,120,85,{text:'外形比较'})
      const b=node('b','note',-80,-55,130,68,{text:'功能标注',fill:'#c9efde'})
      const c=node('c','shape',230,135,80,65,{text:'外部项',fill:'#d6e7ff'})
      edge('internal',ep(a,'right'),ep(b,'left'),{label:'内部箭头'})
      edge('external',ep(b,'right'),ep(c,'top'),{label:'外部关联'})
    }
    if(scenario==='touch'){
      node('a','note',-90,-68,70,49,{text:'外观'});node('b','note',23,32,70,49,{text:'轮胎',fill:'#c9efde'})
    }
    if(scenario==='stress'){
      for(let i=0;i<1000;i++){
        const local=i<100, j=local?i:i-100
        node('n'+i,'shape',(local?-300:2000)+(j% (local?10:30))*32,(local?-160:-300)+Math.floor(j/(local?10:30))*32,24,24,{shape:'rectangle',fill:'#c9efde'})
      }
    }
    await ops.commitScene(board.id,board.revision,{changes:nodes.map(after=>({before:null,after})),edgeChanges:edges.map(after=>({before:null,after})),assets})
    return ids
  },scenario)
  await start(p);await open(p,ids.board);await named(p).waitFor()
  if(await button(p,'关闭操作提示').isVisible())await button(p,'关闭操作提示').click()
  await idleFrame(p);return ids
}
export async function dbRows(p) {
  return p.evaluate(async()=>{
    const request=q=>new Promise((yes,no)=>{q.onsuccess=()=>yes(q.result);q.onerror=()=>no(q.error)})
    const db=await request(indexedDB.open('orbit.canvas'))
    try{
      const names=['boards','nodes','edges','groups'],tx=db.transaction(names)
      const values=await Promise.all(names.map(k=>request(tx.objectStore(k).getAll())))
      return Object.fromEntries(names.map((k,i)=>[k,values[i]]))
    } finally {db.close()}
  })
}
export async function untilRows(p,predicate,msg){
  const deadline=Date.now()+12000
  let rows
  do{rows=await dbRows(p);if(predicate(rows))return rows;await p.waitForTimeout(24)}while(Date.now()<deadline)
  assert.fail(msg+' (nodes='+rows.nodes.length+', groups='+rows.groups.length+', edges='+rows.edges.length+')')
}
export const get=(rows,id)=>rows.nodes.find(n=>n.id===id)
export const boxXY=n=>[n.x,n.y,n.width,n.height]
export const worldBox=(p,x1,y1,x2,y2)=>Promise.all([point(p,x1,y1),point(p,x2,y2)])
export async function marquee(p,x1,y1,x2,y2,onMove){
  const [a,b]=await worldBox(p,x1,y1,x2,y2);await p.mouse.move(a.x,a.y);await p.mouse.down()
  try{await p.mouse.move(b.x,b.y,{steps:10});await idleFrame(p);if(onMove)await onMove()}
  finally{await p.mouse.up();await idleFrame(p)}
}
export async function toggle(p,x,y){await p.keyboard.down('Shift');try{await clickWorld(p,x,y)}finally{await p.keyboard.up('Shift')}}
export async function move(p,x,y,dx,dy,steps=10){const [a,b]=await worldBox(p,x,y,x+dx,y+dy);await dragScreen(p,a,b,steps)}
export async function key(p,chord){await surface(p).focus();await p.keyboard.press(chord);await idleFrame(p)}
export async function comparePositions(p,expected,ids){
  const now=await dbRows(p)
  for(const id of ids)assert.deepEqual(boxXY(get(now,id)),boxXY(get(expected,id)),'world box '+id)
}
