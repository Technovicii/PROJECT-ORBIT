import assert from 'node:assert/strict'
import { test } from 'node:test'
import { profile } from './browserProfile.mjs'
import { attachService, dbSnapshot, graphBoard, op } from './canvasBoardManagementHelpers.mjs'

async function setup(t) {
  const {page,tab}=await profile(t,1100,false)
  await attachService(page,true)
  return {p:page,tab}
}

test('真实 Dexie v4/native40 回收板升级保留原始数据、缩略图及旧版写入保护', async t=>{
  const {p}=await setup(t)
  const before=await p.evaluate(async()=>{
    const q=indexedDB.open('orbit.canvas',40)
    q.onupgradeneeded=()=>{
      const d=q.result
      const B=d.createObjectStore('boards',{keyPath:'id'});B.createIndex('updatedAt','updatedAt');B.createIndex('deletedAt','deletedAt')
      B.put({id:'v4',title:'保留',revision:'trash',contentRevision:'durable',lifecycle:'trash',createdAt:1,updatedAt:2,deletedAt:3})
      d.createObjectStore('views',{keyPath:'boardId'}).put({boardId:'v4',cx:1,cy:2,scale:1,updatedAt:0,writer:''})
      const N=d.createObjectStore('nodes',{keyPath:'id'});for(const k of ['boardId','assetId','parentId'])N.createIndex(k,k)
      N.put(ops.createNode('note','v4',{x:3,y:4}))
      d.createObjectStore('assets',{keyPath:'id'}).createIndex('boardId','boardId')
      const E=d.createObjectStore('edges',{keyPath:'id'});E.createIndex('boardId','boardId');E.createIndex('nodeIds','nodeIds',{multiEntry:true})
      d.createObjectStore('thumbnails',{keyPath:'boardId'}).put({boardId:'v4',contentRevision:'durable',blob:new Blob([new Uint8Array([1,2,3])],{type:'image/png'})})
    }
    await new Promise((r,j)=>{q.onsuccess=()=>{q.result.close();r()};q.onerror=()=>j(q.error)})
  }).then(()=>dbSnapshot(p))
  assert.equal((await op(p,'listBoards',true))[0].id,'v4')
  const after=await dbSnapshot(p)
  assert.deepEqual(after,{...before,groups:[]},'no migration row rewrite')
  const old=await p.evaluate(()=>new Promise(r=>{const q=indexedDB.open('orbit.canvas',40);q.onerror=()=>r(q.error.name);q.onsuccess=()=>{q.result.close();r('opened')}}))
  assert.equal(old,'VersionError')
  const restored=await op(p,'restoreBoard','v4','trash')
  const scene=await op(p,'loadScene',restored.id)
  assert.deepEqual(scene.nodes,before.nodes);assert.deepEqual(scene.groups,[])
})

