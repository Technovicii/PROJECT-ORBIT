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
async function load(p) {
  await p.route(origin+'/**',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><title>对象命令验收</title>'}))
  await p.goto(origin); await p.addScriptTag({content:source})
}
async function newBoard(p) {
  return p.evaluate(async()=>{
    const b=await canvasOps.createBoard('合成对象板')
    globalThis.session=canvasOps.createSceneSession(await canvasOps.loadScene(b.id))
    return b
  })
}

test('真实仓库单步创建、移动、改样式、复制、删除；撤销重做只差量写入且刷新保留',async t=>{
  const {page:p}=await profile(t,1100,false);await load(p);const b=await newBoard(p)
  const result=await p.evaluate(async()=>{
    const initial=session.snapshot()
    if(initial.nodes.length) throw Error('Expected empty')
    const text=canvasOps.createNode('text',initial.board.id,{x:-42,y:12},1)
    const note=canvasOps.createNode('note',initial.board.id,{x:40,y:50},2)
    const shape=canvasOps.createNode('shape',initial.board.id,{x:0,y:-100},3)
    const one=await session.execute({changes:[text,note,shape].map(after=>({before:null,after}))})
    const n=session.snapshot().nodes[0]
    const two=await session.execute({changes:[{before:n,after:{...n,x:400,text:'你好😀\n<b>纯文本</b>'}}]})
    const u=await session.undo(), undo=session.snapshot().nodes[0]
    const r=await session.redo(), redo=session.snapshot().nodes[0]
    const copy=canvasOps.createNode('text',initial.board.id,{x:20,y:40},4)
    const three=await session.execute({changes:[{before:null,after:{...copy,text:redo.text}}]})
    const four=await session.execute({changes:[{before:session.snapshot().nodes.at(-1),after:null}]})
    return { one,two,u,r,three,four,undo,redo,n, final:session.snapshot(), expected:await canvasOps.loadScene(initial.board.id)}
  })
  for(const k of ['one','two','u','r','three','four'])assert.equal(result[k],true,k)
  assert.equal(result.undo.x,-42);assert.equal(result.redo.x,400)
  assert.notEqual(result.undo.revision,result.n.revision);assert.notEqual(result.redo.revision,result.undo.revision)
  assert.equal(result.final.nodes.length,3);assert.ok(result.final.board.updatedAt>=b.updatedAt)
  assert.deepEqual(result.final.nodes,result.expected.nodes)
  await p.reload();await p.addScriptTag({content:source})
  const fresh=await p.evaluate(async id=>canvasOps.createSceneSession(await canvasOps.loadScene(id)).snapshot(),b.id)
  assert.deepEqual(fresh.nodes,result.final.nodes);assert.equal(fresh.canUndo,false);assert.equal(fresh.canRedo,false)
})

test('图片复制共享 Blob；删除/撤销/重做保留历史资源；另一页过期撤销不能恢复孤立资产',async t=>{
  const {page:p,tab}=await profile(t,1100,false),q=await tab({enterApp:false});await load(p);await load(q);const b=await newBoard(p)
  const ids=await p.evaluate(async id=>{
    const cv=document.createElement('canvas');cv.width=12;cv.height=6
    const blob=await new Promise(ok=>cv.toBlob(ok,'image/png'))
    const asset={id:'synthetic-asset',boardId:id,blob,preview:blob,mime:'image/png',width:12,height:6,bytes:blob.size}
    const img={...canvasOps.createNode('image',id,{x:0,y:0,width:100,height:50},1),assetId:asset.id}
    if(!await session.execute({changes:[{before:null,after:img}],assets:[asset]}))throw session.snapshot().error
    const copy={...canvasOps.createNode('image',id,{x:100,y:0,width:100,height:50},2),assetId:asset.id}
    if(!await session.execute({changes:[{before:null,after:copy}]}))throw session.snapshot().error
    return {a:img.id,b:copy.id,asset:asset.id,bytes:asset.bytes}
  },b.id)
  const protectedResult=await p.evaluate(async ids=>{
    const del=async id=>session.execute({changes:[{before:session.snapshot().nodes.find(n=>n.id===id),after:null}]})
    if(!await del(ids.a)||!await del(ids.b))throw session.snapshot().error
    const bytes=(await canvasOps.loadAsset(ids.asset)).bytes
    if(!await session.undo()||!await session.redo())throw session.snapshot().error
    return {count:session.snapshot().nodes.length,bytes}
  },ids)
  assert.deepEqual(protectedResult,{count:0,bytes:ids.bytes})
  await q.evaluate(async id=>{
    const scene=await canvasOps.loadScene(id)
    const local=canvasOps.createSceneSession(scene)
    const node=canvasOps.createNode('note',id,{x:10,y:10})
    if(!await local.execute({changes:[{before:null,after:node}]}))throw local.snapshot().error
  },b.id)
  await assert.rejects(()=>q.evaluate(id=>canvasOps.loadAsset(id),ids.asset),/找不到图片资源/)
  const rejected=await p.evaluate(async()=>({ok:await session.undo(),error:String(session.snapshot().error),count:session.snapshot().nodes.length}))
  assert.equal(rejected.ok,false);assert.match(rejected.error,/没有覆盖/);assert.equal(rejected.count,0)
})

test('100 步上限、撤销分叉、原始差量注入配额失败与重试，先前历史不推进',async t=>{
  const {page:p}=await profile(t,1100,false);await load(p);await newBoard(p)
  const outcome=await p.evaluate(async()=>{
    const board=session.snapshot().board
    const n=canvasOps.createNode('note',board.id,{x:0,y:0})
    if(!await session.execute({changes:[{before:null,after:n}]}))throw session.snapshot().error
    for(let i=1;i<=102;i++){
      const row=session.snapshot().nodes[0]
      if(!await session.execute({changes:[{before:row,after:{...row,x:i}}]}))throw session.snapshot().error
    }
    let count=0;while(await session.undo())count++
    const atLimit=session.snapshot()
    if(!await session.redo())throw session.snapshot().error
    const row=session.snapshot().nodes[0], newNode={...row,x:555}
    const put=IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put=function(...args){
      if(this.transaction.db.name==='orbit.canvas'&&this.name==='boards')throw new DOMException('synthetic quota','QuotaExceededError')
      return put.apply(this,args)
    }
    const failed=await session.execute({changes:[{before:row,after:newNode}]})
    const failedState=session.snapshot(), durable=await canvasOps.loadScene(board.id)
    IDBObjectStore.prototype.put=put
    const retried=await session.retry(), final=session.snapshot()
    return {count,atLimit,failed,failedState,durable,retried,final,error:String(failedState.error)}
  })
  assert.equal(outcome.count,100);assert.equal(outcome.atLimit.nodes[0].x,2)
  assert.equal(outcome.failed,false);assert.match(outcome.error,/空间不足/)
  assert.equal(outcome.failedState.canRedo,true);assert.equal(outcome.failedState.nodes[0].x,3)
  assert.equal(outcome.durable.nodes[0].x,3)
  assert.equal(outcome.retried,true);assert.equal(outcome.final.canRedo,false);assert.equal(outcome.final.nodes[0].x,555)
})

test('文本草稿同板同标签刷新恢复，其他标签不可见；无隐式提交，失败保留原草稿',async t=>{
  const {page:p,tab}=await profile(t,1100,false),q=await tab({enterApp:false});await load(p);await load(q);const b=await newBoard(p)
  const draft=await p.evaluate(id=>{
    const node=canvasOps.createNode('text',id,{x:-123,y:2}), draft={boardId:id,node,baseRevision:null,text:'中文\n😀 草稿'}
    canvasOps.saveTextDraft(id,draft)
    return draft
  },b.id)
  await p.reload();await p.addScriptTag({content:source})
  assert.deepEqual(await p.evaluate(id=>canvasOps.loadTextDraft(id),b.id),draft)
  assert.equal(await q.evaluate(id=>canvasOps.loadTextDraft(id),b.id),null)
  assert.equal((await p.evaluate(id=>canvasOps.loadScene(id),b.id)).nodes.length,0)
  await assert.rejects(()=>p.evaluate(draft=>{
    const original=Storage.prototype.setItem; Storage.prototype.setItem=function(){throw new DOMException('synthetic quota','QuotaExceededError')}
    try{canvasOps.saveTextDraft(draft.boardId,{...draft,text:'新文本'})}finally{Storage.prototype.setItem=original}
  },draft),/无法访问/)
  assert.deepEqual(await p.evaluate(id=>canvasOps.loadTextDraft(id),b.id),draft)
  await p.evaluate(id=>canvasOps.clearTextDraft(id),b.id);assert.equal(await p.evaluate(id=>canvasOps.loadTextDraft(id),b.id),null)
})

test('错板图片引用与损坏内容保护：不读取其他画布资源，不在失败事务中清理',async t=>{
  const {page:p}=await profile(t,1100,false);await load(p);const a=await newBoard(p)
  const ids=await p.evaluate(async a=>{
    const b=await canvasOps.createBoard('第二画布')
    const cv=document.createElement('canvas');cv.width=8;cv.height=8
    const blob=await new Promise(ok=>cv.toBlob(ok,'image/png'))
    const asset={id:'second-board-only',boardId:b.id,blob,preview:blob,mime:'image/png',width:8,height:8,bytes:blob.size}
    const img={...canvasOps.createNode('image',b.id,{x:0,y:0}),assetId:asset.id}
    await canvasOps.commitScene(b.id,b.revision,{changes:[{before:null,after:img}],assets:[asset]})
    const corrupt={...canvasOps.createNode('image',a.id,{x:10,y:10}),assetId:asset.id}
    const db=await new Promise((ok,no)=>{const req=indexedDB.open('orbit.canvas');req.onsuccess=()=>ok(req.result);req.onerror=()=>no(req.error)})
    try{await new Promise((ok,no)=>{const tx=db.transaction('nodes','readwrite');tx.objectStore('nodes').add(corrupt);tx.oncomplete=ok;tx.onabort=()=>no(tx.error)})}finally{db.close()}
    return {b:b.id,asset:asset.id,corrupt:corrupt.id}
  },a)
  await assert.rejects(()=>p.evaluate(id=>canvasOps.loadScene(id),a.id),/归属异常/)
  await assert.rejects(()=>p.evaluate(([id,board])=>canvasOps.loadAsset(id,board),[ids.asset,a.id]),/资源记录异常/)
  const rejected=await p.evaluate(async a=>{
    const node=canvasOps.createNode('note',a.id,{x:10,y:20})
    return {ok:await session.execute({changes:[{before:null,after:node}]}),state:session.snapshot()}
  },a)
  assert.equal(rejected.ok,false);assert.equal(rejected.state.board.revision,a.revision);assert.equal(rejected.state.nodes.length,0)
  const b=await p.evaluate(id=>canvasOps.loadScene(id),ids.b)
  assert.equal(b.nodes.length,1);assert.equal(b.nodes[0].assetId,ids.asset)
  const count=await p.evaluate(id=>new Promise((ok,no)=>{
    const req=indexedDB.open('orbit.canvas');req.onsuccess=()=>{
      const db=req.result,tx=db.transaction('nodes'),r=tx.objectStore('nodes').index('boardId').count(id)
      tx.oncomplete=()=>{ok(r.result);db.close()};tx.onabort=()=>no(tx.error)
    };req.onerror=()=>no(req.error)
  }),a.id)
  assert.equal(count,1,'malformed node preserved, attempted new node absent')
})
