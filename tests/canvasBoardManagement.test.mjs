import assert from 'node:assert/strict'
import { test } from 'node:test'
import { profile } from './browserProfile.mjs'
import { attachService, belongs, dbSnapshot, graphBoard, op } from './canvasBoardManagementHelpers.mjs'

async function setup(t) {
  const {page:p,tab}=await profile(t,1000,false)
  await attachService(p,true)
  const q=await tab({enterApp:false});await attachService(q,true)
  return {p,q}
}
const names = rows => rows.map(b=>b.id).sort()
const otherTables = ({boards,...tables}) => tables
const noData = {boards:[],views:[],nodes:[],edges:[],assets:[],thumbnails:[],groups:[]}
const trash = (p,b)=>op(p,'trashBoard',b.id,b.revision)
const restore = (p,b)=>op(p,'restoreBoard',b.id,b.revision)
const purge = (p,b)=>op(p,'purgeBoard',b.id,b.revision)
const copy = (p,b)=>op(p,'copyBoard',b.id,b.revision)
const thumbnail = (p,b)=>p.evaluate(b=>ops.writeThumbnail(b,new Blob([new Uint8Array([4,2])],{type:'image/png'})),b)

test('同名板、精确撤销、重载恢复：内容/视角不变，旧视角与场景命令不复活',async t=>{
  const {p,q}=await setup(t),a=await graphBoard(p),b=await graphBoard(p)
  const initial=await dbSnapshot(p),original=belongs(initial,a.id)
  const scene=await op(q,'loadScene',a.id)
  const originalAsset=scene.nodes.find(n=>n.kind==='image').assetId
  const freshAsset=()=>op(q,'loadAsset',originalAsset,a.id)
  const sessionAsset=lifecycle=>op(q,'loadAsset',originalAsset,a.id,lifecycle)
  assert.equal((await freshAsset()).id,originalAsset)
  assert.equal((await sessionAsset(a.lifecycle)).id,originalAsset)
  const stamp=await op(q,'interactionNow'),lateView={cx:123,cy:321,scale:1}
  const change={changes:[{before:scene.nodes[0],after:{...scene.nodes[0],x:999}}]}
  const del=await trash(p,a),second=await trash(p,b)
  assert.deepEqual(await op(p,'listBoards'),[])
  assert.deepEqual(names(await op(p,'listBoards',true)),[a.id,b.id].sort())
  assert.equal(del.updatedAt,a.updatedAt);assert.equal(del.createdAt,a.createdAt);assert.notEqual(a.revision,del.revision)
  assert.deepEqual(otherTables(belongs(await dbSnapshot(p),a.id)),otherTables(original))
  for(const action of [()=>op(q,'loadScene',a.id),()=>op(q,'loadBoard',a.id),
    ()=>op(q,'persistView',a.id,lateView,stamp,a.lifecycle),()=>op(q,'commitScene',a.id,a.revision,change),
    ()=>op(q,'renameBoard',a.id,del.revision,'不能改名'),()=>copy(q,del)]) await assert.rejects(action)
  await assert.rejects(freshAsset,/回收站/)
  await assert.rejects(()=>sessionAsset(a.lifecycle),/回收站/)
  const once=await restore(q,del),twice=await trash(p,once)
  await assert.rejects(()=>restore(q,del),'stale undo must not restore the second deletion')
  assert.deepEqual(await op(q,'listBoards'),[])
  await p.reload();await attachService(p)
  const active=await restore(p,twice)
  assert.equal(active.id,a.id);assert.equal(active.updatedAt,a.updatedAt)
  assert.deepEqual(names(await op(p,'listBoards')),[a.id])
  await assert.rejects(()=>op(q,'persistView',a.id,lateView,stamp,a.lifecycle))
  await assert.rejects(()=>op(q,'commitScene',a.id,a.revision,change))
  await assert.rejects(()=>sessionAsset(a.lifecycle),/其他页面/)
  await assert.rejects(()=>sessionAsset(once.lifecycle),/其他页面/)
  assert.equal((await sessionAsset(active.lifecycle)).id,originalAsset)
  assert.equal((await freshAsset()).id,originalAsset)
  assert.deepEqual(otherTables(belongs(await dbSnapshot(p),a.id)),otherTables(original))
  assert.deepEqual(belongs(await dbSnapshot(p),b.id).boards,[second])
  await assert.rejects(()=>purge(p,active),'active board cannot be purged, even at its current revision')
})

