// A synthetic civilian engineering drawing, generated and stored as a real local
// PNG. No external font, document, photograph or mechanical design is required.
import {profile} from './browserProfile.mjs'
import {fixturePage} from './reminderFixture.mjs'
import {attachService} from './canvasBoardManagementHelpers.mjs'
import {openBoard} from './canvasExportQaHelpers.mjs'
export async function storyBoard(t){
 const session=await profile(t,1440,false),p=session.page
 await p.setViewportSize({width:1440,height:900});await p.emulateMedia({colorScheme:'light',reducedMotion:'reduce'})
 await fixturePage(p);await attachService(p)
 const ids=await p.evaluate(async()=>{
  const b=await ops.createBoard('轴承座 · 装配校核'),g=ops.createGroup(b.id,'右侧安装面注记'),nodes=[],ids={board:b.id,group:g.id}
  const put=(key,kind,x,y,width,height,extra={})=>{const n={...ops.createNode(kind,b.id,{x,y,width,height},nodes.length+1),...extra};nodes.push(n);ids[key]=n.id;return n}
  const c=document.createElement('canvas');c.width=1150;c.height=760
  const a=c.getContext('2d');a.scale(2.5,2.5);a.fillStyle='#f4f7f4';a.fillRect(0,0,460,304)
  const line=(p,color='#526d73',width=.8,dashes=[])=>{a.save();a.strokeStyle=color;a.lineWidth=width;a.setLineDash(dashes);a.beginPath();for(let i=0;i<p.length;i++)i?a.lineTo(...p[i]):a.moveTo(...p[i]);a.stroke();a.restore()}
  const text=(str,x,y,size=8,color='#426168',bold=400)=>{a.fillStyle=color;a.font=bold+' '+size+'px sans-serif';a.fillText(str,x,y)}
  for(let x=0;x<=460;x+=12)line([[x,0],[x,304]],'#dfe8e4',.35)
  for(let y=0;y<=304;y+=12)line([[0,y],[460,y]],'#dfe8e4',.35)
  a.strokeStyle='#a2b7af';a.lineWidth=.8;a.strokeRect(8,8,444,288)
  text('PLATE  04     /     SECTION  A-A',24,31,9,'#215951',650)
  text('PILLOW BLOCK   •   FRONT ELEVATION',24,278,8,'#315c65',650)
  // A front elevation of a generic bearing support with mounting feet.
  a.fillStyle='#d3e4df';a.strokeStyle='#304f59';a.lineWidth=2.2;a.beginPath();a.moveTo(67,228);a.lineTo(67,215);a.lineTo(104,205);a.lineTo(126,180);a.lineTo(142,130);a.bezierCurveTo(151,84,181,64,217,64);a.bezierCurveTo(252,64,282,84,292,130);a.lineTo(308,180);a.lineTo(330,205);a.lineTo(370,215);a.lineTo(370,228);a.closePath();a.fill();a.stroke()
  a.fillStyle='#c0d7ce';a.fillRect(61,225,314,14);a.strokeRect(61,225,314,14)
  for(const [r,w] of [[61,2.3],[49,1.25],[38,1.35]]){a.beginPath();a.arc(217,144,r,0,2*Math.PI);a.fillStyle=r===61?'#e4eeea':r===49?'#d5e2dd':'#f6f8f3';a.fill();a.strokeStyle='#31535b';a.lineWidth=w;a.stroke()}
  for(const [x,y] of [[105,214],[330,214],[173,92],[261,92],[177,192],[257,192]]){a.beginPath();a.arc(x,y,3.3,0,Math.PI*2);a.fillStyle='#6c8b88';a.fill()}
  line([[67,243],[67,258]],'#6e8581');line([[370,242],[370,258]],'#6e8581');line([[68,253],[369,253]],'#6e8581')
  line([[71,251],[67,253],[71,255]],'#6e8581');line([[366,251],[370,253],[366,255]],'#6e8581');text('180',206,251,9)
  line([[217,64],[217,207]],'#6e8581',.6,[4,3]);text('REV   B',390,279,8,'#47776d',650)
  const blob=await new Promise(ok=>c.toBlob(ok,'image/png')),asset={id:crypto.randomUUID(),boardId:b.id,width:c.width,height:c.height,mime:'image/png',bytes:blob.size,blob,preview:blob}
  put('paper','image',-342,-156,460,304,{assetId:asset.id,alt:'轴承座正视参考图 · 合成底图',locked:true})
  const label=(key,x,y,w,h,txt,size,color='#36535c',extra={})=>put(key,'text',x,y,w,h,{text:txt,fontSize:size,color,showBorder:false,showBackground:false,...extra})
  label('title',-344,-223,475,58,'轴承座  /  装配校核',27,'#243e46',{bold:true})
  label('annot',-337,161,330,49,'A–A  轴孔与中心线复核',16,'#264d49',{showBorder:true,showBackground:true,borderColor:'#809f91',backgroundColor:'#e8f1e9'})
  const mind=(key,x,y,w,h,txt,props={})=>put(key,'mind',x,y,w,h,{text:txt,fontSize:13,fill:'#deeee6',color:'#214b43',...props})
  const head=mind('mindRoot',148,-146,135,55,'校核流程')
  mind('mind1',196,-59,130,56,'孔径复核',{parentId:head.id,order:0})
  mind('mind2',196,18,130,56,'同轴复核',{parentId:head.id,order:1})
  label('group1',139,128,196,40,'安装面 / 微调',15,'#765c3e',{bold:true,groupId:g.id})
  label('group2',144,165,179,33,'定位台阶  +2°',12,'#786a57',{groupId:g.id})
  const ink=put('ink','stroke',-310,226,175,37);ink.brush={...ink.brush,width:3.5,smoothing:0,pressure:true,color:'#ab6650',seed:42}
  ink.paths=[[{x:5,y:20,p:.25},{x:26,y:17,p:.4},{x:51,y:19,p:.58},{x:77,y:11,p:.7},{x:100,y:15,p:.8},{x:135,y:13,p:.58},{x:166,y:15,p:.35}]]
  label('far',6086,4520,238,61,'远端材料备注 · 铸铁',15)
  await ops.commitScene(b.id,b.revision,{changes:nodes.map(after=>({before:null,after})),groupChanges:[{before:null,after:g}],assets:[asset]})
  return ids
 })
 await openBoard(p,ids.board);return {...session,ids}
}
