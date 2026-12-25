import assert from 'node:assert/strict'
import test from 'node:test'
import { CanvasError } from '../src/canvas/model.ts'
import { createNode, checkedNode, checkedChanges, checkedAsset, nodeEqual, orderNodes, maxAssetBytes, maxImagePixels, maxTextLength } from '../src/canvas/nodes.ts'

const boardId = 'synthetic'
const box = { x:-123, y:456 }
const node = kind => createNode(kind,boardId,box)

test('V2 节点类型默认值、几何约束、纯文本与颜色严格校验',()=>{
  for (const kind of ['text','note','shape']) {
    const n = node(kind)
    assert.equal(n.kind,kind)
    assert.equal(n.x,box.x)
    assert.equal(checkedNode(n,boardId),n)
    for (const invalid of [{x:NaN},{y:Infinity},{width:0},{z:1.2},{boardId:'other'},{kind:'unsupported'},{text:'字'.repeat(maxTextLength+1)}])
      assert.throws(()=>checkedNode({...n,...invalid},boardId),CanvasError)
  }
  const img={...createNode('image',boardId,{...box,width:.0001,height:320}),assetId:'a'}
  assert.equal(checkedNode(img,boardId),img)
  assert.throws(()=>checkedNode({...node('text'),color:'url(https://invalid.example/test)'},boardId),CanvasError)
  const text={...node('text'),text:'中文\n😀 <script>alert(1)</script>  '}
  assert.equal(checkedNode(text,boardId).text,text.text)
  assert.throws(()=>checkedNode({...node('note'),fontSize:999},boardId),CanvasError)
  const shape={...node('shape'),fill:'transparent'}
  assert.equal(checkedNode(shape,boardId).fill,'transparent')
})

test('变更差量拒绝重复 ID、跨板、类型混换；排序和完整 token 比较确定',()=>{
  const a=node('note'), b={...node('shape'),z:1}, c={...a,revision:'new'}
  assert.equal(nodeEqual(a,{...a}),true)
  assert.equal(nodeEqual(a,c),false)
  assert.deepEqual([b,a].sort(orderNodes),[a,b])
  for(const changes of [
    [{before:null,after:null}],
    [{before:a,after:b}],
    [{before:a,after:{...b,id:a.id}}],
    [{before:null,after:{...b,boardId:'other'}}],
    [{before:null,after:a},{before:null,after:a}],
  ])assert.throws(()=>checkedChanges(boardId,changes),CanvasError)
  assert.doesNotThrow(()=>checkedChanges(boardId,[{before:a,after:{...a,x:12}},{before:null,after:b}]))
})

test('图片记录只接受限定 MIME/字节/尺寸；Blob 与预览独立存储',()=>{
  const blob = new Blob(['synthetic'],{type:'image/png'})
  const asset={id:'a',boardId,mime:'image/png',blob,preview:blob,width:128,height:64,bytes:blob.size}
  assert.equal(checkedAsset(asset,boardId),asset)
  for(const broken of [{mime:'image/svg+xml'},{width:maxImagePixels+1},{bytes:maxAssetBytes+1},{bytes:0},{boardId:'other'},{preview:new Blob()}])
    assert.throws(()=>checkedAsset({...asset,...broken},boardId),CanvasError)
})
