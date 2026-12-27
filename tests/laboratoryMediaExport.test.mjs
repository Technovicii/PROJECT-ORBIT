import test from 'node:test'
import assert from 'node:assert/strict'
import {crc32} from 'node:zlib'
import {safeOutputName,uniqueOutputNames} from '../src/laboratory/tools/mediaShared/names.ts'
import {MEDIA_LIMITS as L} from '../src/laboratory/tools/mediaShared/limits.ts'
import {exportMedia} from '../src/laboratory/tools/mediaShared/export.ts'
const body=(s='sample',name='sample.pdf')=>({name,blob:new Blob([s],{type:'application/pdf'})})
const dom=(name)=>new DOMException(name,name)
function fake(w,fn){
  const before=globalThis.window;globalThis.window=w
  return fn().finally(()=>{if(before)globalThis.window=before;else delete globalThis.window})
}
const makeHandle=(name,ops)=>({name,async createWritable(){return {async write(){},async close(){},async abort(){},...ops}}})
const fakeSize=n=>{const b=new Blob(['model']);Object.defineProperty(b,'size',{value:n});return b}

// Independently read STORE central directory, verify member bytes against its CRC, not zip.js's in-memory entries.
function unpack(b){
  const end=b.length-22
  assert.equal(b.readUInt32LE(end),0x06054b50)
  const count=b.readUInt16LE(end+10), size=b.readUInt32LE(end+12)
  let at=b.readUInt32LE(end+16)
  assert.equal(at+size,end)
  const rows=[]
  for(let i=0;i<count;i++){
    assert.equal(b.readUInt32LE(at),0x02014b50);assert.equal(b.readUInt16LE(at+10),0)
    const expected=b.readUInt32LE(at+16), length=b.readUInt32LE(at+24), n=b.readUInt16LE(at+28),
      extra=b.readUInt16LE(at+30),comment=b.readUInt16LE(at+32), local=b.readUInt32LE(at+42)
    assert.equal(b.readUInt32LE(local),0x04034b50)
    const data=local+30+b.readUInt16LE(local+26)+b.readUInt16LE(local+28)
    const bytes=b.subarray(data,data+length), filename=b.toString('utf8',at+46,at+46+n)
    assert.equal(bytes.length,length);assert.equal(crc32(bytes),expected)
    rows.push({filename,value:bytes.toString('utf8')});at+=46+n+extra+comment
  }
  assert.equal(at,end)
  return rows
}

test('#62 输出名移除目录、控制字符、设备名；扩展、UTF-8 字节和命名顺序稳定',()=>{
  assert.equal(safeOutputName('c:\\path\\AUX.pdf'),'_AUX.pdf')
  assert.equal(safeOutputName('../..／CONIN＄.jpg'),'_CONIN$.jpg')
  assert.equal(safeOutputName('  ..doc\u202ec.exe.pdf  .'),'doc_c.exe.pdf')
  assert.equal(safeOutputName('....'),'结果')
  const names=uniqueOutputNames(['rÉ.pdf','re\u0301.PDF','ＲÉ.pdf'],['ré.pdf'])
  assert.deepEqual(names,['rÉ (2).pdf','ré (3).PDF','RÉ (4).pdf'])
  assert.deepEqual(uniqueOutputNames(['ς.pdf','σ.PDF'],['Σ.pdf']),['ς (2).pdf','σ (3).PDF'])
  const long='😀袋'.repeat(100)+'.webp',lots=uniqueOutputNames(Array(512).fill(long))
  assert.equal(new Set(lots).size,512)
  for(const name of lots){assert.ok(Buffer.byteLength(name)<=L.nameBytes);assert.match(name,/\.webp$/);assert.equal(safeOutputName(name),name)}
})

