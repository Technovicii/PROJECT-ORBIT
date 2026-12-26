import assert from 'node:assert/strict'
import { before, test } from 'node:test'
import { resolve } from 'node:path'
import { build } from 'vite'
import { origin, profile } from './browserProfile.mjs'

let source
before(async () => {
  const out = await build({ configFile: false, logLevel: 'error', build: { write: false,
    lib: { entry: resolve('src/canvas/storage.ts'), formats: ['iife'], name: 'repo' } } })
  source = (Array.isArray(out) ? out[0] : out).output.find(c => c.type === 'chunk').code
})
async function load(page) {
  await page.route(origin + '/**', r => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>画布持久化验收</title>' }))
  await page.goto(origin)
  await page.addScriptTag({ content: source })
}
const op = (p, method, ...args) => p.evaluate(([m, args]) => repo[m](...args), [method,args])
const view = n => ({ cx: n, cy: -n, scale: 2 })
const originView = { cx: 0, cy: 0, scale: 1 }

test('同名板按 ID 隔离：视角不改内容时间及顺序，独立标签 CAS 只有一个成功', async t => {
  const { page: p, tab } = await profile(t, 1100, false), q = await tab({ enterApp: false })
  await load(p); await load(q)
  const a = await op(p,'createBoard'), b = await op(q,'createBoard','未命名画布')
  assert.notEqual(a.id, b.id)
  const before = await op(p,'listBoards')
  const first = await op(p,'interactionNow'), latest = await op(q,'interactionNow')
  assert.ok(latest.updatedAt > first.updatedAt)
  assert.equal(await op(q, 'persistView', a.id, view(9), latest), true)
  assert.equal(await op(p, 'persistView', a.id, view(-100), first), false, 'late pagehide/retry cannot replace the newer gesture')
  assert.deepEqual((await op(p,'loadBoard',a.id)).view, view(9))
  assert.deepEqual((await op(p,'loadBoard',b.id)).view, originView)
  assert.deepEqual(await op(p,'listBoards'), before)
  const race = await Promise.allSettled([op(p,'renameBoard',a.id,a.revision,'第一个'), op(q,'renameBoard',a.id,a.revision,'第二个')])
  const ok = race.filter(x => x.status === 'fulfilled').map(x=>x.value)
  assert.equal(ok.length,1); assert.match(String(race.find(x => x.status === 'rejected').reason), /没有覆盖/)
  assert.equal((await op(p,'loadBoard',a.id)).board.title,ok[0].title)
  assert.deepEqual(await op(q,'loadBoard',b.id),{board:b,view:originView,viewReset:false})
  await p.reload(); await p.addScriptTag({content:source})
  assert.deepEqual((await op(p,'loadBoard',a.id)).view,view(9))
  assert.deepEqual(await p.evaluate(async () => (await indexedDB.databases()).map(v => [v.name,v.version])),[['orbit.canvas',60]])
})

test('异常视角仅回正显示：读取不重写；异常内容行拒绝覆盖（包含缺少索引字段）', async t => {
  const {page:p}=await profile(t,1100,false); await load(p)
  const a=await op(p,'createBoard','保留此内容')
  async function raw(store, method, value) {
    return p.evaluate(async ([store,method,value])=>{
      const db = await new Promise((ok,no)=>{const req=indexedDB.open('orbit.canvas');req.onsuccess=()=>ok(req.result);req.onerror=()=>no(req.error)})
      try {return await new Promise((ok,no)=>{
        const tx = db.transaction(store, method==='get'?'readonly':'readwrite')
        const req=tx.objectStore(store)[method](value)
        tx.oncomplete=()=>ok(req.result);tx.onabort=()=>no(tx.error)
      })} finally {db.close()}
    },[store,method,value])
  }
  const bad={boardId:a.id,cx:99,cy:0,scale:0,updatedAt:1,writer:'test'}
  await raw('views','put',bad)
  assert.deepEqual(await op(p,'loadBoard',a.id),{board:a,view:originView,viewReset:true})
  assert.deepEqual(await raw('views','get',a.id),bad)
  await op(p,'persistView',a.id,view(7),await op(p,'interactionNow'))
  assert.deepEqual((await op(p,'loadBoard',a.id)).view,view(7))
  const malformed={id:a.id,title:a.title,revision:a.revision,createdAt:a.createdAt}
  await raw('boards','put',malformed)
  await assert.rejects(()=>op(p,'listBoards'), /记录异常/)
  await assert.rejects(()=>op(p,'renameBoard',a.id,a.revision,'禁止覆盖'), /记录异常/)
  assert.deepEqual(await raw('boards','get',a.id),malformed)
})

test('旧连接阻塞会立即报告且不会晚写，释放后仅显式重试执行',async t=>{
  const {page:p,tab}=await profile(t,1100,false),q=await tab({enterApp:false});await load(p);await load(q)
  await p.evaluate(()=>new Promise((ok,no)=>{
    const req=indexedDB.open('orbit.canvas',10)
    req.onupgradeneeded=()=>{const db=req.result;db.createObjectStore('boards',{keyPath:'id'}).createIndex('updatedAt','updatedAt');db.createObjectStore('views',{keyPath:'boardId'})}
    req.onsuccess=()=>{globalThis.held=req.result;ok()};req.onerror=()=>no(req.error)
  }))
  await assert.rejects(()=>op(q,'createBoard','不能晚写'), /旧页面阻塞/)
  // A native open queued after close is a deterministic barrier behind the
  // blocked upgrade. Playwright's waitForFunction(async()=>false) may make
  // the Promise itself truthy before resolving the boolean, so inspect actual
  // IDB state instead of that driver predicate.
  const released=await p.evaluate(()=>new Promise((ok,no)=>{
    held.close()
    const req=indexedDB.open('orbit.canvas')
    req.onsuccess=()=>{const db=req.result;ok({version:db.version,names:[...db.objectStoreNames]});db.close()}
    req.onerror=()=>no(req.error)
  }))
  assert.deepEqual(released,{version:60,names:['assets','boards','edges','groups','nodes','thumbnails','views']})
  // The native DB can be ready just before the Dexie wrapper's ready event.
  // Poll only the actual repository response; no retried mutation.
  let before
  const until=Date.now()+15000
  while(before===undefined){
    try{before=await op(q,'listBoards')}
    catch(e){if(Date.now()>=until||!/旧页面阻塞/.test(String(e)))throw e;await q.waitForTimeout(30)}
  }
  assert.deepEqual(before,[],'releasing the old connection must not resume the rejected write')
  const b=await op(q,'createBoard','明确重试')
  assert.deepEqual((await op(q,'listBoards')).map(v=>v.id),[b.id])
})

test('未来数据库被拒绝读写：旧客户端不修复也不删除数据',async t=>{
  const {page:p}=await profile(t,1100,false);await load(p)
  await p.evaluate(()=>new Promise((ok,no)=>{
    const req=indexedDB.open('orbit.canvas',70)
    req.onupgradeneeded=()=>req.result.createObjectStore('future').put('保留','marker')
    req.onsuccess=()=>{req.result.close();ok()};req.onerror=()=>no(req.error)
  }))
  await assert.rejects(()=>op(p,'createBoard','不能实施的晚写'),/版本/)
  await assert.rejects(()=>op(p,'listBoards'),/版本/)
  const snapshot=await p.evaluate(()=>new Promise((ok,no)=>{
    const req=indexedDB.open('orbit.canvas')
    req.onsuccess=()=>{
      const db=req.result,tx=db.transaction('future'),r=tx.objectStore('future').get('marker')
      tx.oncomplete=()=>{ok([db.version,[...db.objectStoreNames],r.result]);db.close()}
      tx.onabort=()=>no(tx.error)
    };req.onerror=()=>no(req.error)
  }))
  assert.deepEqual(snapshot,[70,['future'],'保留'])
})

test('初始读连接故障可重试；新建第二表空间不足时整笔回滚，显式重试后才新增',async t=>{
  const {page:p}=await profile(t,1100,false);await load(p)
  const old=await op(p,'createBoard','原有合成画布')
  await p.reload()
  await p.evaluate(()=>{
    const original=IDBDatabase.prototype.transaction, add=IDBObjectStore.prototype.add
    globalThis.readFault=true;globalThis.quotaFault=false
    IDBDatabase.prototype.transaction=function(stores,mode,...rest) {
      if(this.name==='orbit.canvas' && readFault && (!mode || mode==='readonly')) throw new DOMException('Synthetic','UnknownError')
      return original.call(this,stores,mode,...rest)
    }
    IDBObjectStore.prototype.add=function(...args){
      if(this.transaction.db.name==='orbit.canvas' && this.name==='views' && quotaFault) throw new DOMException('Synthetic','QuotaExceededError')
      return add.apply(this,args)
    }
  })
  await p.addScriptTag({content:source})
  await assert.rejects(()=>op(p,'listBoards'),/读取/)
  await p.evaluate(()=>{globalThis.readFault=false})
  assert.deepEqual(await op(p,'listBoards'),[old])
  await p.evaluate(()=>{globalThis.quotaFault=true})
  await assert.rejects(()=>op(p,'createBoard','不应留下半张画布'),/空间不足/)
  assert.deepEqual(await op(p,'listBoards'),[old])
  await p.evaluate(()=>{globalThis.quotaFault=false})
  const added=await op(p,'createBoard','正常重试')
  assert.deepEqual((await op(p,'listBoards')).map(x=>x.id).sort(),[old.id,added.id].sort())
})

test('真实 V1 native10 直接迁移到 Dexie V6 native60 保留原板、名称、版本、视角，新增表为空，旧客户端误写被拒绝', async t=>{
  const {page:p,tab}=await profile(t,1100,false);await load(p)
  const legacyBoard={id:'legacy-board-v1',title:'升级前画板',createdAt:100,updatedAt:987654,revision:'legacy-revision-v1'}
  const legacyView={boardId:legacyBoard.id,cx:-1234.25,cy:789.5,scale:.25,updatedAt:1234567,writer:'legacy-window'}
  await p.evaluate(([board,view])=>new Promise((r,j)=>{
    const q=indexedDB.open('orbit.canvas',10)
    q.onupgradeneeded=()=>{
      const db=q.result,b=db.createObjectStore('boards',{keyPath:'id'})
      b.createIndex('updatedAt','updatedAt');b.put(board)
      db.createObjectStore('views',{keyPath:'boardId'}).put(view)
    }
    q.onsuccess=()=>{q.result.close();r()};q.onerror=()=>j(q.error)
  }),[legacyBoard,legacyView])
  assert.deepEqual(await op(p,'listBoards'),[legacyBoard])
  const scene=await op(p,'loadScene',legacyBoard.id)
  assert.deepEqual(scene.board,legacyBoard);assert.deepEqual(scene.nodes,[]);assert.deepEqual(scene.edges,[])
  assert.deepEqual(await op(p,'loadBoard',legacyBoard.id),{board:legacyBoard,view:{cx:-1234.25,cy:789.5,scale:.25},viewReset:false})
  const rows=await p.evaluate(async()=>{
    const req=q=>new Promise((r,j)=>{q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error)})
    const db=await req(indexedDB.open('orbit.canvas'))
    try{const names=[...db.objectStoreNames],tx=db.transaction(names)
      return {names,version:db.version,rows:await Promise.all(names.map(n=>req(tx.objectStore(n).getAll())))}
    }finally{db.close()}
  })
  assert.deepEqual(rows,{names:['assets','boards','edges','groups','nodes','thumbnails','views'],version:60,rows:[[],[legacyBoard],[],[],[],[],[legacyView]]})
  const stale=await tab({enterApp:false});await load(stale)
  const error=await stale.evaluate(()=>new Promise(resolve=>{
    const q=indexedDB.open('orbit.canvas',10);q.onsuccess=()=>{q.result.close();resolve(null)};q.onerror=()=>resolve(q.error.name)
  }))
  assert.equal(error,'VersionError');assert.deepEqual(await op(p,'listBoards'),[legacyBoard])
})

