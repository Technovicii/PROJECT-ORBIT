// Deliberately separate from routine npm test. Run npm run test:backup-capacity.
// Uses disposable, independent local Chromium profiles, stdlib Python, and no real data or network.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtempDisposable, readFile, statfs, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { enter, profile } from './browserProfile.mjs'

const run = promisify(execFile), MiB = 2 ** 20
const script = fileURLToPath(new URL('./capacity_oracle.py', import.meta.url))
const py = (...args) => run(process.env.ORBIT_TEST_PYTHON || 'python3', [script, ...args.map(String)])
const dialog = async page => {
  await page.getByRole('button', {name: '备份与恢复'}).click()
  return page.getByRole('dialog', {name:'备份与恢复'})
}
const button = (d,name) => d.getByRole('button', {name,exact:true})
const waitStatus = async (d,re) => {
  await d.getByRole('status').filter({hasText:re}).or(d.getByRole('alert')).first().waitFor({ timeout: 15*60_000 })
  if (await d.getByRole('alert').isVisible()) throw Error('Archive action: ' + await d.getByRole('alert').innerText())
}

// Disks, browser native heaps, JS heaps, and page cache are distinct. Sample, don't call them hard limits.
// On Linux sample the entire browser process tree reported by CDP (excludes Node/Python test fixtures).
async function sample(page, work, dir) {
  const before = Date.now(), cdp = await page.context().newCDPSession(page)
  const browser = page.context().browser(), browserCDP = browser && await browser.newBrowserCDPSession().catch(() => null)
  let stopped = false, timer
  const peak = {samples:0, jsHeapMax:0, processGroupPssMax:null, profileAllocatedMax:null, originUsageMax:null}
  await cdp.send('Performance.enable')
  async function tick() {
    const metrics = await cdp.send('Performance.getMetrics').catch(() => null)
    const js = metrics?.metrics.find(m => m.name === 'JSHeapUsedSize')?.value
    if (js != null) peak.jsHeapMax = Math.max(peak.jsHeapMax, js)
    if (process.platform === 'linux') {
      const ps = await browserCDP?.send('SystemInfo.getProcessInfo').catch(() => null)
      if (ps?.processInfo?.length) {
        const values = await Promise.all(ps.processInfo.map(async p => {
          const data = await readFile('/proc/' + p.id + '/smaps_rollup', 'utf8').catch(() => '')
          const n = data.match(/^Pss:\s+(\d+) kB/m)
          return n ? Number(n[1])*1024 : null
        }))
        // Reject partial samples, e.g. a worker exited between listing and measuring.
        if (values.every(x => x !== null)) peak.processGroupPssMax = Math.max(peak.processGroupPssMax || 0, values.reduce((a,b)=>a+b,0))
      }
      const du = await run('du',['-sk',dir]).catch(()=>null)
      if (du) peak.profileAllocatedMax = Math.max(peak.profileAllocatedMax || 0, parseInt(du.stdout,10)*1024)
    }
    const quota = await page.evaluate(async () => (await navigator.storage.estimate()).usage).catch(()=>null)
    if (quota != null) peak.originUsageMax = Math.max(peak.originUsageMax || 0,quota)
    peak.samples++
  }
  let pending = tick()
  function later() {
    if (!stopped) timer = setTimeout(() => { pending = tick().then(later) }, 1000)
  }
  await pending; later()
  try { await work() }
  finally { stopped = true; clearTimeout(timer); await pending; await tick(); await cdp.detach(); await browserCDP?.detach() }
  return {elapsedMs:Date.now()-before,...peak}
}

async function installSource(page,model) {
  // Reproduce durable #7 payload-v2 records from an independent generator. Routine suites test actual imports.
  // Each stored fixture is copied to one Blob and committed before handling the next. No full logical dataset in RAM.
  await page.evaluate(async sections => {
    for (const s of sections) await backupQA.mutateStore('sections','add',{...s,nameKey:s.name})
    const input=document.createElement('input'); input.type='file'; input.id='oracle-wire'; document.body.append(input)
  },model.sections)
  for (const {entry,sha256,codec,storedSize,path} of model.files) {
    await page.locator('#oracle-wire').setInputFiles(path)
    await page.evaluate(async ({entry,sha256,codec,storedSize}) => {
      const wire=document.querySelector('#oracle-wire').files[0]
      if (wire.size !== storedSize) throw Error('bad test payload')
      const data=new Blob([await wire.arrayBuffer()], {type:codec==='gzip'?'application/gzip':entry.type})
      await backupQA.mutateStore('entries','add',{...entry,storage:{codec,storedSize,sha256}})
      await backupQA.mutateStore('originals','add',{id:entry.id,data,format:'payload-v2',codec,logicalSize:entry.size,storedSize,sha256})
    },{entry,sha256,codec,storedSize})
  }
  await page.locator('#oracle-wire').evaluate(e=>e.remove()); await enter(page)
}

// Checking all stores by key does not load all files even in test instrumentation.
async function counts(page) {
  return page.evaluate(async () => {
    const db=await new Promise((y,n)=>{const r=indexedDB.open('orbit.library');r.onsuccess=()=>y(r.result);r.onerror=()=>n(r.error)})
    try {
      const names=['sections','entries','originals'],tx=db.transaction(names)
      return await Promise.all(names.map(name=>new Promise((y,n)=>{const r=tx.objectStore(name).count();r.onsuccess=()=>y(r.result);r.onerror=()=>n(r.error)})))
    } finally {db.close()}
  })
}

