import assert from 'node:assert/strict'
import { before, test } from 'node:test'
import { resolve } from 'node:path'
import { build } from 'vite'
import { origin, profile } from './browserProfile.mjs'
let source
before(async()=>{
  const out=await build({configFile:false,logLevel:'error',build:{write:false,lib:{entry:resolve('tests/canvasCommandHarness.mjs'),formats:['iife'],name:'canvasOps'}}})
  source=(Array.isArray(out)?out[0]:out).output.find(c=>c.type==='chunk').code
})
async function load(p){
  await p.route(origin+'/**',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><title>关系图事务验收</title>'}))
  await p.goto(origin);await p.addScriptTag({content:source})
}
async function seed(p) {
  return p.evaluate(async()=>{
    const board=await canvasOps.createBoard('合成关系图')
    globalThis.s=canvasOps.createSceneSession(await canvasOps.loadScene(board.id))
    const root=canvasOps.createNode('mind',board.id,{x:0,y:0})
    const mid={...canvasOps.createNode('mind',board.id,{x:250,y:10}),parentId:root.id}
    const leaf={...canvasOps.createNode('mind',board.id,{x:500,y:20}),parentId:mid.id}
    const free=canvasOps.createNode('shape',board.id,{x:-300,y:-200})
    const other=canvasOps.createNode('mind',board.id,{x:400,y:400})
    const ep=(nodeId,anchor='auto')=>({kind:'node',nodeId,anchor})
    const e=canvasOps.createEdge(board.id,ep(free.id,'right'),ep(leaf.id,'left'))
    const chain={...canvasOps.createEdge(board.id,ep(leaf.id),ep(root.id)),dash:true,path:'curve'}
    if(!await s.execute({changes:[root,mid,leaf,free,other].map(after=>({before:null,after})),edgeChanges:[e,chain].map(after=>({before:null,after}))}))throw s.snapshot().error
    return {board:board.id,root:root.id,mid:mid.id,leaf:leaf.id,free:free.id,other:other.id,e:e.id,chain:chain.id}
  })
}
test('边单独编辑、节点删除自动删除关联边、单次撤销恢复结构+折叠+边，重做与刷新保留',async t=>{
  const {page:p}=await profile(t,1100,false);await load(p);const ids=await seed(p)
  const outcome=await p.evaluate(async ids=>{
    const snap=()=>s.snapshot(), select=id=>snap().nodes.find(n=>n.id===id), edge=id=>snap().edges.find(e=>e.id===id)
    const old=edge(ids.e)
    const styled={...old,path:'elbow',arrow:'both',dash:true,label:'关联说明😀'}
    if(!await s.execute({changes:[],edgeChanges:[{before:old,after:styled}]}))throw snap().error
    const original=edge(ids.e)
    const m=select(ids.mid)
    if(!await s.execute({changes:[{before:m,after:{...m,collapsed:true}}]}))throw snap().error
    const folded=snap()
    const remove=[ids.mid,ids.leaf].map(id=>({before:select(id),after:null}))
    if(!await s.execute({changes:remove}))throw snap().error
    const deleted=snap()
    if(!await s.undo())throw snap().error
    const restored=snap()
    if(!await s.redo())throw snap().error
    const redone=snap()
    if(!await s.undo())throw snap().error
    return {original,folded,deleted,restored,redone,durable:await canvasOps.loadScene(ids.board)}
  },ids)
  assert.equal(outcome.deleted.nodes.length,3);assert.equal(outcome.deleted.edges.length,0)
  assert.equal(outcome.redone.edges.length,0)
  assert.equal(outcome.restored.nodes.find(n=>n.id===ids.mid).collapsed,true)
  const e=outcome.restored.edges.find(e=>e.id===ids.e)
  assert.equal(e.label,'关联说明😀');assert.equal(e.path,'elbow');assert.equal(e.arrow,'both');assert.notEqual(e.revision,outcome.original.revision)
  assert.equal(outcome.durable.edges.length,2)
  await p.reload();await p.addScriptTag({content:source})
  assert.deepEqual(await p.evaluate(id=>canvasOps.loadScene(id),ids.board),outcome.durable)
  const indexed=await p.evaluate(id=>new Promise((ok,no)=>{
    const r=indexedDB.open('orbit.canvas')
    r.onsuccess=()=>{const db=r.result,tx=db.transaction('edges'),q=tx.objectStore('edges').index('nodeIds').count(id);tx.oncomplete=()=>{ok([db.version,q.result]);db.close()};tx.onabort=()=>no(tx.error)}
    r.onerror=()=>no(r.error)
  }),ids.leaf)
  assert.deepEqual(indexed,[70,2])
})

test('同板禁止改挂到其他树、环、同级冲突及错板/重复边；无静默覆盖',async t=>{
  const {page:p}=await profile(t,1100,false);await load(p);const ids=await seed(p)
  const result=await p.evaluate(async ids=>{
    const initial=s.snapshot(), reports=[]
    async function check(mutation){
      const ok=await s.execute(mutation);reports.push([ok,String(s.snapshot().error)]);s.discard()
    }
    const get=id=>initial.nodes.find(n=>n.id===id)
    const root=get(ids.root),mid=get(ids.mid), leaf=get(ids.leaf),other=get(ids.other)
    await check({changes:[{before:mid,after:{...mid,parentId:other.id}}]})
    await check({changes:[{before:root,after:{...root,parentId:leaf.id}}]})
    await check({changes:[{before:leaf,after:{...leaf,parentId:root.id,order:mid.order}}]})
    await check({changes:[{before:mid,after:null}]})
    const edge=initial.edges[0]
    await check({changes:[],edgeChanges:[{before:null,after:{...edge,id:'new-id'}}]})
    await check({changes:[],edgeChanges:[{before:edge,after:{...edge,to:{kind:'node',nodeId:'missing',anchor:'auto'}}}]})
    return {reports,initial,durable:await canvasOps.loadScene(ids.board)}
  },ids)
  assert.equal(result.reports.length,6);assert.ok(result.reports.every(r=>r[0]===false),JSON.stringify(result.reports))
  assert.match(result.reports[0][1],/其他导图/)
  assert.match(result.reports[1][1],/循环/)
  assert.match(result.reports[2][1],/同级/)
  assert.match(result.reports[4][1],/相同端点/)
  assert.match(result.reports[5][1],/不存在/)
  assert.deepEqual(result.durable.board,result.initial.board)
  assert.deepEqual(result.durable.nodes,result.initial.nodes)
  assert.deepEqual(result.durable.edges,result.initial.edges)
})

test('第二表配额失败回滚节点及边；原命令显式重试成功，旧页过期确认/撤销拒绝',async t=>{
  const {page:p,tab}=await profile(t,1100,false),q=await tab({enterApp:false});await load(p);await load(q);const ids=await seed(p)
  await q.evaluate(async id=>{globalThis.qs=canvasOps.createSceneSession(await canvasOps.loadScene(id))},ids.board)
  const failed=await p.evaluate(async ids=>{
    const initial=s.snapshot(), del=IDBObjectStore.prototype.delete
    IDBObjectStore.prototype.delete=function(...args){
      if(this.transaction.db.name==='orbit.canvas'&&this.name==='edges')throw new DOMException('Synthetic edge quota','QuotaExceededError')
      return del.apply(this,args)
    }
    const leaf=initial.nodes.find(n=>n.id===ids.leaf)
    const ok=await s.execute({changes:[{before:leaf,after:null}]})
    const error=String(s.snapshot().error)
    IDBObjectStore.prototype.delete=del
    const durable=await canvasOps.loadScene(ids.board)
    const retry=await s.retry()
    return {ok,error,durable,initial,retry,after:s.snapshot()}
  },ids)
  assert.equal(failed.ok,false);assert.match(failed.error,/空间不足/)
  assert.deepEqual(failed.durable.nodes,failed.initial.nodes);assert.deepEqual(failed.durable.edges,failed.initial.edges)
  assert.equal(failed.retry,true);assert.equal(failed.after.nodes.length,4);assert.equal(failed.after.edges.length,0)
  const rejected=await q.evaluate(async ids=>{
    const state=qs.snapshot(), edge=state.edges[0]
    return {ok:await qs.execute({changes:[],edgeChanges:[{before:edge,after:{...edge,label:'过期改接'}}]}),error:String(qs.snapshot().error)}
  },ids)
  assert.equal(rejected.ok,false);assert.match(rejected.error,/没有覆盖/)
  await q.evaluate(async ids=>{
    globalThis.qs=canvasOps.createSceneSession(await canvasOps.loadScene(ids.board))
    const free=qs.snapshot().nodes.find(n=>n.id===ids.free)
    if(!await qs.execute({changes:[{before:free,after:{...free,x:999}}]}))throw qs.snapshot().error
  },ids)
  const stale=await p.evaluate(async()=>({ok:await s.undo(),error:String(s.snapshot().error)}))
  assert.equal(stale.ok,false);assert.match(stale.error,/没有覆盖/)
  const final=await q.evaluate(id=>canvasOps.loadScene(id),ids.board)
  assert.equal(final.edges.length,0);assert.equal(final.nodes.find(n=>n.id===ids.free).x,999)
})

test('异常持久化邻接与层级拒绝加载/写入，原始行原样保留',async t=>{
  const {page:p}=await profile(t,1100,false);await load(p);const ids=await seed(p)
  const edge=await p.evaluate(async ids=>{
    const db=await new Promise((ok,no)=>{const r=indexedDB.open('orbit.canvas');r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)})
    try{return await new Promise((ok,no)=>{
      const tx=db.transaction('edges','readwrite'),store=tx.objectStore('edges'),r=store.get(ids.e)
      let bad
      r.onsuccess=()=>{bad={...r.result,nodeIds:['incorrect-index']};store.put(bad)}
      tx.oncomplete=()=>ok(bad);tx.onabort=()=>no(tx.error)
    })}finally{db.close()}
  },ids)
  await assert.rejects(()=>p.evaluate(id=>canvasOps.loadScene(id),ids.board),/邻接记录异常/)
  const attempt=await p.evaluate(async ids=>{
    const node=s.snapshot().nodes.find(n=>n.id===ids.free)
    return {ok:await s.execute({changes:[{before:node,after:{...node,x:500}}]}),error:String(s.snapshot().error)}
  },ids)
  assert.equal(attempt.ok,false);assert.match(attempt.error,/邻接记录异常/)
  const remaining=await p.evaluate(id=>new Promise((ok,no)=>{
    const r=indexedDB.open('orbit.canvas')
    r.onsuccess=()=>{const db=r.result,tx=db.transaction('edges'),get=tx.objectStore('edges').get(id);tx.oncomplete=()=>{ok(get.result);db.close()};tx.onabort=()=>no(tx.error)}
    r.onerror=()=>no(r.error)
  }),ids.e)
  assert.deepEqual(remaining,edge)
  await p.evaluate(async ids=>{
    const db=await new Promise((ok,no)=>{const r=indexedDB.open('orbit.canvas');r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)})
    try{await new Promise((ok,no)=>{
      const tx=db.transaction(['edges','nodes'],'readwrite'),es=tx.objectStore('edges'),ns=tx.objectStore('nodes')
      const e=es.get(ids.e),root=ns.get(ids.root)
      e.onsuccess=()=>es.put({...e.result,nodeIds:[ids.free,ids.leaf]})
      root.onsuccess=()=>ns.put({...root.result,parentId:ids.leaf})
      tx.oncomplete=ok;tx.onabort=()=>no(tx.error)
    })}finally{db.close()}
  },ids)
  await assert.rejects(()=>p.evaluate(id=>canvasOps.loadScene(id),ids.board),/层级异常/)
  const before=safeId=>p.evaluate(id=>new Promise((ok,no)=>{
    const r=indexedDB.open('orbit.canvas')
    r.onsuccess=()=>{const db=r.result,tx=db.transaction('nodes'),get=tx.objectStore('nodes').get(id);tx.oncomplete=()=>{ok(get.result);db.close()};tx.onabort=()=>no(tx.error)}
    r.onerror=()=>no(r.error)
  }),safeId)
  const corrupt=await before(ids.root)
  assert.equal(corrupt.parentId,ids.leaf)
  await p.evaluate(()=>s.discard())
  const failed=await p.evaluate(async ids=>{
    const rows=s.snapshot().nodes
    return {ok:await s.execute({changes:rows.map(before=>({before,after:null}))}),error:String(s.snapshot().error)}
  },ids)
  assert.equal(failed.ok,false);assert.match(failed.error,/层级异常/)
  assert.deepEqual(await before(ids.root),corrupt)
})
