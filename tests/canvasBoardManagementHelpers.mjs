// Acceptance-only entry to the same repository code as the production UI. No runtime test hooks.
import { before } from 'node:test'
import { resolve } from 'node:path'
import { build } from 'vite'
import { origin } from './browserProfile.mjs'

let source
before(async () => {
  const out = await build({ configFile:false, logLevel:'error', build:{write:false,
    lib:{ entry:resolve('tests/canvasCommandHarness.mjs'), formats:['iife'], name:'ops' } } })
  source = (Array.isArray(out) ? out[0] : out).output.find(c => c.type === 'chunk').code
})
export async function attachService(p, blank = false) {
  if (blank) {
    await p.route(origin + '/**', r => r.fulfill({contentType:'text/html',body:'<!doctype html><title>合成画布验收</title>'}))
    await p.goto(origin)
  }
  await p.addScriptTag({content:source})
}
export const op = (p, name, ...args) => p.evaluate(([n,a]) => ops[n](...a), [name,args])
export async function graphBoard(p, title = '车身方案') {
  return p.evaluate(async title => {
    const b = await ops.createBoard(title)
    const node = (kind, x, y, extra, z) => ({...ops.createNode(kind,b.id,{x,y},z),...extra})
    const c=document.createElement('canvas'); c.width=80;c.height=48
    const g=c.getContext('2d');g.fillStyle='#badbd6';g.fillRect(0,0,80,48)
    g.fillStyle='#35766e';g.fillRect(7,17,43,18);g.fillStyle='#e69a50';g.fillRect(52,22,18,13)
    const png=await new Promise(r=>c.toBlob(r,'image/png'))
    const asset={id:crypto.randomUUID(),boardId:b.id,blob:png,preview:png,mime:'image/png',width:80,height:48,bytes:png.size}
    const root=node('mind',120,-40,{text:'研究方向',collapsed:true},0)
    const child=node('mind',310,-40,{text:'折叠内容',parentId:root.id},1)
    const shape=node('shape',-380,-120,{text:'轮廓',shape:'diamond',fill:'#d6e7ff'},2)
    const note=node('note',-180,15,{text:'比例与配色'},3)
    const image=node('image',130,110,{width:160,height:96,assetId:asset.id,alt:'侧视图 A'},4)
    const repeated=node('image',-340,130,{width:80,height:48,assetId:asset.id,alt:'侧视图 B'},5)
    const ep=n=>({kind:'node',nodeId:n.id,anchor:'right'})
    const edge=(from,to,label)=>({...ops.createEdge(b.id,from,to),label,path:'curve',dash:true})
    const edges=[edge(ep(shape),ep(note),'造型思路'),edge(ep(root),{kind:'point',x:-70,y:190},'自由端')]
    const result=await ops.commitScene(b.id,b.revision,{
      changes:[root,child,shape,note,image,repeated].map(after=>({before:null,after})),
      edgeChanges:edges.map(after=>({before:null,after})),assets:[asset]
    })
    await ops.persistView(b.id,{cx:-123.5,cy:17,scale:2.5},ops.interactionNow(),result.board.lifecycle)
    return result.board
  },title)
}
export async function dbSnapshot(p, dbName='orbit.canvas') {
  return p.evaluate(async name=>{
    const req=q=>new Promise((r,j)=>{q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error)})
    const db=await req(indexedDB.open(name))
    try{
      const tables=[...db.objectStoreNames],tx=db.transaction(tables)
      const values=await Promise.all(tables.map(n=>req(tx.objectStore(n).getAll())))
      for(const rows of values)for(const row of rows)for(const key of Object.keys(row))
        if(row[key] instanceof Blob)row[key]={type:row[key].type,bytes:[...new Uint8Array(await row[key].arrayBuffer())]}
      return Object.fromEntries(tables.map((n,i)=>[n,values[i]]))
    }finally{db.close()}
  },dbName)
}
export const belongs = (snapshot, id) => Object.fromEntries(Object.entries(snapshot).map(([table,rows])=>
  [table,rows.filter(row=>table==='boards'?row.id===id:row.boardId===id)]))