test('恢复与永久删除双页竞争：仅一个事务成功；过期确认与缓存回写失败',async t=>{
  const {p,q}=await setup(t)
  for(let n=0;n<6;n++){
    const b=await graphBoard(p),d=await trash(p,b)
    const outcomes=await Promise.allSettled(n%2?[purge(q,d),restore(p,d)]:[restore(q,d),purge(p,d)])
    assert.equal(outcomes.filter(v=>v.status==='fulfilled').length,1)
    const active=(await op(p,'listBoards')).find(x=>x.id===b.id)
    assert.equal(Boolean(active),outcomes[n%2?1:0].status==='fulfilled')
    if(active){await assert.rejects(()=>purge(q,d));await purge(p,await trash(p,active))}
    const stale=await Promise.allSettled([thumbnail(q,b),thumbnail(q,d)])
    for(const result of stale)if(result.status==='fulfilled')assert.equal(result.value,false)
    assert.deepEqual(belongs(await dbSnapshot(q),b.id),noData)
  }
})

test('独立副本：重复图片只复制一次，连线/邻接/导图映射和视角完整，原副本双向隔离',async t=>{
  const {p}=await setup(t)
  for(const removeSource of [true,false]){
    const a=await graphBoard(p,'设'.repeat(119)+'🚛'),old=belongs(await dbSnapshot(p),a.id)
    const b=await copy(p,a),cloned=belongs(await dbSnapshot(p),b.id)
    assert.ok(b.title.endsWith(' · 副本'));assert.ok([...b.title].length<=120)
    assert.notEqual(a.id,b.id);assert.equal(b.deletedAt,undefined)
    assert.equal(cloned.assets.length,1);assert.notEqual(cloned.assets[0].id,old.assets[0].id)
    for(const k of ['blob','preview','mime','bytes','width','height'])assert.deepEqual(cloned.assets[0][k],old.assets[0][k])
    assert.deepEqual(await op(p,'loadBoard',b.id).then(r=>r.view),{cx:-123.5,cy:17,scale:2.5})
    const map=new Map(old.nodes.map(n=>[n.id,cloned.nodes.find(c=>c.z===n.z)?.id]))
    assert.equal(cloned.nodes.length,6);assert.ok(!cloned.nodes.some(n=>old.nodes.find(x=>x.id===n.id)))
    for(const node of old.nodes){
      const c=cloned.nodes.find(n=>n.z===node.z);assert.ok(c);assert.equal(c.boardId,b.id)
      const expect={...node,id:c.id,revision:c.revision,boardId:b.id}
      if(node.assetId)expect.assetId=cloned.assets[0].id
      if(node.parentId)expect.parentId=map.get(node.parentId)
      assert.deepEqual(c,expect)
    }
    assert.equal(cloned.edges.length,2)
    for(const e of old.edges){
      const c=cloned.edges.find(x=>x.label===e.label);assert.ok(c);assert.notEqual(c.id,e.id)
      const remap=ep=>ep.kind==='node'?{...ep,nodeId:map.get(ep.nodeId)}:ep
      assert.deepEqual(c,{...e,id:c.id,revision:c.revision,boardId:b.id,from:remap(e.from),to:remap(e.to),nodeIds:e.nodeIds.map(id=>map.get(id))})
    }
    const scene=await op(p,'loadScene',b.id),s=scene.nodes.find(n=>n.kind==='shape')
    const updated=(await op(p,'commitScene',b.id,b.revision,{changes:[{before:s,after:{...s,x:777}}]})).board
    assert.deepEqual(belongs(await dbSnapshot(p),a.id),old)
    const survivor=removeSource?updated:a,removed=removeSource?a:updated
    const before=belongs(await dbSnapshot(p),survivor.id)
    await purge(p,await trash(p,removed))
    const after=await dbSnapshot(p)
    assert.deepEqual(belongs(after,removed.id),noData);assert.deepEqual(belongs(after,survivor.id),before)
    assert.equal((await op(p,'loadScene',survivor.id)).edges.length,2)
  }
})