test('精确 V2 native20 混合素材与 Blob 原样升级到 Dexie V6，旧 V2 客户端拒绝降级，没有自动创建关系',async t=>{
  const {page:p,tab}=await profile(t,1100,false);await load(p)
  const legacy={id:'legacy-20',title:'V2 混合灵感板',createdAt:111,updatedAt:999,revision:'board20rev'}
  const view={boardId:legacy.id,cx:-112.25,cy:33.5,scale:1.25,updatedAt:987,writer:'v2-writer'}
  const base={boardId:legacy.id,x:-10,y:20,width:240,height:160}
  const make=(i,kind,extra)=>({...base,id:'old-node-'+i,revision:'node-'+i+'-rev',z:i,x:base.x+i*33,kind,...extra})
  const records=[make(0,'text',{text:'中文原文😀\n第二行',fontSize:24,bold:true,color:'#334455',align:'left'}),make(1,'note',{text:'旧便签',fontSize:18,fill:'#fff1b5',align:'right'}),make(2,'shape',{text:'旧菱形',shape:'diamond',fill:'transparent',stroke:'#4b85db',strokeWidth:2}),make(3,'image',{assetId:'old-image',alt:'旧图',width:40,height:30})]
  const before=await p.evaluate(async ({legacy,view,records})=>{
    // Real decodable fixture; original and preview intentionally separate Blob values.
    const c=document.createElement('canvas');c.width=40;c.height=30
    const g=c.getContext('2d');g.fillStyle='#759ab8';g.fillRect(0,0,40,30)
    const blob=await new Promise(r=>c.toBlob(r,'image/png'))
    const p=document.createElement('canvas');p.width=20;p.height=15;p.getContext('2d').drawImage(c,0,0,20,15)
    const preview=await new Promise(r=>p.toBlob(r,'image/png'))
    const asset={id:'old-image',boardId:legacy.id,blob,preview,mime:'image/png',width:40,height:30,bytes:blob.size}
    await new Promise((r,j)=>{
      const q=indexedDB.open('orbit.canvas',20);q.onerror=()=>j(q.error)
      q.onupgradeneeded=()=>{
        const d=q.result,b=d.createObjectStore('boards',{keyPath:'id'});b.createIndex('updatedAt','updatedAt');b.put(legacy)
        d.createObjectStore('views',{keyPath:'boardId'}).put(view)
        const n=d.createObjectStore('nodes',{keyPath:'id'});n.createIndex('boardId','boardId');n.createIndex('assetId','assetId');for(const rec of records)n.put(rec)
        const a=d.createObjectStore('assets',{keyPath:'id'});a.createIndex('boardId','boardId');a.put(asset)
      };q.onsuccess=()=>{q.result.close();r()}
    })
    return {...asset,blob:[...new Uint8Array(await blob.arrayBuffer())],preview:[...new Uint8Array(await preview.arrayBuffer())]}
  },{legacy,view,records})
  const loaded=await op(p,'loadScene',legacy.id);assert.deepEqual(loaded,{board:legacy,nodes:records,edges:[],groups:[]})
  assert.deepEqual((await op(p,'loadBoard',legacy.id)).view,{cx:view.cx,cy:view.cy,scale:view.scale})
  const persisted=await p.evaluate(async()=>{
    const req=q=>new Promise((r,j)=>{q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error)})
    const d=await req(indexedDB.open('orbit.canvas'))
    try{const version=d.version,names=[...d.objectStoreNames],tx=d.transaction(names)
      const [assets,rawBoards,edges,groups,nodes,thumbnails,views]=await Promise.all(names.map(n=>req(tx.objectStore(n).getAll())))
      const a=assets[0];return {version,names,rawBoards,edges,groups,nodes,thumbnails,views,asset:{...a,blob:[...new Uint8Array(await a.blob.arrayBuffer())],preview:[...new Uint8Array(await a.preview.arrayBuffer())]}}
    }finally{d.close()}
  })
  assert.deepEqual(persisted,{version:60,names:['assets','boards','edges','groups','nodes','thumbnails','views'],rawBoards:[legacy],edges:[],groups:[],nodes:records,thumbnails:[],views:[view],asset:before})
  const stale=await tab({enterApp:false});await load(stale)
  assert.equal(await stale.evaluate(()=>new Promise(resolve=>{
    const q=indexedDB.open('orbit.canvas',20);q.onsuccess=()=>{q.result.close();resolve(null)};q.onerror=()=>resolve(q.error.name)
  })),'VersionError')
  assert.deepEqual(await op(p,'loadScene',legacy.id),loaded)
})
