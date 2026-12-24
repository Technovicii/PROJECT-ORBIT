import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { fixturePath, inconsistentSize } from './backupFixtures.mjs'
import { test } from 'node:test'
import { ZipWriter, Uint8ArrayWriter, Uint8ArrayReader } from '@zip.js/zip.js'
import { build } from 'vite'
import { profile } from './browserProfile.mjs'

async function ordinaryZip(files, options={}) {
  const writer = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false, zip64: false, ...options })
  for (const [path, data, level=0] of files) await writer.add(path, data == null ? undefined : new Uint8ArrayReader(Buffer.from(data)),
    {directory: data == null, level, extendedTimestamp: false})
  return Buffer.from(await writer.close())
}
async function service(t) {
  const { page } = await profile(t)
  const output = await build({ configFile:false, logLevel:'error',
    build: { write:false, lib:{entry:resolve('src/library/preview/zipPreviewService.ts'), name:'zipReadOnlyQA', formats:['iife']}} })
  await page.addScriptTag({content:(Array.isArray(output)?output[0]:output).output.find(x=>x.type==='chunk').code})
  await page.evaluate(()=>{let input=document.createElement('input');input.id='zip-test-file';input.type='file';document.body.append(input)})
  return page
}
async function load(page, data) {
  await page.locator('#zip-test-file').setInputFiles({name:'synthetic.zip',mimeType:'application/zip',buffer:data})
}
test('普通 ZIP 不依赖备份清单，只读取目录和所选原件；同名、中文、显式空目录及取消', async t=>{
  const page=await service(t)
  const sample=await ordinaryZip([['first/',null],['first/相同.txt','first version',6],
    ['different/相同.txt','second version',6],['空目录/',null],['large.bin',Buffer.alloc(12*1024**2,97)]],
  {dataDescriptor:true,dataDescriptorSignature:true})
  // From an actual file: do not marshal 12 MiB through CDP to upload a test fixture.
  const dir=await mkdtemp(join(tmpdir(),'orbit-zip-preview-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const zipPath=join(dir,'ordinary.zip');await writeFile(zipPath,sample)
  await page.locator('#zip-test-file').setInputFiles(zipPath)
  const result=await page.evaluate(async ()=>{
    const signal=new AbortController().signal
    let read=0, onSlice
    class Measured extends Blob { slice(...args){const part=super.slice(...args);read+=part.size;onSlice?.();return part} }
    const blob=new Measured([document.querySelector('#zip-test-file').files[0]])
    const index=await zipReadOnlyQA.openZipPreview(blob,signal),indexBytes=read
    const first=await index.extract('first/相同.txt',signal)
    const second=await index.extract('different/相同.txt',signal),selectedBytes=read-indexBytes
    const cancel=new AbortController();cancel.abort()
    const canceled=await index.extract('large.bin',cancel.signal).catch(e=>e.name)
    const inflight=new AbortController()
    onSlice=()=>{onSlice=undefined;inflight.abort()}
    const interrupted=await index.extract('large.bin',inflight.signal).catch(e=>e.name)
    const helper=async p=>p.then(()=>false,()=>true)
    const one=index.extract('first/相同.txt',signal)
    const concurrent=await helper(index.extract('first/相同.txt',signal))
    await one;await index.close()
    const closed=await helper(index.extract('first/相同.txt',signal))
    return {paths:index.items.map(e=>e.path).sort(),texts:[await first.text(),await second.text()],name:first.name,
      indexBytes,selectedBytes,archiveBytes:blob.size,canceled,interrupted,concurrent,closed}
  })
  assert.deepEqual(result.paths,['first','first/相同.txt','different','different/相同.txt','空目录','large.bin'].sort())
  assert.deepEqual(result.texts,['first version','second version'])
  assert.equal(result.name,'相同.txt')
  assert.equal(result.canceled,'AbortError');assert.equal(result.interrupted,'AbortError')
  assert.equal(result.concurrent,true);assert.equal(result.closed,true)
  assert.ok(result.archiveBytes>12*1024**2 && result.indexBytes<512*1024 && result.selectedBytes<64*1024)
  t.diagnostic(`完整 ZIP ${result.archiveBytes} B，目录读取 ${result.indexBytes} B，两次提取读取 ${result.selectedBytes} B（Blob.slice 范围合计，不是内存或物理 I/O）`)
})

test('普通 ZIP 的空归档、规范化文件名、超限压缩比和 CRC 异常均有明确边界', async t=>{
  const page=await service(t)
  const paths=await page.evaluate(()=>{
    const valid=(name,dir=false)=>{try{zipReadOnlyQA.validateZipPath(name,dir);return true}catch{return false}}
    return {valid:valid('目录/成绩单.txt'),invalid:[
      '/根.txt','D:/x','..','dir/../test','dir\\test','dir/．．/test','dir/%2e%2e/test',
      '含'+String.fromCharCode(0)+'字','one//two','NUL.txt','末尾.','dir/方向\u202e.txt',
    ].every(path=>!valid(path))}
  })
  assert.deepEqual(paths,{valid:true,invalid:true})
  const check=async(data,path)=>{
    await load(page,data)
    return page.evaluate(async path=>{
      let index
      const signal=new AbortController().signal
      try {
        index=await zipReadOnlyQA.openZipPreview(document.querySelector('#zip-test-file').files[0],signal)
        if(!path)return index.items.length
        const item=index.items.find(e=>e.path===path)
        if(item.blocked)return 'blocked: '+item.blocked
        try {await index.extract(path,signal);return 'delivered'}catch{return 'rejected'}
      }catch{return 'invalid catalog'}finally{await index?.close()}
    },path||'')
  }
  assert.equal(await check(await ordinaryZip([])),0)
  assert.equal(await check(await ordinaryZip([['A.txt','one'],['a.txt','two']])), 'invalid catalog')
  assert.match(await check(await ordinaryZip([['data.txt',Buffer.alloc(256*1024,97),6]]),'data.txt'),/^blocked:/)
  const crc=await ordinaryZip([['plain.txt','synthetic payload']],{dataDescriptor:false})
  const where=crc.indexOf('synthetic payload')
  assert.ok(where>=0);crc[where]^=1
  assert.equal(await check(crc,'plain.txt'),'rejected')
  assert.equal(await check(await inconsistentSize(),fixturePath),'rejected')
  const tooMany=await ordinaryZip(Array.from({length:1001},(_,i)=>['dir'+i+'/',null]))
  assert.equal(await check(tooMany),'invalid catalog')
  const zero=await ordinaryZip([['empty.txt','']],{dataDescriptor:false})
  assert.equal(await check(zero,'empty.txt'),'delivered')
})