test('永久删除中途失败和复制配额不足都完整回滚；跨板共享图片安全中止，其他库无改动',async t=>{
  const {p}=await setup(t),a=await graphBoard(p),sibling=await graphBoard(p)
  await p.evaluate(async()=>{
    // Isolated marker databases, never a real profile or personal document.
    for(const name of ['orbit.library','orbit.workspace'])await new Promise((resolve,reject)=>{
      const r=indexedDB.open(name,1)
      r.onupgradeneeded=()=>r.result.createObjectStore('marker',{keyPath:'id'}).add({id:1,name:'synthetic'})
      r.onsuccess=()=>{r.result.close();resolve()};r.onerror=()=>reject(r.error)
    })
  })
  const library=await dbSnapshot(p,'orbit.library'),tasks=await dbSnapshot(p,'orbit.workspace')
  const before=await dbSnapshot(p)
  async function fault(store,method,operation){
    await p.evaluate(([store,method])=>{
      const native=IDBObjectStore.prototype[method]
      globalThis.undoTestFault=()=>{IDBObjectStore.prototype[method]=native}
      IDBObjectStore.prototype[method]=function(...args){
        if(this.name===store&&this.transaction.db.name==='orbit.canvas')throw new DOMException('Synthetic test quota','QuotaExceededError')
        return native.apply(this,args)
      }
    },[store,method])
    try{await assert.rejects(operation,/空间不足/)}finally{await p.evaluate(()=>undoTestFault())}
  }
  await fault('views','add',()=>copy(p,a));assert.deepEqual(await dbSnapshot(p),before)
  assert.equal(await thumbnail(p,a),true)
  const d=await trash(p,a),trashState=await dbSnapshot(p)
  assert.deepEqual(await op(p,'boardDeleteInfo',d.id,d.revision),{nodeCount:6,imageCount:2})
  await fault('boards','delete',()=>purge(p,d));assert.deepEqual(await dbSnapshot(p),trashState)
  const shared=trashState.assets.find(row=>row.boardId===a.id).id
  const other=trashState.nodes.find(row=>row.boardId===sibling.id&&row.kind==='image')
  const put=rec=>p.evaluate(async rec=>{
    const db=await new Promise((ok,no)=>{const r=indexedDB.open('orbit.canvas');r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)})
    try{await new Promise((ok,no)=>{const tx=db.transaction('nodes','readwrite');tx.objectStore('nodes').put(rec);tx.oncomplete=ok;tx.onabort=()=>no(tx.error)})}
    finally{db.close()}
  },rec)
  await put({...other,assetId:shared})
  const sharedState=await dbSnapshot(p)
  await assert.rejects(()=>purge(p,d),/引用|归属/);assert.deepEqual(await dbSnapshot(p),sharedState)
  await put(other);await purge(p,d)
  const left=await dbSnapshot(p)
  assert.deepEqual(belongs(left,a.id),noData)
  assert.deepEqual(belongs(left,sibling.id),belongs(before,sibling.id))
  assert.deepEqual(await dbSnapshot(p,'orbit.library'),library);assert.deepEqual(await dbSnapshot(p,'orbit.workspace'),tasks)
})

test('V3 native30 含绑定边的画布原样升级到 Dexie V5；没有 deletedAt 的旧板可搜索/删除/恢复',async t=>{
  const {p}=await setup(t)
  const legacy=await p.evaluate(async()=>{
    const id='v3-board',b={id,title:'V3 旧稿',createdAt:100,updatedAt:123,revision:'legacy-3'}
    const a=ops.createNode('shape',id,{x:-99,y:14}),c=ops.createNode('note',id,{x:20,y:4})
    const e=ops.createEdge(id,{kind:'node',nodeId:a.id,anchor:'right'},{kind:'node',nodeId:c.id,anchor:'left'})
    const edge={...e,nodeIds:[a.id,c.id]},view={boardId:id,cx:-200,cy:39,scale:.25,updatedAt:200,writer:'legacy'}
    await new Promise((ok,no)=>{
      const r=indexedDB.open('orbit.canvas',30)
      r.onupgradeneeded=()=>{
        const db=r.result,B=db.createObjectStore('boards',{keyPath:'id'});B.createIndex('updatedAt','updatedAt');B.put(b)
        db.createObjectStore('views',{keyPath:'boardId'}).put(view)
        const N=db.createObjectStore('nodes',{keyPath:'id'});N.createIndex('boardId','boardId');N.createIndex('assetId','assetId');N.put(a);N.put(c)
        db.createObjectStore('assets',{keyPath:'id'}).createIndex('boardId','boardId')
        const E=db.createObjectStore('edges',{keyPath:'id'});E.createIndex('boardId','boardId');E.createIndex('nodeIds','nodeIds',{multiEntry:true});E.put(edge)
      };r.onsuccess=()=>{r.result.close();ok()};r.onerror=()=>no(r.error)
    })
    return {b,nodes:[a,c],edge,view}
  })
  assert.deepEqual(await op(p,'listBoards'),[legacy.b])
  const rows=await dbSnapshot(p);assert.deepEqual(rows.boards,[legacy.b]);assert.deepEqual(rows.views,[legacy.view]);assert.deepEqual(rows.edges,[legacy.edge])
  assert.deepEqual(rows.nodes.sort((a,b)=>a.id.localeCompare(b.id)),legacy.nodes.sort((a,b)=>a.id.localeCompare(b.id)))
  assert.deepEqual(rows.thumbnails,[]);assert.deepEqual(rows.assets,[])
  const del=await trash(p,legacy.b);assert.equal((await op(p,'listBoards')).length,0)
  await restore(p,del);assert.deepEqual(otherTables(await dbSnapshot(p)),otherTables(rows))
  assert.equal(await p.evaluate(()=>new Promise(r=>{const q=indexedDB.open('orbit.canvas',30);q.onerror=()=>r(q.error.name);q.onsuccess=()=>{q.result.close();r('allowed')}})),'VersionError')
})

