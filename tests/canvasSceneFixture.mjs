// Bundled only by the test harness; uses production validation and transactions.
import { createBoard,loadScene } from '../src/canvas/storage.ts'
import { createNode } from '../src/canvas/nodes.ts'
import { createSceneSession } from '../src/canvas/commands.ts'
import { prepareCanvasImage } from '../src/canvas/imageAssets.ts'
export async function seed(){
  const a=await createBoard('500 对象性能样板'),b=await createBoard('空白对照')
  const session=createSceneSession(await loadScene(a.id))
  const changes=[],assets=[]
  for(let i=0;i<500;i++){
    // 10 columns by 50 rows, mostly outside the viewport at 100%.
    // All 20 picture assets near the initial screen and in adjacent rows.
    const x=(i%10)*260-1170,y=Math.floor(i/10)*200-350,kind=i<20?'image':i%3===0?'note':i%3===1?'text':'shape'
    const n=createNode(kind,a.id,{x,y,width:200,height:kind==='image'?130:150},i)
    if(n.kind==='image'){
      const c=document.createElement('canvas');c.width=320;c.height=208
      const ctx=c.getContext('2d');ctx.fillStyle=`hsl(${i*15} 38% 65%)`;ctx.fillRect(0,0,c.width,c.height)
      ctx.fillStyle='#304051';ctx.fillRect(35,45+i,250,95);ctx.fillStyle='#e0e8e8';ctx.fillText('Synthetic reference '+i,45,60+i)
      const file=await new Promise(r=>c.toBlob(r,'image/png'))
      const asset={...await prepareCanvasImage(file),id:crypto.randomUUID(),boardId:a.id};assets.push(asset);n.assetId=asset.id;n.alt='合成图片 '+i
    }else n.text='合成对象 '+i
    changes.push({before:null,after:n})
  }
  if(!await session.execute({changes,assets}))throw session.snapshot().error ?? Error('fixture commit failed')
  return {a:a.id,b:b.id}
}
