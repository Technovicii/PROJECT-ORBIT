import assert from 'node:assert/strict'
import { test } from 'node:test'
import { profile } from './browserProfile.mjs'
import { attachService, dbSnapshot, op } from './canvasBoardManagementHelpers.mjs'

async function setup(t) {
  const {page,tab}=await profile(t,1100,false)
  await attachService(page,true)
  return {p:page,tab}
}

test('真实 V5/native50 → V7/native70 不改表/旧行，保留编组和排序；旧打开请求拒绝',async t=>{
  const {p}=await setup(t)
  await p.evaluate(async()=>{
    const q=indexedDB.open('orbit.canvas',50)
    q.onupgradeneeded=()=>{
      const d=q.result, key=(table,pk,...indexes)=>{
        const o=d.createObjectStore(table,{keyPath:pk})
        for(const index of indexes)o.createIndex(index,index,{multiEntry:index==='nodeIds'})
        return o
      }
      key('boards','id','updatedAt','deletedAt').put({id:'prior',title:'旧板',revision:'from-v5',createdAt:1,updatedAt:2})
      key('views','boardId').put({boardId:'prior',cx:-33,cy:4,scale:2,updatedAt:0,writer:''})
      const n=key('nodes','id','boardId','assetId','parentId','groupId')
      for(let i=0;i<2;i++)n.put({...ops.createNode('note','prior',{x:i*20,y:0},i+2),groupId:'old-group',text:'参考'+i})
      key('edges','id','boardId','nodeIds','groupId')
      key('assets','id','boardId')
      key('groups','id','boardId').put({id:'old-group',boardId:'prior',revision:'g',name:'旧编组'})
      key('thumbnails','boardId').put({boardId:'prior',contentRevision:'from-v5',blob:new Blob(['cached'])})
    }
    await new Promise((ok,no)=>{q.onsuccess=()=>{q.result.close();ok()};q.onerror=()=>no(q.error)})
  })
  const before=await dbSnapshot(p),loaded=await op(p,'loadScene','prior')
  assert.deepEqual(await dbSnapshot(p),before)
  assert.equal(loaded.nodes.length,2);assert.equal(loaded.groups[0].name,'旧编组')
  const version=await p.evaluate(async()=>{
    const old=await new Promise(r=>{const q=indexedDB.open('orbit.canvas',50);q.onerror=()=>r(q.error.name);q.onsuccess=()=>{q.result.close();r('opened')}})
    return [old,(await indexedDB.databases()).find(db=>db.name==='orbit.canvas').version]
  })
  assert.deepEqual(version,['VersionError',70])
})

test('可编辑笔迹：独占调用者输入，点列内容 CAS；分段、压感、种子、组跨复制/彻底删除保留',async t=>{
  const {p}=await setup(t)
  const r=await p.evaluate(async()=>{
    const b=await ops.createBoard('合成旧稿'), s=ops.createSceneSession(await ops.loadScene(b.id))
    const n=ops.createNode('stroke',b.id,{x:-40,y:5,width:34,height:22},7)
    n.brush={...n.brush,kind:'pencil',color:'#778899',width:4,pressure:true,opacity:.65,seed:0xfffffff1}
    n.paths=[[{x:2,y:2,p:.25},{x:11,y:18,p:.73}],[{x:28,y:7,p:.8}]]
    const expected=structuredClone(n)
    const promise=s.execute({changes:[{before:null,after:n}]})
    n.paths[0][0].p=.99;n.brush.color='#123456'
    if(!await promise)throw s.snapshot().error
    const a=s.snapshot().nodes[0], actual=await ops.loadScene(b.id)
    if(!ops.nodeEqual(a,actual.nodes[0]))throw Error('round-trip CAS failed')
    // The same revision cannot authorize a before-image with different geometry.
    const wrong=structuredClone(a)
    wrong.paths[0][0].p=.03
    let denied=false
    try{await ops.commitScene(b.id,actual.board.revision,{changes:[{before:wrong,after:{...a,x:91}}]})}catch(e){denied=/没有覆盖/.test(String(e))}
    const g=ops.createGroup(b.id,'批注'), other={...ops.createNode('note',b.id,{x:30,y:20}),groupId:g.id}
    if(!await s.execute({changes:[{before:a,after:{...a,groupId:g.id}},{before:null,after:other}],groupChanges:[{before:null,after:g}]}))throw s.snapshot().error
    const original=s.snapshot().nodes.find(v=>v.kind==='stroke')
    if(!await s.execute({changes:[{before:original,after:null}]}))throw s.snapshot().error
    const dissolved=s.snapshot().groups.length
    if(!await s.undo()||!await s.redo()||!await s.undo())throw s.snapshot().error
    const grouped=await ops.loadScene(b.id), copy=await ops.copyBoard(b.id,grouped.board.revision)
    const cp=await ops.loadScene(copy.id),shallow=cp.nodes.find(v=>v.kind==='stroke')
    const restored=await ops.restoreBoard(b.id,(await ops.trashBoard(b.id,grouped.board.revision)).revision)
    await ops.purgeBoard(b.id,(await ops.trashBoard(b.id,restored.revision)).revision)
    const preserved=await ops.loadScene(copy.id)
    return {expected,a,denied,dissolved,group:g.id,id:shallow.id,g:shallow.groupId,groupName:cp.groups[0].name,final:preserved.nodes.find(v=>v.kind==='stroke')}
  })
  assert.equal(r.denied,true);assert.equal(r.a.brush.color,r.expected.brush.color)
  assert.deepEqual(r.a.paths,r.expected.paths);assert.equal(r.dissolved,0);assert.equal(r.groupName,'批注')
  assert.notEqual(r.id,r.a.id);assert.notEqual(r.g,r.group)
  for(const k of ['brush','paths','x','y','z','width','height'])assert.deepEqual(r.final[k],r.expected[k],k)
})

