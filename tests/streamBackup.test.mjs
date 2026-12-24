import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHash } from 'node:crypto'
import { fixture, fixtureId, fixturePath, inconsistentSize, manifest } from './backupFixtures.mjs'
import { enter, profile } from './browserProfile.mjs'

const empty = { sections:[], entries:[], originals:[] }
const button=(d,name)=>d.getByRole('button',{name,exact:true})
const status=(d,pattern)=>d.getByRole('status').filter({hasText:pattern}).waitFor()
const error=(d,pattern)=>d.getByRole('alert').filter({hasText:pattern}).waitFor()
const records=p=>p.evaluate(()=>backupQA.rawRecords())
const open=async p=>{
  await p.getByRole('button',{name:'备份与恢复'}).click()
  return p.getByRole('dialog',{name:'备份与恢复'})
}
const upload=(d,buf)=>d.getByLabel('选择备份 ZIP').setInputFiles({name:'example.zip',mimeType:'application/zip',buffer:buf})
async function validV2(n=1) {
  const m=manifest(); m.formatVersion=2
  if(n===1) return fixture({data:m})
  const second=fixtureId.replace(/^0/,'a'),bytes='second example'
  m.files.push({...m.files[0],id:second,path:'files/'+second,size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')})
  return fixture({data:m,files:[[fixturePath,'synthetic fixture'],['files/'+second,bytes]],level:6})
}

test('V2 选定目标逐块写入、慢写入背压与中途取消：不关闭成品、不启动下载，重试恢复可用',async t=>{
  const {page}=await profile(t)
  const seen=[]
  page.on('download', d=>seen.push(d.suggestedFilename()))
  await page.evaluate(async()=>{
    await backupQA.seed()
    window.measure={writes:0,active:0,max:0,closed:0,aborted:0}
    window.showSaveFilePicker=async()=>({name:'slow.zip',createWritable:async()=>({
      async write(bytes) {
        if(!(bytes instanceof Uint8Array)) throw Error('expected chunked byte writes, not finished Blob')
        measure.active++;measure.max=Math.max(measure.max,measure.active);measure.writes++
        if(measure.writes===2) await new Promise(y=>{window.unstall=y})
        measure.active--
      }, async close(){measure.closed++}, async abort(){measure.aborted++},
    })})
  })
  const before=await records(page), d=await open(page)
  await button(d,'导出备份').click()
  await page.waitForFunction(()=>typeof window.unstall==='function')
  assert.deepEqual(await page.evaluate(()=>measure),{writes:2,active:1,max:1,closed:0,aborted:0})
  await button(d,'取消操作').click();await page.evaluate(()=>unstall())
  await status(d,/取消/)
  const stopped=await page.evaluate(()=>measure)
  assert.equal(stopped.closed,0);assert.equal(stopped.aborted,1);assert.equal(stopped.max,1);assert.equal(stopped.writes,2)
  assert.deepEqual(await records(page),before);assert.deepEqual(seen,[])
  await button(d,'导出备份').click();await status(d,/已写入.*slow.zip/)
  const after=await page.evaluate(()=>measure)
  assert.ok(after.writes>2);assert.equal(after.closed,1);assert.equal(after.aborted,1);assert.equal(after.max,1)
})

test('V2 暂存成功但主库不可见；刷新模拟预检后中断，自动清理；并发非空拒绝，旧库保留',async t=>{
  const {page,tab}=await profile(t),archive=await validV2(2)
  let d=await open(page)
  await upload(d,archive);await status(d,/预检通过/)
  const stageCount=async p=>p.evaluate(async()=>{
    if (!(await indexedDB.databases()).some(db=>db.name==='orbit.library.restore-stage')) return 0
    const db=await new Promise((y,n)=>{const r=indexedDB.open('orbit.library.restore-stage');r.onsuccess=()=>y(r.result);r.onerror=()=>n(r.error)})
    try{return await new Promise((y,n)=>{const r=db.transaction('files').objectStore('files').count();r.onsuccess=()=>y(r.result);r.onerror=()=>n(r.error)})}
    finally{db.close()}
  })
  assert.equal(await stageCount(page),2);assert.deepEqual(await records(page),empty)
  const other=await tab()
  const otherDialog=await open(other);await upload(otherDialog,archive);await error(otherDialog,/另一个页面|其他页面|暂存/)
  assert.equal(await stageCount(other),2)
  // Navigation creates a fresh realm without a chance for the React preview to explicitly dispose.
  await page.goto('about:blank');await enter(page)
  for (let i=0; i<50 && await stageCount(page); i++) await new Promise(y=>setTimeout(y,50))
  assert.equal(await stageCount(page),0);assert.deepEqual(await records(page),empty)
  d=await open(page);await upload(d,archive);await status(d,/预检通过/)
  await other.evaluate(()=>backupQA.service.createSection('并发保存的板块'))
  const keep=await records(other)
  await button(d,'确认恢复').click();await error(d,/空资料库/)
  assert.deepEqual(await records(page),keep);assert.equal(await stageCount(other),0)
})

test('V2 控制范围：小型缺件、意外成员、未知版本、错误摘要、声明超限，主库均无部分结果',async t=>{
  const {page}=await profile(t),d=await open(page)
  const second=fixtureId.replace(/^0/,'a')
  // 18 actual bytes against a declared 17; exercises the real streaming output guard with a tiny safe fixture.
  const inputs=[await inconsistentSize(2)]
  for (const change of [m=>{m.formatVersion=999},m=>{m.files[0].sha256='a'.repeat(64)},
    m=>{m.files[0].size=100*(2**20)+1},m=>{m.files.push({...m.files[0],id:second,path:'files/'+second})},
    m=>{m.files[0].path='files/not-an-id'},m=>{m.files.push({...m.files[0]})}]) {
    const m=manifest();m.formatVersion=2;change(m);inputs.push(await fixture({data:m}))
  }
  const m=manifest();m.formatVersion=2
  inputs.push(await fixture({data:m,files:[[fixturePath,'synthetic fixture'],['extra.txt','xx']]}))
  for(const input of inputs){
    await upload(d,input);await error(d,/无法恢复|预检失败/);assert.deepEqual(await records(page),empty)
  }
  await upload(d,await validV2());await status(d,/预检通过/)
  await button(d,'确认恢复').click();await status(d,/恢复成功/)
  assert.equal((await records(page)).entries.length,1)
})

test('普通下载超过 128 MiB 逻辑上限不启动导出、不偷偷截断，用户资料仍在',async t=>{
  const {page}=await profile(t)
  const files=[]
  page.on('download',d=>files.push(d.suggestedFilename()))
  await page.context().addInitScript(()=>{window.showSaveFilePicker=undefined})
  await page.evaluate(async()=>{
    window.showSaveFilePicker=undefined
    const mib=new Blob([new Uint8Array(2**20)]), data=new Blob(Array(65).fill(mib),{type:'text/plain'})
    for (const n of [1,2]){
      const id=n.toString().padStart(32,'0'),entry={id,name:'同名.txt',displayName:'边界'+n,size:data.size,type:data.type,importedAt:42,sectionId:null,tags:[]}
      await backupQA.mutateStore('entries','add',entry)
      await backupQA.mutateStore('originals','add',{id,format:'raw-v1',data})
    }
  })
  await enter(page)
  const d=await open(page)
  await d.getByText(/已超出本保存方式的完整备份上限/).waitFor()
  assert.equal(await button(d,'导出备份').isDisabled(),true)
  assert.deepEqual(files,[])
  for (const n of [1,2])assert.equal(await page.evaluate(async id=>(await backupQA.row('originals',id)).data.size,n.toString().padStart(32,'0')),65*2**20)
})

test('无 Web Locks、无系统另存为：本环境导出的小 V2 可在同能力的独立空配置完整恢复',async t=>{
  const configure=async p=>{
    await p.context.addInitScript(()=>{
      Object.defineProperty(navigator,'locks',{value:undefined})
      window.showSaveFilePicker=undefined
    })
    await enter(p.page)
  }
  const src=await profile(t,375,false); await configure(src)
  await src.page.evaluate(()=>backupQA.seed())
  const expected=await records(src.page), sourceDialog=await open(src.page)
  const next=src.page.waitForEvent('download')
  await button(sourceDialog,'导出备份').click(); const zip=await next
  await status(sourceDialog,/已发起下载.*无法确认/)
  const target=await profile(t,375,false); await configure(target)
  const destDialog=await open(target.page)
  await destDialog.getByLabel('选择备份 ZIP').setInputFiles(await zip.path())
  await status(destDialog,/预检通过/);assert.deepEqual(await records(target.page),empty)
  await button(destDialog,'确认恢复').click();await status(destDialog,/恢复成功/)
  const restored=await records(target.page)
  // Local transaction generations are intentionally not serialised in V2. The new
  // pair must get a new generation while the original ids, bytes and metadata match.
  for(const [i,e] of restored.entries.entries()){
    assert.match(e.payloadRevision,/^[a-f0-9]{32}$/)
    assert.notEqual(e.payloadRevision,expected.entries[i].payloadRevision)
  }
  const compare=db=>({...db,entries:db.entries.map(({payloadRevision,...logical})=>logical)})
  assert.deepEqual(compare(restored),compare(expected))
})

test('第 2 件暂存或第 2 件正式写入模拟配额失败：正式库仍空，暂存可完整清理并重试',async t=>{
  const {page}=await profile(t), d=await open(page),archive=await validV2(2)
  const inject=async name=>page.evaluate(name=>{
    const add=IDBObjectStore.prototype.add
    window.quotaProbe={calls:0,hit:false}
    IDBObjectStore.prototype.add=function(...args){
      if(this.name===name && ++quotaProbe.calls===2){
        quotaProbe.hit=true
        throw new DOMException('synthetic quota failure','QuotaExceededError')
      }
      return add.apply(this,args)
    }
    window.restoreAdd=()=>{IDBObjectStore.prototype.add=add}
  },name)
  const clear=async()=>{
    assert.equal(await page.evaluate(()=>{restoreAdd();return quotaProbe.hit}),true)
    assert.deepEqual(await records(page),empty)
    const left=await page.evaluate(async()=>{
      const db=await new Promise((y,n)=>{const r=indexedDB.open('orbit.library.restore-stage');r.onsuccess=()=>y(r.result);r.onerror=()=>n(r.error)})
      try{return await new Promise((y,n)=>{const r=db.transaction('files').objectStore('files').count();r.onsuccess=()=>y(r.result);r.onerror=()=>n(r.error)})}
      finally{db.close()}
    })
    assert.equal(left,0)
  }
  await inject('files'); await upload(d,archive);await error(d,/空间不足/);await clear()
  await upload(d,archive);await status(d,/预检通过/)
  await inject('originals');await button(d,'确认恢复').click();await error(d,/空间不足/);await clear()
  await upload(d,archive);await status(d,/预检通过/);await button(d,'确认恢复').click();await status(d,/恢复成功/)
  assert.equal((await records(page)).originals.length,2)
})