test('缩略图缓存：平移不失效，提交内容后旧任务不可覆盖，清理后不能重建',async t=>{
  const {p,q}=await setup(t),b=await graphBoard(p)
  assert.equal(await thumbnail(p,b),true)
  const cached=await p.evaluate(async b=>[...new Uint8Array(await (await ops.readThumbnail(b)).arrayBuffer())],b)
  assert.deepEqual(cached,[4,2])
  await op(q,'persistView',b.id,{cx:12,cy:-2,scale:.5},await op(q,'interactionNow'),b.lifecycle)
  assert.deepEqual(await p.evaluate(async b=>[...new Uint8Array(await (await ops.readThumbnail(b)).arrayBuffer())],b),cached)
  const before=(await op(p,'loadScene',b.id)).nodes[0]
  const changed=(await op(p,'commitScene',b.id,b.revision,{changes:[{before,after:{...before,x:123}}]})).board
  assert.equal(await thumbnail(q,b),false);assert.equal(await p.evaluate(async b=>!!(await ops.readThumbnail(b)),changed),false)
  assert.equal(await thumbnail(p,changed),true)
  const del=await trash(p,changed);assert.equal(await thumbnail(q,changed),false)
  await purge(p,del);assert.equal(await thumbnail(q,del),false);assert.deepEqual(belongs(await dbSnapshot(p),b.id),noData)
})

test('缺失邻接索引的跨板绑定与被其他画布引用的待回收图片均拒绝，完整回滚',async t=>{
  const {p}=await setup(t),a=await graphBoard(p),b=await graphBoard(p)
  const initial=await dbSnapshot(p)
  const target=initial.nodes.find(n=>n.boardId===a.id&&n.kind==='shape')
  const corruptEdge=initial.edges.find(e=>e.boardId===b.id)
  const imageB=initial.nodes.find(n=>n.boardId===b.id&&n.kind==='image')
  const assetA=initial.assets.find(x=>x.boardId===a.id)
  async function put(store,record) {
    await p.evaluate(async({store,record})=>{
      const db=await new Promise((ok,no)=>{const r=indexedDB.open('orbit.canvas');r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)})
      try{await new Promise((ok,no)=>{const tx=db.transaction(store,'readwrite');tx.objectStore(store).put(record);tx.oncomplete=ok;tx.onabort=()=>no(tx.error)})}
      finally{db.close()}
    },{store,record})
  }
  // The index comes from the real assetId field in native IndexedDB. A normal
  // scene commit that prunes the owner asset must not break another board.
  await put('nodes',{...imageB,assetId:assetA.id})
  let corrupt=await dbSnapshot(p)
  const scene=await op(p,'loadScene',a.id)
  const mutation={changes:scene.nodes.filter(n=>n.kind==='image').map(before=>({before,after:null}))}
  await assert.rejects(()=>op(p,'commitScene',a.id,a.revision,mutation),/引用/)
  assert.deepEqual(await dbSnapshot(p),corrupt)
  await put('nodes',imageB)
  assert.deepEqual(await dbSnapshot(p),initial)
  // Corrupt derived adjacency metadata cannot hide a binding to the board
  // being permanently deleted, regardless of whether it is from or to.
  const deleted=await trash(p,a)
  for(const end of ['from','to']){
    const edge={...corruptEdge,[end]:{kind:'node',nodeId:target.id,anchor:'auto'}}
    delete edge.nodeIds
    await put('edges',edge)
    corrupt=await dbSnapshot(p)
    await assert.rejects(()=>purge(p,deleted),/引用/)
    assert.deepEqual(await dbSnapshot(p),corrupt)
  }
  await put('edges',corruptEdge)
  await purge(p,deleted)
  const after=await dbSnapshot(p)
  assert.deepEqual(belongs(after,a.id),noData)
  assert.deepEqual(belongs(after,b.id),belongs(initial,b.id))
})
