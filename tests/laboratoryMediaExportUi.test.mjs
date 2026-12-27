// Direct API integration in a real offline Chromium. For end-user routing and workbenches see #62 joint UI tests.
// Test picker chooses an OPFS handle; the ensuing stream, abort and persisted bytes are native browser operations.
import test, {before} from 'node:test'
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {build} from 'vite'
import {origin, profile} from './browserProfile.mjs'

let harness
before(async()=>{
  const r=await build({configFile:false,logLevel:'error',build:{write:false,
    lib:{entry:resolve('src/laboratory/tools/mediaShared/export.ts'),name:'orbitExport',formats:['iife']}}})
  harness=(Array.isArray(r)?r[0]:r).output.find(c=>c.type==='chunk').code
})

async function setup(t){
  const {page}=await profile(t,1000,false)
  await page.goto(origin)
  await page.addScriptTag({content:harness})
  await page.evaluate(()=>{
    const button=document.createElement('button')
    button.textContent='导出合成测试结果';document.body.prepend(button)
    const entry=(name,s)=>({name,blob:new Blob([s])})
    window.fixtureEntries=[entry('用例.pdf','合成对象 A'),entry('用例.PDF','Synthetic B')]
    button.onclick=()=>{
      window.fixtureResult='pending';window.fixtureSync=true
      queueMicrotask(()=>{window.fixtureSync=false})
      const options=window.fixtureOptions()
      window.orbitExport.exportMedia(options).then(v=>{window.fixtureResult=v})
        .catch(e=>{window.fixtureResult=e.name+': '+e.message})
    }
  })
  return page
}
const click=p=>p.getByRole('button',{name:'导出合成测试结果',exact:true}).click()
const done=(p,result)=>p.waitForFunction(s=>window.fixtureResult===s,result)
test('#62 用户点击→真实 OPFS 暂存→中途取消不替换原结果；重试后才发布 ZIP，原件未改',async t=>{
  const p=await setup(t)
  await p.evaluate(async()=>{
    const dir=await navigator.storage.getDirectory(),marker='old result is intact'
    const file=async(name,s)=>{const h=await dir.getFileHandle(name,{create:true});const w=await h.createWritable();await w.write(s);await w.close();return h}
    window.fixtureSource=await file('用例.pdf','synthetic original')
    window.fixtureHandle=await file('批次.zip',marker)
    window.fixtureCancel=true;window.fixtureActivated=[]
    Object.defineProperty(window,'showSaveFilePicker',{configurable:true,value:()=>{
      window.fixtureActivated.push(window.fixtureSync && navigator.userActivation.isActive)
      return window.fixtureHandle
    }})
    window.fixtureOptions=()=>{
      const ctl=new AbortController()
      return {entries:window.fixtureEntries,sourceNames:['用例.pdf'],onProgress:n=>{
        if(n===1 && window.fixtureCancel)ctl.abort()
      },signal:ctl.signal}
    }
  })
  await click(p);await done(p,'cancelled')
  assert.equal(await p.evaluate(async()=>await(await window.fixtureHandle.getFile()).text()),'old result is intact')
  await p.evaluate(()=>{window.fixtureCancel=false})
  await click(p);await done(p,'saved')
  const result=await p.evaluate(async()=>{
    const a=new Uint8Array(await(await window.fixtureHandle.getFile()).arrayBuffer()),v=new DataView(a.buffer)
    return {source:await(await window.fixtureSource.getFile()).text(),n:v.getUint16(a.length-12,true),
      end:v.getUint32(a.length-22,true),active:window.fixtureActivated}
  })
  assert.deepEqual(result,{source:'synthetic original',n:2,end:0x06054b50,active:[true,true]})
})
test('#62 普通下载交由浏览器，下载事件及收到的真实字节可读，URL 离开时释放',async t=>{
  const p=await setup(t)
  await p.evaluate(()=>{
    const create=URL.createObjectURL.bind(URL),revoke=URL.revokeObjectURL.bind(URL)
    window.fixtureURLs=new Set()
    URL.createObjectURL=b=>{const u=create(b);window.fixtureURLs.add(u);return u}
    URL.revokeObjectURL=u=>{window.fixtureURLs.delete(u);revoke(u)}
    Object.defineProperty(window,'showSaveFilePicker',{configurable:true,value:undefined})
    window.fixtureOptions=()=>({entries:[window.fixtureEntries[0]],sourceNames:['用例.pdf']})
  })
  const [d]=await Promise.all([p.waitForEvent('download'),click(p)])
  await done(p,'downloaded')
  assert.equal(d.suggestedFilename(),'用例 (2).pdf')
  const pieces=[]
  for await(const c of await d.createReadStream())pieces.push(c)
  assert.equal(Buffer.concat(pieces).toString(),'合成对象 A')
  assert.deepEqual(await p.evaluate(()=>{const before=window.fixtureURLs.size
    window.dispatchEvent(new PageTransitionEvent('pagehide'));return [before,window.fixtureURLs.size]}),[1,0])
})