test('真实持久配置：混合原件完整流式导出，Python 逐字节核对，独立空配置离线恢复和逐件下载', {timeout:30*60_000}, async t => {
  const mib=Number(process.env.ORBIT_CAPACITY_MIB || 1024)
  assert.ok([16,160,1024].includes(mib))
  const root=process.env.ORBIT_CAPACITY_TMP || tmpdir()
  const fs=await statfs(root)
  assert.ok(fs.bavail*fs.bsize>=Math.max(512*MiB,3*mib*MiB),'Use a disposable test volume with room for source, staging, browser temp and output.')
  await using temp=await mkdtempDisposable(join(root,'orbit-capacity-'))
  await py('prepare',temp.path,mib)
  console.info('CAPACITY fixtures ready:',mib,'MiB')
  const model=JSON.parse(await readFile(join(temp.path,'oracle.json'),'utf8'))
  const logicalBytes=model.files.reduce((a,r)=>a+r.entry.size,0), storedBytes=model.files.reduce((a,r)=>a+r.storedSize,0)
  const srcDir=join(temp.path,'source'),dstDir=join(temp.path,'target')
  await mkdir(srcDir);await mkdir(dstDir)
  const src=await profile(t,1100,true,srcDir)
  await installSource(src.page,model);console.info('CAPACITY source ready');assert.deepEqual(await counts(src.page),[2,17,17])
  await src.page.evaluate(async ()=>{
    const d=await navigator.storage.getDirectory()
    window.capacityOutput=await d.getFileHandle('实测档案.zip',{create:true})
    window.showSaveFilePicker=async ()=>capacityOutput
  })
  const s=await dialog(src.page)
  const write=await sample(src.page,async()=>{
    await button(s,'导出备份').click();await waitStatus(s,/已写入.*实测档案.zip/)
  },srcDir)
  console.info('CAPACITY export complete',JSON.stringify(write))
  const output=src.page.waitForEvent('download')
  await src.page.evaluate(async ()=>{
    const url=URL.createObjectURL(await capacityOutput.getFile()),a=document.createElement('a')
    a.download='exported.zip';a.href=url;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
  })
  const disk=await output, file=join(temp.path,'external.zip')
  await disk.saveAs(file); await disk.delete()
  const zip=JSON.parse((await py('inspect',temp.path,file)).stdout)
  if (mib===160) assert.ok(zip.archiveBytes>135*MiB, 'The dense corpus must exceed V1 physical ZIP size')
  const displayed=await s.locator('dl[aria-label="导出统计"] dd').allTextContents()
  assert.deepEqual(displayed,[logicalBytes,storedBytes].map(b=>b.toLocaleString('zh-CN')+' 字节')
    .concat([model.files.length+' 份','0 份（0 B）',zip.archiveBytes.toLocaleString('zh-CN')+' 字节',zip.deflate+' 份 DEFLATE，'+zip.store+' 份 STORE']))
  console.info('CAPACITY independent ZIP verified',JSON.stringify(zip))
  assert.deepEqual(await counts(src.page),[2,17,17]); await src.context.close()
  if (mib>128) {
    // Same valid V2 ZIP; the mixed corpus exceeds the logical-only cap, the dense corpus exceeds both.
    const fallback=await profile(t,375,false)
    await fallback.context.addInitScript(()=>Object.defineProperty(navigator,'locks',{value:undefined}))
    await enter(fallback.page)
    const only=await dialog(fallback.page)
    await only.getByLabel('选择备份 ZIP').setInputFiles(file)
    await only.getByRole('alert').filter({hasText:zip.archiveBytes>135*MiB ? /135 MiB/ : /128 MiB/}).waitFor({timeout:12000})
    assert.deepEqual(await counts(fallback.page),[0,0,0])
    await fallback.context.close()
  }
  const dst=await profile(t,375,true,dstDir)
  assert.deepEqual(await counts(dst.page),[0,0,0])
  const d=await dialog(dst.page)
  const preflight=await sample(dst.page,async()=>{
    await d.getByLabel('选择备份 ZIP').setInputFiles(file);await waitStatus(d,/预检通过/)
  },dstDir)
  assert.deepEqual(await counts(dst.page),[0,0,0]);assert.match(await d.innerText(),/17 份/)
  console.info('CAPACITY verified preflight',JSON.stringify(preflight))
  const commit=await sample(dst.page,async()=>{
    await button(d,'确认恢复').click();await waitStatus(d,/恢复成功/)
  },dstDir)
  console.info('CAPACITY committed',JSON.stringify(commit))
  await button(d,'关闭').click();await enter(dst.page)
  assert.deepEqual(await counts(dst.page),[2,17,17])
  for (const section of model.sections) {
    const actual=await dst.page.evaluate(id=>backupQA.row('sections',id),section.id)
    assert.equal(actual.name,section.name)
  }
  const list=dst.page.getByRole('list',{name:'已保存文件'})
  for (const [i,{entry}] of model.files.entries()) {
    const actual=await dst.page.evaluate(id=>backupQA.row('entries',id),entry.id)
    const {storage,payloadRevision,...meta}=actual
    assert.match(payloadRevision,/^[0-9a-f]{32}$/)
    assert.deepEqual(meta,entry)
    await list.getByRole('button').filter({hasText:entry.displayName}).click()
    const details=dst.page.getByRole('dialog',{name:'文件详情'})
    const next=dst.page.waitForEvent('download',{timeout:120000})
    await button(details,'下载原件').click()
    const out=await next; assert.equal(out.suggestedFilename(),entry.name)
    await py('download',temp.path,i,await out.path()); await out.delete()
    await button(details,'关闭详情').click()
  }
  console.info('ORBIT_CAPACITY_REPORT',JSON.stringify({mib,logicalBytes,storedBytes,...zip,write,preflight,commit,platform:process.platform}))
  await dst.context.close()
})