test('原子拒绝错误笔刷/坐标/断点及普通线锚定笔迹，原板和版本不变',async t=>{
  const {p}=await setup(t)
  const result=await p.evaluate(async()=>{
    const b=await ops.createBoard(),n=ops.createNode('stroke',b.id,{x:0,y:0}),change=after=>({before:null,after})
    const inputs=[{...n,paths:[[{x:.5,y:1,p:.5}]]},{...n,paths:[]},{...n,paths:[[]]},{...n,paths:[[{x:-1,y:1,p:1}]]},
      {...n,paths:[[{x:1,y:3,p:.5}]]},{...n,paths:[[{x:1,y:1,p:NaN}]]},{...n,brush:{...n.brush,version:2}},
      {...n,brush:{...n.brush,seed:-1}},{...n,brush:{...n.brush,width:129}},{...n,paths:[Array(ops.maxInkPoints+1).fill({x:1,y:1,p:1})]}]
    let rejected=0
    for(const bad of inputs)try{await ops.commitScene(b.id,b.revision,{changes:[change(bad)]})}catch(e){if(!String(e).includes('对象记录异常'))throw e;rejected++}
    const edge=ops.createEdge(b.id,{kind:'node',nodeId:n.id,anchor:'auto'},{kind:'point',x:42,y:1})
    let bound=''
    try{await ops.commitScene(b.id,b.revision,{changes:[change(n)],edgeChanges:[change(edge)]})}catch(e){bound=String(e)}
    const scene=await ops.loadScene(b.id)
    return {rejected,bound,empty:!scene.nodes.length&&!scene.edges.length,revision:scene.board.revision===b.revision}
  })
  assert.equal(result.rejected,10);assert.match(result.bound,/不能作为连线锚点/);assert.ok(result.empty&&result.revision)
})

test('按 UTF-8 实际差量计费、超预算拒绝整笔、裁剪旧步/撤销分叉且字节上限包含 redo',async t=>{
  const {p}=await setup(t)
  const r=await p.evaluate(async()=>{
    const b=await ops.createBoard(),s=ops.createSceneSession(await ops.loadScene(b.id),undefined,3000)
    const add=async(label)=>{
      const n={...ops.createNode('stroke',b.id,{x:0,y:0}),displayName:label}
      if(!await s.execute({changes:[{before:null,after:n}]}))throw s.snapshot().error
      return s.snapshot().nodes.find(v=>v.id===n.id)
    }
    const one=await add('第一笔合成数据'),first=s.historyUsage()
    const bytes=new TextEncoder().encode(JSON.stringify({changes:[{before:null,after:one}],edgeChanges:[],groupChanges:[]})).length
    for(let i=0;i<15;i++)await add('新笔迹'+i)
    const retained=s.historyUsage(),pre=s.snapshot().board.revision
    const tooLarge=ops.createNode('stroke',b.id,{x:0,y:0,width:99,height:99})
    tooLarge.paths=[Array.from({length:200},(_,i)=>({x:1+i%96,y:5,p:.36}))]
    const accepted=await s.execute({changes:[{before:null,after:tooLarge}]})
    const unchanged=!(await ops.loadScene(b.id)).nodes.some(n=>n.id===tooLarge.id) && s.snapshot().board.revision===pre
    const err=String(s.snapshot().error),failed=s.historyUsage()
    s.discard()
    let undos=0;while(await s.undo())undos++
    const reversed=s.historyUsage()
    if(!await s.redo())throw s.snapshot().error
    await add('撤销后新分叉')
    return {first,bytes,retained,accepted,err,unchanged,failed,undos,reversed,branch:s.historyUsage()}
  })
  assert.equal(r.bytes,r.first.bytes);assert.equal(r.first.undo,1)
  assert.ok(r.retained.undo>0&&r.retained.undo<16&&r.retained.bytes<=3000)
  assert.equal(r.accepted,false);assert.match(r.err,/超出单步撤销容量/);assert.equal(r.unchanged,true)
  assert.deepEqual(r.retained,r.failed);assert.equal(r.undos,r.retained.undo)
  assert.equal(r.reversed.redo,r.undos);assert.equal(r.reversed.bytes,r.retained.bytes)
  assert.equal(r.branch.redo,0);assert.ok(r.branch.bytes<=3000)
})
