// Synthetic boards only. All seed rows and assets go through the same validation,
// bounds and transaction used by the app; viewer actions use the built UI.
import {profile} from './browserProfile.mjs'
import {fixturePage} from './reminderFixture.mjs'
import {attachService} from './canvasBoardManagementHelpers.mjs'
import {button,start,open,named,idleFrame} from './canvasBrowserHelpers.mjs'

export async function navPage(t,scenario='navigate',width=1440){
 const session=await profile(t,width,false),p=session.page
 await p.setViewportSize({width,height:width===320?720:900})
 await p.emulateMedia({colorScheme:width===320?'dark':'light',reducedMotion:'reduce'})
 await fixturePage(p);await attachService(p)
 const ids=await p.evaluate(async scenario=>{
  const b=await ops.createBoard({navigate:'工艺检查 · 导航验收',menu:'设计评审 · 快捷操作',perf:'千对象 · 混合性能样板',blank:'空板定位验收'}[scenario])
  const nodes=[],edges=[],assets=[],ids={board:b.id},add=(key,kind,x,y,w,h,values={})=>{
    const n={...ops.createNode(kind,b.id,{x,y,width:w,height:h},nodes.length+1),...values}
    nodes.push(n);if(key)ids[key]=n.id;return n
  },edge=(key,from,to,props={})=>{const e={...ops.createEdge(b.id,from,to),...props};edges.push(e);if(key)ids[key]=e.id;return e},pt=(x,y)=>({kind:'point',x,y})
  if(scenario==='navigate'){
   add('text','text',-340,-128,210,60,{text:'检验基准 · 普通文本'})
   add('near','note',-64,28,180,85,{text:'局部说明：型面复核'})
   add('far','note',-25320,-18110,185,90,{text:'检验基准 · 远处便签'})
   add('hidden','text',10600,15100,155,70,{text:'检验基准 · 隐藏图层',hidden:true})
   const r=add('root','mind',1350,-1090,178,75,{text:'折叠的工艺树',collapsed:true})
   add('child','mind',1650,-1120,183,70,{parentId:r.id,text:'检验基准 · 折叠节点'})
   add('infinite','geometry',-200,-18,75,23,{geometryKind:'line'})
   edge('edge',pt(-170,-125),pt(-60,-25),{label:'检验基准 · 外部连线'})
  }else if(scenario==='menu'){
   add('one','text',-310,-128,180,63,{text:'基准标注甲'});add('two','note',-35,-15,155,75,{text:'工艺标注乙',fill:'#c9efde'})
   add('third','shape',-270,107,93,66,{text:'丙',fill:'#e1def1'})
   add('locked','text',102,129,128,58,{text:'保护图层',locked:true})
  }else if(scenario==='perf'){
   for(let i=0;i<5;i++){
    const c=document.createElement('canvas');c.width=128;c.height=96;const g=c.getContext('2d')
    g.fillStyle=['#c2e7de','#dae5f8','#e9dbf3','#f8e0c6','#f1d8df'][i];g.fillRect(0,0,128,96);g.strokeStyle='#355e63';g.lineWidth=3;g.strokeRect(23,25,74,40);g.beginPath();g.arc(55,45,15,0,Math.PI*2);g.stroke()
    const blob=await new Promise(r=>c.toBlob(r,'image/png'));assets.push({id:crypto.randomUUID(),boardId:b.id,blob,preview:blob,mime:'image/png',width:128,height:96,bytes:blob.size})
   }
   const mind=[]
   for(let i=0;i<1000;i++){
    // A coprime permutation mixes kinds around the local and remote spatial clusters.
    const k=(i*137)%1000,local=i<80,j=local?i:i-80
    let x=local?-470+(j%10)*98:((j%2?1:-1)*(3500+(j%41)*174)),y=local?-40+Math.floor(j/10)*75:((j%3?1:-1)*(1750+Math.floor(j/41)*174))
    const label='方案记录 '+String(i).padStart(4,'0')
    if(i===0){add('rotate','text',-265,-155,170,55,{text:'轴线标注 · 可旋转',bold:true});continue}
    if(k<260){if(k===1){x=26000;y=-19300}
      add(k===1?'probe':null,'text',x,y,90,36,{text:k===1?'远端唯一样本标签':label,fontSize:14})}
    else if(k<390)add(null,'note',x,y,76,52,{text:label,fill:'#c1e8dc',fontSize:13})
    else if(k<545)add(null,'shape',x,y,68,45,{shape:['rectangle','diamond','ellipse'][i%3],fill:'#e6dff1',text:''})
    else if(k<645){const n=add(null,'mind',x,y,96,54,{text:label,fontSize:13,fill:'#dce6f7',color:'#263d58'})
      if(mind.length%4){n.parentId=mind[mind.length-mind.length%4].id;n.order=mind.length%4-1}mind.push(n)}
    else if(k<865)add(null,'geometry',x,y,78,33,{geometryKind:k%31===0?'line':k%37===0?'ray':'segment',stroke:'#547e94',strokeWidth:3})
    else if(k<985){
     const long=k===865,w=long?1380:81,h=long?76:52,n=add(long?'long':null,'stroke',x,y,w,h),len=long?4096:8
     n.brush={...n.brush,width:2.5,smoothing:.25,pressure:true,sensitivity:.52,color:'#76546f'}
     n.paths=[Array.from({length:len},(_,j)=>({x:3+j/(len-1)*(w-6),y:h/2+Math.sin(j/(long?16:1.7))*h*.28,p:.5+.36*Math.sin(j/(long?23:1.3))}))]
     n.basePaths=structuredClone(n.paths)
    }else add(null,'image',x,y,80,60,{assetId:assets[i%5].id,alt:'合成零件参照 '+i})
   }
   for(let i=0;i<80;i++){const a=nodes[(i*17)%nodes.length],c=nodes[(i*31+19)%nodes.length];edge(null,pt(a.x,a.y),pt(c.x+45,c.y+17),{path:['straight','curve','elbow'][i%3],label:i%8===0?'关联记录 '+i:''})}
  }
  if(nodes.length||edges.length)await ops.commitScene(b.id,b.revision,{changes:nodes.map(after=>({before:null,after})),edgeChanges:edges.map(after=>({before:null,after})),assets})
  return ids
 },scenario)
 await start(p);await open(p,ids.board);await named(p).waitFor();if(await button(p,'关闭操作提示').isVisible())await button(p,'关闭操作提示').click()
 await idleFrame(p);return {...session,ids}
}