test('#62 原始用户事件请求保存位置，ZIP 逐项写入，只在目录完成后提交；读回顺序/UTF-8/CRC',async()=>{
  const chunks=[],events=[],a=body('试片一','../合成.pdf'),b=body('fixture two','合成.PDF')
  let sync=true
  await fake({showSaveFilePicker(o){assert.ok(sync);assert.equal(o.suggestedName,'成果.zip')
    return makeHandle(o.suggestedName,{async write(x){chunks.push(new Blob([x]))},async close(){events.push('commit')},async abort(){events.push('abort')}})}},async()=>{
    const saved=exportMedia({entries:[a,b],zipName:'成果',sourceNames:['合成.pdf'],onProgress:(d,n)=>events.push(d+'/'+n)})
    sync=false;assert.equal(await saved,'saved')
  })
  assert.deepEqual(events,['0/2','1/2','2/2','commit'])
  assert.deepEqual(unpack(Buffer.from(await new Blob(chunks).arrayBuffer())),[
    {filename:'合成 (2).pdf',value:'试片一'},{filename:'合成 (3).PDF',value:'fixture two'}])
  assert.equal(await a.blob.text(),'试片一')
})

test('#62 取消原生对话框、拒绝授权、原件同名、格式不符、异常句柄均不写盘/不误降级',async()=>{
  const entries=[body()],sourceNames=['sample.pdf']
  const run=()=>exportMedia({entries,sourceNames})
  for(const [name,code] of [['AbortError','cancelled'],['NotAllowedError',null],['SecurityError',null]]) {
    await fake({showSaveFilePicker(){throw dom(name)}},async()=>{if(code)assert.equal(await run(),code);else await assert.rejects(run,{name})})
  }
  for(const [name,match] of [['SAMPLE.PDF',/原件/],['r.txt',/扩展名/],['CON.pdf',/安全文件名/]]) {
    await fake({showSaveFilePicker(){return {name,createWritable(){assert.fail('未验证不能开写')}}}},async()=>assert.rejects(run,match))
  }
  await fake({showSaveFilePicker:()=>undefined},async()=>assert.rejects(run,/无法取得保存位置/))
})

test('#62 混合批次中途取消或配额故障回滚；相同原件可重试；提交临界区不误报取消',async()=>{
  const entries=[body('一','1.pdf'),body('二','2.pdf')], ctl=new AbortController(), events=[]
  const w={showSaveFilePicker:()=>makeHandle('结果.zip',{async write(){events.push('write')},async close(){events.push('commit')},async abort(){events.push('abort')}})}
  await fake(w,async()=>{
    assert.equal(await exportMedia({entries,signal:ctl.signal,onProgress:n=>{if(n===1)ctl.abort()}}),'cancelled')
    assert.ok(events.includes('write'));assert.equal(events.at(-1),'abort');assert.ok(!events.includes('commit'))
    assert.equal(await exportMedia({entries}),'saved');assert.equal(events.at(-1),'commit')
  })
  let aborted=0
  await fake({showSaveFilePicker:()=>makeHandle('out.pdf',{async write(){throw dom('QuotaExceededError')},async abort(){aborted++}})},
    async()=>assert.rejects(exportMedia({entries:[entries[0]]}),/磁盘空间/))
  assert.equal(aborted,1)
  let chunks=0,closed=0
  await fake({showSaveFilePicker:()=>makeHandle('out.zip',{async write(){if(++chunks===2)throw dom('QuotaExceededError')},
    async close(){closed++},async abort(){aborted++}})},async()=>assert.rejects(exportMedia({entries}),/磁盘空间/))
  assert.equal(closed,0);assert.equal(aborted,2)
  const late=new AbortController()
  await fake({showSaveFilePicker:()=>makeHandle('out.pdf',{async close(){late.abort()}})},
    async()=>assert.equal(await exportMedia({entries:[entries[0]],signal:late.signal}),'saved'))
})

test('#62 输出总量先于选择目标检查，普通下载提前拒绝，ZIP 计入目录开销',async()=>{
  let calls=0
  await fake({showSaveFilePicker(){calls++}},async()=>{
    for(const entries of [[],Array(L.maxEntries+1).fill(body()),[body('')],[{name:'a.pdf',blob:fakeSize(L.maxOutputBytes+1)}]])await assert.rejects(exportMedia({entries}))
  })
  assert.equal(calls,0)
  await fake({},async()=>{
    for(const [size,forceZip] of [[L.maxDownloadBytes+1,false],[L.maxDownloadBytes,true]])
      await assert.rejects(exportMedia({entries:[{name:'r.pdf',blob:fakeSize(size)}],forceZip}),/64 MiB/)
  })
})
