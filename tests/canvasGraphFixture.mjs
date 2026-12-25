// Test-only fixture via checked production model + layout + transaction APIs.
import { createBoard,loadScene } from '../src/canvas/storage.ts'
import { createNode } from '../src/canvas/nodes.ts'
import { createEdge } from '../src/canvas/edges.ts'
import { createSceneSession } from '../src/canvas/commands.ts'
import { mindOrganize } from '../src/canvas/mindmap.ts'
export async function seedGraph(){
  const board=await createBoard('200 导图 + 500 关系性能样板')
  const root=createNode('mind',board.id,{x:-270,y:-90},0);root.text='合成研究根节点'
  const mind=[root]
  const orders=new Map()
  for(let i=1;i<200;i++){
    // 100-deep chain plus 99 branches at different depths.
    const parent=i<=100?mind[i-1]:mind[((i-101)*13)%48]
    const box=createNode('mind',board.id,{x:root.x,y:root.y,width:160+i%3*20,height:54+i%4*8},i)
    box.parentId=parent.id;box.order=(orders.get(parent.id)??0);orders.set(parent.id,box.order+1);box.text='合成分支 '+i;mind.push(box)
  }
  const free=createNode('note',board.id,{x:-400,y:200,width:190,height:120},201);free.text='可移动自由节点'
  const records=[...mind,free],layoutStart=performance.now(),layout=mindOrganize(records,root.id),layoutMs=performance.now()-layoutStart
  const byId=new Map(records.map(n=>[n.id,n]));for(const c of layout)if(c.after)byId.set(c.after.id,c.after)
  const nodes=[...byId.values()],changes=nodes.map(n=>({before:null,after:n}))
  const edgeChanges=[]
  for(let i=0;i<500;i++){
    let from={kind:'node',nodeId:mind[i%200].id,anchor:'auto'},to
    if(i%5===0)from={kind:'point',x:-470+i*.25,y:(i%11)*45-220}
    else if(i===1)from={kind:'node',nodeId:free.id,anchor:'right'}
    let index=(i*13+17+Math.floor(i/200))%200
    if(from.kind==='node'&&from.nodeId===mind[index].id)index=(index+1)%200
    to={kind:'node',nodeId:mind[index].id,anchor:'auto'}
    const edge=createEdge(board.id,from,to);edge.path=['straight','elbow','curve'][i%3];edge.dash=i%4===0
    edgeChanges.push({before:null,after:edge})
  }
  const session=createSceneSession(await loadScene(board.id))
  if(!await session.execute({changes,edgeChanges}))throw session.snapshot().error ?? Error('fixture transaction failed')
  return {boardId:board.id,rootId:root.id,freeId:free.id,layoutMs}
}
