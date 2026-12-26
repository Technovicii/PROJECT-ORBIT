// Synthetic records only. Preparation goes through production validation + one transaction;
// subsequent edits use the actual built application and ordinary browser input.
import assert from 'node:assert/strict'
import {profile} from './browserProfile.mjs'
import {fixturePage} from './reminderFixture.mjs'
import {attachService} from './canvasBoardManagementHelpers.mjs'
import {start,open,named,button,idleFrame,surface} from './canvasBrowserHelpers.mjs'
import {node} from './canvasElementHelpers.mjs'
import {dbRows,get} from './canvasV4UiHelpers.mjs'

export async function stylePage(t,scenario='text',width=1440) {
  const session=await profile(t,width,false),p=session.page
  await p.setViewportSize({width,height:width===320?720:900})
  await p.emulateMedia({colorScheme:width===320?'dark':'light',reducedMotion:'reduce'})
  await fixturePage(p);await attachService(p)
  const ids=await p.evaluate(async scenario=>{
    const b=await ops.createBoard(['mind','gallery'].includes(scenario)?'结构评审 · 节点形状':scenario==='brush'?'工艺标注 · 格式复用':'尺寸标注 · 纯文字与取色')
    const nodes=[],edges=[],ids={board:b.id},add=(key,kind,x,y,w,h,props={})=>{
      const n={...ops.createNode(kind,b.id,{x,y,width:w,height:h},nodes.length+1),...props}
      nodes.push(n);ids[key]=n.id;return n
    }
    if(scenario==='gallery'){
      const shapes=['rectangle','rounded','circle','ellipse','triangle','diamond','parallelogram','trapezoid','pentagon','hexagon','capsule','cloud','star','bubble','cylinder']
      const labels=['矩形','圆角矩形','圆形','椭圆','三角形','菱形','平行四边形','梯形','五边形','六边形','胶囊形','云朵','星形','对话气泡','圆柱体']
      const fill=['#dae9e8','#e8def2','#fae3c6','#d9e5f9','#f3d8dc']
      for(const [i,shape] of shapes.entries()){
        const w=shape==='circle'?155:225,h=shape==='circle'?155:145
        add('m'+i,'mind',-596+(i%5)*244+(225-w)/2,-230+Math.floor(i/5)*178,w,h,
          {text:labels[i],mindShape:shape,fontSize:14,fillEnabled:i!==5,fill:fill[i%5],color:'#244252',stroke:'#557d83',strokeWidth:2})
      }
    }else if(scenario==='mind'){
      const r=add('root','mind',-330,-110,190,75,{text:'结构评审'})
      const c=add('child','mind',-50,-110,190,75,{parentId:r.id,text:'围绕工艺精度与连接要求确定可行方案并复核装配可靠性',fill:'#c9efde',color:'#214c42'})
      add('grand','mind',210,-110,150,65,{parentId:c.id,text:'实施记录',fill:'#d6e7ff',color:'#214c42'})
      const e=ops.createEdge(b.id,{kind:'node',nodeId:c.id,anchor:'right'},{kind:'point',x:240,y:205})
      edges.push({...e,label:'外部依据',path:'straight'});ids.edge=e.id
    }else if(scenario==='brush'){
      add('source','text',-330,-128,160,64,{text:'源样式',bold:true,color:'#84466c',fontSize:28})
      add('target','text',-85,-90,180,75,{text:'文字保持不变',color:'#214c42',fontSize:16})
      add('other','text',-150,70,152,55,{text:'另一个标注',color:'#224884',fontSize:18})
      add('locked','text',55,80,153,65,{text:'锁定基准',locked:true,color:'#2d6146',fontSize:16})
    }else{
      add('underlay','shape',-320,-145,375,190,{shape:'rectangle',fill:'#bce5de',stroke:'#31766d',strokeWidth:2,locked:true})
      add('text','text',-264,-94,245,84,{text:'主轴 Φ52',fontSize:26,color:'#1a443f',showBorder:false,showBackground:false,borderColor:'#965046',borderWidth:4,borderOpacity:1,backgroundColor:'#f2d9ad',backgroundOpacity:1})
      add('swatch','shape',-210,115,120,58,{fill:'#a53865',stroke:'#a53865'})
    }
    await ops.commitScene(b.id,b.revision,{changes:nodes.map(after=>({before:null,after})),edgeChanges:edges.map(after=>({before:null,after}))})
    return ids
  },scenario)
  await start(p);await open(p,ids.board);await named(p).waitFor()
  if(await button(p,'关闭操作提示').isVisible())await button(p,'关闭操作提示').click()
  await idleFrame(p)
  return {...session,ids}
}
export async function pickNode(p,id){
  // Center can sit on the text/safe-area child instead of the outer SVG: exercise real hit testing.
  const el=node(p,id);await el.waitFor();const r=await el.boundingBox();assert.ok(r)
  await p.mouse.click(r.x+r.width/2,r.y+r.height/2);await idleFrame(p)
}
export async function textProp(p,id){
  await pickNode(p,id)
  if(!await button(p,'收起属性面板').isVisible())await button(p,'对象属性').click()
}
export const readNode=async(p,id)=>get(await dbRows(p),id)
export async function reload(p){await p.reload();await surface(p).waitFor({timeout:45000});await idleFrame(p)}
export const identity=n=>[n.id,n.parentId,n.order,n.collapsed,n.text]