test('编组事务：删除致单例时收拢；撤销恢复成员和层序；副本隔离，永久删除清理组', async t=>{
  const {p}=await setup(t), b=await graphBoard(p)
  const result=await p.evaluate(async b=>{
    const s=ops.createSceneSession(await ops.loadScene(b.id))
    const g=ops.createGroup(b.id,'演示用组')
    const source=s.snapshot(), image=source.nodes.find(n=>n.kind==='image'),edge=source.edges[0]
    if(!await s.execute({changes:[{before:image,after:{...image,groupId:g.id,displayName:'主图'}}],
        edgeChanges:[{before:edge,after:{...edge,z:5,displayName:'指标',groupId:g.id}}],
        groupChanges:[{before:null,after:g}]}))throw s.snapshot().error
    const grouped=s.snapshot(),member=grouped.nodes.find(n=>n.id===image.id)
    if(!await s.execute({changes:[{before:member,after:null}]}))throw s.snapshot().error
    const dissolved=s.snapshot()
    if(!await s.undo())throw s.snapshot().error
    const undo=s.snapshot()
    if(!await s.redo())throw s.snapshot().error
    if(!await s.undo())throw s.snapshot().error
    const restored=s.snapshot()
    const copy=await ops.copyBoard(b.id,restored.board.revision)
    const copyScene=await ops.loadScene(copy.id)
    const deleted=await ops.trashBoard(b.id,restored.board.revision)
    await ops.purgeBoard(b.id,deleted.revision)
    return {g,grouped,dissolved,undo,copyScene,survivor:await ops.loadScene(copy.id),img:member.id,edge:edge.id}
  },b)
  const {g,grouped,dissolved,undo,copyScene,survivor,img,edge}=result
  assert.equal(grouped.groups.length,1);assert.equal(dissolved.groups.length,0)
  assert.equal(dissolved.edges.find(e=>e.id===edge).groupId,undefined)
  assert.equal(undo.nodes.find(n=>n.id===img).groupId,g.id)
  assert.deepEqual(undo.edges.filter(e=>e.groupId===g.id).map(e=>[e.id,e.z]),[[edge,5]])
  assert.deepEqual(undo.groups.map(v=>v.name),[g.name])
  assert.notEqual(copyScene.groups[0].id,g.id)
  assert.equal(copyScene.edges.find(e=>e.displayName==='指标').groupId,copyScene.groups[0].id)
  assert.equal(copyScene.nodes.find(n=>n.displayName==='主图').groupId,copyScene.groups[0].id)
  assert.deepEqual(survivor,copyScene)
  assert.deepEqual((await dbSnapshot(p)).groups,copyScene.groups)
})

test('组表尾写配额失败无半提交，成功重试；过期跨页修改或对锁定对象的批量操作整笔拒绝',async t=>{
  const {p,tab}=await setup(t),q=await tab({enterApp:false});await attachService(q,true)
  const b=await graphBoard(p)
  const stale=await op(q,'loadScene',b.id)
  await p.evaluate(async b=>{
    const s=globalThis.groupSession=ops.createSceneSession(await ops.loadScene(b.id))
    const [a,c]=s.snapshot().nodes.filter(n=>n.kind!=='mind').slice(0,2)
    const g=ops.createGroup(b.id,'资料')
    const add=IDBObjectStore.prototype.add
    IDBObjectStore.prototype.add=function(...args){
      if(this.name==='groups' && this.transaction.db.name==='orbit.canvas')throw new DOMException('Synthetic quota','QuotaExceededError')
      return add.apply(this,args)
    }
    try {
      const ok=await s.execute({changes:[a,c].map(before=>({before,after:{...before,groupId:g.id}})),groupChanges:[{before:null,after:g}]})
      if(ok||!String(s.snapshot().error).includes('空间不足'))throw Error('missing quota guard')
    }finally{IDBObjectStore.prototype.add=add}
  },b)
  assert.deepEqual(await op(p,'loadScene',b.id),stale)
  const locked=await p.evaluate(async()=>{
    const s=groupSession
    if(!await s.retry())throw s.snapshot().error
    const g=s.snapshot().groups[0]
    if(!await s.execute({changes:[],groupChanges:[{before:g,after:{...g,locked:true}}]}))throw s.snapshot().error
    return ops.loadScene(s.snapshot().board.id)
  })
  const old=stale.nodes[0], move=n=>({before:n,after:{...n,x:n.x+10}})
  await assert.rejects(()=>op(q,'commitScene',b.id,stale.board.revision,{changes:[move(old)]}),/没有覆盖/)
  await assert.rejects(()=>op(p,'commitScene',b.id,locked.board.revision,{changes:locked.nodes.map(move)}),/锁定/)
  assert.deepEqual(await op(p,'loadScene',b.id),locked)
  const restored=await p.evaluate(async()=>{
    const s=groupSession
    if(!await s.undo())throw s.snapshot().error
    if(!await s.undo())throw s.snapshot().error
    return ops.loadScene(s.snapshot().board.id)
  })
  assert.equal(restored.groups.length,0);assert.ok(!restored.nodes.some(n=>n.groupId))
})

