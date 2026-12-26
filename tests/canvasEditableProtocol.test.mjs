import test from 'node:test'
import assert from 'node:assert/strict'
import { archiveFormat, boundedJSON, checkManifest, checkScene, effectiveLimits, encodeScene } from '../src/canvas/editableProtocol.ts'
import { remapScene } from '../src/canvas/sceneRemap.ts'
import { createNode } from '../src/canvas/nodes.ts'
import { createGroup } from '../src/canvas/groups.ts'

const l=effectiveLimits()
const scene=()=>({view:{cx:0,cy:0,scale:1},nodes:[],edges:[],groups:[]})
const manifest=(s)=>({format:archiveFormat,formatVersion:1,title:'中文兼容样例',counts:{nodes:s.nodes.length,edges:s.edges.length,groups:s.groups.length,assets:0},scene:{path:'scene.json',bytes:1,sha256:'0'.repeat(64)},assets:[]})
test('v1 最小场景与可选旧字段跨版本兼容；不读数据库版本',()=>{
  const empty=scene();assert.deepEqual(checkScene(empty,checkManifest(manifest(empty),l),l),empty)
  const n=createNode('text','private-source',{x:10,y:-9}),b=createNode('note','private-source',{x:0,y:0},3)
  const g=createGroup('private-source','测试组');n.groupId=g.id;b.groupId=g.id;n.text='你好 🌞'
  const out=encodeScene(remapScene({nodes:[n,b],edges:[],groups:[g]},'scene',true),empty.view)
  assert.doesNotMatch(JSON.stringify(out),/private-source|boardId|revision/)
  assert.ok(out.nodes.every(n=>/^n\d{6}$/.test(n.id)&&n.groupId===out.groups[0].id))
  assert.equal(checkScene(out,manifest(out),l).nodes[0].text,n.text)
})
test('未知工程版本、越权字段、非有限视角和不一致对象数量拒绝',()=>{
  const s=scene(),m=manifest(s)
  assert.throws(()=>checkManifest({...m,formatVersion:3},l),/版本/)
  assert.throws(()=>checkManifest({...m,dbVersion:1},l),/清单/)
  assert.throws(()=>checkScene({...s,view:{...s.view,cx:Infinity}},m,l),/视角/)
  assert.throws(()=>checkScene({...s,undo:[]},m,l),/场景/)
  assert.throws(()=>checkScene(s,{...m,counts:{...m.counts,nodes:1}},l),/数量/)
})
test('重复对象、导图循环、失效引用、未来画笔版本和超深树均拒绝',()=>{
  const src=scene(),a=createNode('mind','local',{x:0,y:0}),b=createNode('mind','local',{x:40,y:10})
  b.parentId=a.id;const stroke=createNode('stroke','local',{x:20,y:20})
  const s=encodeScene(remapScene({nodes:[a,b,stroke],edges:[],groups:[]},'scene',true),src.view)
  const check=mut=>{const obj=structuredClone(s);mut(obj);assert.throws(()=>checkScene(obj,manifest(obj),l))}
  check(s=>s.nodes.push(s.nodes[0]))
  check(s=>{s.nodes[0].parentId=s.nodes[1].id})
  check(s=>{s.nodes[1].parentId='n999999'})
  check(s=>{s.nodes[2].brush.version=2})
  check(s=>{s.nodes[2].brush.extension=true})
  assert.throws(()=>checkScene(s,manifest(s),effectiveLimits({treeDepth:1})),/层级/)
})
test('兼容预算只可收紧；先限制 UTF-8 与 JSON 深度，文本内括号不计',async()=>{
  assert.throws(()=>effectiveLimits({points:l.points+1}))
  assert.throws(()=>effectiveLimits({ratio:0}))
  assert.throws(()=>effectiveLimits({unknown:1}))
  const text={name:'[[]]]\"{{{{'}
  assert.deepEqual(await boundedJSON(new Blob([JSON.stringify(text)]),1),text)
  await assert.rejects(boundedJSON(new Blob(['[[[]]]']),2),/嵌套/)
  await assert.rejects(boundedJSON(new Blob([new Uint8Array([255])]),5),/UTF-8/)
})