test('跨板成员引用、非根导图编组与锁定连线均阻止会破坏数据的操作',async t=>{
  const {p}=await setup(t),a=await graphBoard(p),b=await graphBoard(p)
  const first=await op(p,'loadScene',a.id),g=await p.evaluate(id=>ops.createGroup(id),a.id)
  const child=first.nodes.find(n=>n.kind==='mind'&&n.parentId)
  const regular=first.nodes.find(n=>n.kind==='note')
  const insert={before:null,after:g}
  await assert.rejects(()=>op(p,'commitScene',a.id,a.revision,{changes:[child,regular].map(before=>({before,after:{...before,groupId:g.id}})),groupChanges:[insert]}),/不能拆分支/)
  const [x,y]=first.nodes.filter(n=>n.kind==='image')
  let r=await op(p,'commitScene',a.id,a.revision,{changes:[x,y].map(before=>({before,after:{...before,groupId:g.id}})),groupChanges:[insert]})
  const es=first.edges.find(e=>e.label==='造型思路')
  r=await op(p,'commitScene',a.id,r.board.revision,{changes:[],edgeChanges:[{before:es,after:{...es,locked:true}}]})
  const endpoint=first.nodes.find(n=>n.id===(es.from.kind==='node'?es.from.nodeId:es.to.nodeId))
  await assert.rejects(()=>op(p,'commitScene',a.id,r.board.revision,{changes:[{before:endpoint,after:null}]}),/锁定/)
  const trash=await op(p,'trashBoard',a.id,r.board.revision)
  await p.evaluate(async({id,gid})=>{
    const req=q=>new Promise((res,rej)=>{q.onsuccess=()=>res(q.result);q.onerror=()=>rej(q.error)})
    const db=await req(indexedDB.open('orbit.canvas'))
    try{const tx=db.transaction('nodes','readwrite');const n=tx.objectStore('nodes'),x=await req(n.index('boardId').get(id))
      n.put({...x,groupId:gid});await new Promise((res,rej)=>{tx.oncomplete=res;tx.onabort=()=>rej(tx.error)})
    }finally{db.close()}
  },{id:b.id,gid:g.id})
  const before=await dbSnapshot(p)
  await assert.rejects(()=>op(p,'purgeBoard',a.id,trash.revision),/其他画布/)
  assert.deepEqual(await dbSnapshot(p),before)
})

test('导图中层锁定保护：后代批改、向其改挂或插入被拒绝；单独解锁不改变其他属性',async t=>{
  const {p}=await setup(t)
  const data=await p.evaluate(async()=>{
    const b=await ops.createBoard('合成三层结构')
    const node=(parentId=null,order=0)=>({...ops.createNode('mind',b.id,{x:0,y:0}),parentId,order})
    const root=node(), branch=node(root.id), other=node(root.id,1), leaf=node(branch.id)
    const scene=await ops.commitScene(b.id,b.revision,{changes:[root,branch,other,leaf].map(after=>({before:null,after}))})
    const before=scene.changes.find(c=>c.after.id===branch.id).after
    const old=(await ops.commitScene(b.id,scene.board.revision,{changes:[{before,after:{...before,locked:true,hidden:false}}]})).board
    const loaded=await ops.loadScene(b.id)
    return {old,loaded,branch:branch.id,root:root.id,leaf:leaf.id,other:other.id,newLeaf:node(branch.id,1)}
  })
  const get=id=>data.loaded.nodes.find(n=>n.id===id),leaf=get(data.leaf),other=get(data.other),branch=get(data.branch)
  for(const m of [
    [{before:leaf,after:{...leaf,x:9}},{before:other,after:{...other,x:9}}],
    [{before:other,after:{...other,parentId:branch.id,order:1}}],
    [{before:null,after:data.newLeaf}],
    [{before:branch,after:{...branch,locked:false,hidden:true}}],
  ])await assert.rejects(()=>op(p,'commitScene',data.old.id,data.old.revision,{changes:m}),/锁定/)
  assert.deepEqual(await op(p,'loadScene',data.old.id),data.loaded)
  const unlocked=await op(p,'commitScene',data.old.id,data.old.revision,{changes:[{before:branch,after:{...branch,locked:false}}]})
  assert.equal(unlocked.changes[0].after.hidden,false)
  await op(p,'commitScene',data.old.id,unlocked.board.revision,{changes:[{before:leaf,after:{...leaf,x:9}}]})
})
