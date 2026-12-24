// Real production UI, synthetic local files only. Every request must match a built local asset.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import { profile, enter } from './browserProfile.mjs'
import { twoPagePdf, chineseScanPdf, glyphs, media, zipFixture } from './previewFixtures.mjs'

const input = (name, mimeType, bytes) => ({ name, mimeType, buffer: Buffer.from(bytes) })
const button = (scope, name) => scope.getByRole('button', {name, exact:true})
const dialog = page => page.getByRole('dialog', {name:'文件预览',exact:true})
const trigger = (page,name) => button(page, '预览：'+name)
async function upload(page, ...files) {
  await page.getByLabel('选择文件', {exact:true}).setInputFiles(files)
  await page.getByRole('button',{name:/确认导入/}).click()
  await page.getByText('已保存 '+files.length+' 份资料',{exact:true}).waitFor()
}
async function open(page,name) {
  await trigger(page,name).click()
  const d=dialog(page); await d.waitFor(); return d
}
async function close(page) {
  await button(dialog(page),'关闭预览').click()
  await dialog(page).waitFor({state:'detached'})
}
async function downloaded(page,action,name,original) {
  const pending=page.waitForEvent('download'); await action.click()
  const d=await pending
  assert.equal(d.suggestedFilename(),name)
  assert.deepEqual(await readFile(await d.path()),original)
}
const text = d => d.locator('pre[aria-label="文本内容"]')
async function assertText(d,expected) {await text(d).waitFor(); assert.equal(await text(d).textContent(),expected)}
async function snapshots(page) {return page.evaluate(()=>backupQA.rawRecords())}

test('预览入口、320px 深色与桌面浅色、键盘焦点；Markdown 被动渲染、JSON 格式化、代码/UTF-16 只作文本',async t=>{
  const {page}=await profile(t,320)
  await page.emulateMedia({colorScheme:'dark'})
  const md=['# 离线讲义','- 项目甲','- 项目乙','| 标题一 | 标题二 |','| --- | --- |','| A | B |','```txt','示例代码行','```','<b data-qa="literal">只读标记</b>','![远端示例](https://example.invalid/never.png)','[资料来源](https://example.invalid/source)'].join('\n')
  const json='{"甲":1,"乙":[2]}',code='const example = "<article>只作文本</article>";'
  const names=['讲义.md','数据.json','程序.js','编码.txt']
  await upload(page,input(names[0],'text/markdown',md),input(names[1],'application/json',json),input(names[2],'text/javascript',code),input(names[3],'text/plain',Buffer.concat([Buffer.from([255,254]),Buffer.from('中文样本','utf16le')])))
  const initial=await snapshots(page)
  await trigger(page,names[0]).focus();await page.keyboard.press('Enter')
  const d=dialog(page),a=d.getByRole('article',{name:'Markdown 内容'})
  await a.getByRole('heading',{name:'离线讲义'}).waitFor()
  assert.equal(await a.getByRole('listitem').count(),2)
  assert.equal(await a.getByRole('cell',{name:'B'}).count(),1)
  assert.equal(await a.locator('pre code').textContent(),'示例代码行')
  assert.match(await a.innerText(),/<b data-qa="literal">只读标记<\/b>/)
  assert.equal(await a.locator('[data-qa="literal"],img,iframe,script').count(),0)
  assert.match(await a.getByRole('link',{name:'资料来源'}).getAttribute('rel'),/noreferrer/)
  assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),'dark')
  const bounds=await d.boundingBox(); assert.ok(bounds.x>=0&&bounds.x+bounds.width<=321)
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
  await page.keyboard.press('Escape'); await d.waitFor({state:'detached'})
  assert.ok(await trigger(page,names[0]).evaluate(el=>el===document.activeElement))
  await page.emulateMedia({colorScheme:'light'});await page.setViewportSize({width:1280,height:800})
  await page.locator('button.library-row').filter({hasText:names[1]}).click()
  const details=page.getByRole('dialog',{name:'文件详情'})
  await button(details,'预览').click()
  await assertText(d,JSON.stringify(JSON.parse(json),null,2))
  await button(d,'查看原始 JSON').click();await assertText(d,json)
  assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),'light')
  await page.keyboard.press('Escape');await d.waitFor({state:'detached'})
  assert.ok(await button(details,'预览').evaluate(el=>el===document.activeElement))
  await page.keyboard.press('Escape')
  await assertText(await open(page,names[2]),code)
  assert.equal(await d.locator('article').count(),0); await close(page)
  await assertText(await open(page,names[3]),'中文样本'); await close(page)
  assert.deepEqual(await snapshots(page),initial,'Preview must not rewrite any stored record')
})

test('JPEG / PNG / WebP 真实解码、缩放、释放 Object URL；本地双页 PDF 逐页像素、缩放和关闭',async t=>{
  const {page}=await profile(t)
  const files=await page.evaluate(()=>{
    const canvas=document.createElement('canvas');canvas.width=19;canvas.height=11
    const ctx=canvas.getContext('2d');ctx.fillStyle='#008899';ctx.fillRect(0,0,19,11)
    return ['image/jpeg','image/png','image/webp'].map(m=>canvas.toDataURL(m).split(',')[1])
  })
  const images=['jpg','png','webp'].map((ext,i)=>input('色块.'+ext,['image/jpeg','image/png','image/webp'][i],Buffer.from(files[i],'base64')))
  const pdf=twoPagePdf()
  await upload(page,...images,input('双色页.pdf','application/pdf',pdf))
  await page.evaluate(()=>{
    window.previewURLs=new Set()
    const mk=URL.createObjectURL.bind(URL),rv=URL.revokeObjectURL.bind(URL)
    URL.createObjectURL=(value)=>{const u=mk(value);window.previewURLs.add(u);return u}
    URL.revokeObjectURL=u=>{window.previewURLs.delete(u);rv(u)}
  })
  for(const file of images){
    const d=await open(page,file.name); const img=d.getByRole('img',{name:file.name})
    await img.waitFor();await img.evaluate(e=>e.decode())
    assert.equal(await img.evaluate(e=>e.naturalWidth),19)
    await button(d,'放大图片').click();await d.getByText('125%',{exact:true}).waitFor()
    await button(d,'适应窗口').click();await close(page)
    await page.waitForFunction(()=>window.previewURLs.size===0)
  }
  // Do not infer worker cleanup just from the canvas disappearing.
  await page.evaluate(()=>{
    window.pdfWorkers=new Set()
    const NativeWorker=window.Worker
    window.Worker=class extends NativeWorker {
      constructor(url,options){super(url,options);if(String(url).includes('pdf.worker'))window.pdfWorkers.add(this)}
      terminate(){window.pdfWorkers.delete(this);return super.terminate()}
    }
  })
  const d=await open(page,'双色页.pdf')
  const checkPage=async(n,pixel)=>{
    const canvas=d.locator('canvas[aria-label="PDF 第 '+n+' 页"]');await canvas.waitFor({state:'visible'})
    assert.deepEqual(await canvas.evaluate(c=>Array.from(c.getContext('2d').getImageData(c.width>>1,c.height>>1,1,1).data)),pixel)
    return canvas.evaluate(c=>c.width)
  }
  const first=await checkPage(1,[255,0,0,255]);
  assert.equal(await page.evaluate(()=>window.pdfWorkers.size),1);assert.ok(await button(d,'上一页').isDisabled())
  await button(d,'下一页').click();await checkPage(2,[0,0,255,255]);assert.ok(await button(d,'下一页').isDisabled())
  await button(d,'放大 PDF').click();await d.getByText('125%',{exact:true}).waitFor()
  await page.waitForFunction(w=>document.querySelector('dialog canvas')?.width>w,first)
  await checkPage(2,[0,0,255,255]);await button(d,'上一页').click();await checkPage(1,[255,0,0,255])
  await downloaded(page,button(d,'下载原件'),'双色页.pdf',pdf)
  await close(page);assert.equal(await page.locator('canvas').count(),0)
  await page.waitForFunction(()=>window.pdfWorkers.size===0&&window.previewURLs.size===0)
})

test('原生 MP3、WAV、H.264 MP4、VP9 WebM：可以播放、暂停、调节进度/音量或显示明确的编解码回退',async t=>{
  const {page}=await profile(t)
  const types={mp3:'audio/mpeg',wav:'audio/wav',mp4:'video/mp4',webm:'video/webm'}
  const files=Object.entries(types).map(([ext,m])=>input('静默样本.'+ext,m,media[ext]));await upload(page,...files)
  for(const f of files){
    const d=await open(page,f.name)
    const supported=await page.evaluate(type=>{
      const el=document.createElement(type.startsWith('audio')?'audio':'video')
      return !!el.canPlayType(type==='video/mp4'?'video/mp4; codecs="avc1.42E00A"':type==='video/webm'?'video/webm; codecs="vp9"':type)
    },f.mimeType)
    if(!supported){
      await d.getByRole('status').filter({hasText:/媒体无法播放|不支持/}).waitFor()
      t.diagnostic(f.name+': 浏览器不提供该编码，验证失败提示与原件下载')
    }else{
      await page.waitForFunction(()=>{const m=document.querySelector('dialog audio,dialog video');return m&&m.readyState>=1&&m.duration>0})
      const m=d.locator('audio,video')
      const result=await m.evaluate(async e=>{
        const noAutoplay=!e.autoplay&&e.paused,controls=e.controls;e.volume=.25
        await e.play();e.pause();e.currentTime=e.duration/2
        return {controls,noAutoplay,paused:e.paused,volume:e.volume,duration:e.duration,position:e.currentTime}
      })
      assert.ok(result.controls&&result.noAutoplay&&result.paused&&result.duration>0&&result.position>0)
      assert.equal(result.volume,.25);t.diagnostic(f.name+': 已播放 '+result.duration.toFixed(3)+' s 的本地静默样本')
    }
    await downloaded(page,button(d,'下载原件'),f.name,f.buffer);await close(page)
  }
})

test('ZIP：中文多层/空目录，逐项预览和单项下载；坏成员不妨碍好成员，内包不展开，无持久化解压',async t=>{
  const {page}=await profile(t)
  const good=Buffer.from('所选成员：只在本地。'),nested=await zipFixture([['不会展开.txt','内部样本']])
  const marker='UNEVALUATED-OTHER-PAYLOAD'
  const packed=await zipFixture([['教学/'],['教学/二级/'],['教学/二级/说明.txt',good],['空目录/'],['内部.zip',nested],['其他.txt',marker],['重复.txt','资料\n'.repeat(4000)]])
  const at=packed.indexOf(marker);assert.ok(at>=0);packed[at]^=1 // ordinary damaged member with stale CRC
  const name='资料包.zip'
  await upload(page,input(name,'application/zip',packed))
  const initial=await snapshots(page)
  assert.equal(initial.entries[0].storage.codec,'gzip','outer ZIP uses #7 lossless storage')
  const d=await open(page,name)
  const zip=d.getByRole('region',{name:'ZIP 目录浏览'})
  await button(zip,'展开目录 教学').click();await button(zip,'展开目录 二级').click()
  await button(zip,'预览 说明.txt').click();await assertText(d,good.toString())
  await downloaded(page,button(zip,'提取下载 说明.txt'),'说明.txt',good)
  await button(zip,'返回 ZIP 目录').click();await button(zip,'折叠目录 教学').click()
  await button(zip,'打开目录 空目录').click();await zip.getByText('此目录为空。').waitFor()
  await button(zip,'上一级目录').click();await button(zip,'打开目录 教学').click();await button(zip,'打开目录 二级').click()
  await downloaded(page,button(zip,'提取下载 说明.txt'),'说明.txt',good)
  await button(zip,'上一级目录').click();await button(zip,'上一级目录').click()
  await button(zip,'预览 内部.zip').click(); await zip.getByText(/不递归展开/).waitFor()
  assert.equal(await button(zip,'预览 不会展开.txt').count(),0)
  await downloaded(page,button(zip,'提取下载 内部.zip'),'内部.zip',nested)
  await button(zip,'返回 ZIP 目录').click(); await button(zip,'预览 其他.txt').click()
  await zip.getByRole('alert').waitFor();assert.equal(await text(d).count(),0)
  await downloaded(page,button(d,'下载原件'),name,packed); await close(page)
  assert.deepEqual(await snapshots(page),initial)
  // The established offline V2 export/restore path, not a direct insert into the new profile.
  await page.evaluate(()=>{window.showSaveFilePicker=undefined})
  await button(page,'备份与恢复').click()
  const out=page.getByRole('dialog',{name:'备份与恢复'}),ready=page.waitForEvent('download')
  await button(out,'导出备份').click();const backup=await ready
  const {page:restored}=await profile(t)
  await button(restored,'备份与恢复').click();const into=restored.getByRole('dialog',{name:'备份与恢复'})
  await into.getByLabel('选择备份 ZIP').setInputFiles(await backup.path())
  await into.getByRole('status').filter({hasText:/预检通过/}).waitFor()
  await button(into,'确认恢复').click();await into.getByRole('status').filter({hasText:/恢复成功/}).waitFor()
  await enter(restored)
  const view=await open(restored,name); await button(view,'打开目录 教学').click();await button(view,'打开目录 二级').click()
  await button(view,'预览 说明.txt').click();await assertText(view,good.toString())
  await downloaded(restored,button(view,'下载原件'),name,packed)
})

test('普通空 ZIP/raw 及旧 raw-v1 ZIP：同一预览，不重写历史记录',async t=>{
  const {page}=await profile(t)
  const empty=await zipFixture([]), old=await zipFixture([['旧件.txt','旧记录测试']])
  await upload(page,input('空包.zip','application/zip',empty),input('旧包.zip','application/zip',old))
  const before=await snapshots(page)
  assert.equal(before.entries.find(e=>e.name==='空包.zip').storage.codec,'raw')
  await page.evaluate(async ([entry,bytes])=>{
    const {storage:unused,...legacy}=entry
    await backupQA.mutateStore('entries','put',legacy)
    await backupQA.mutateStore('originals','put',{id:entry.id,format:'raw-v1',data:new Blob([Uint8Array.from(bytes)],{type:entry.type})})
  },[before.entries.find(e=>e.name==='旧包.zip'),[...old]])
  await enter(page);const baseline=await snapshots(page)
  let d=await open(page,'空包.zip');await d.getByText('这是一个空 ZIP。').waitFor();await close(page)
  d=await open(page,'旧包.zip');await button(d,'预览 旧件.txt').click();await assertText(d,'旧记录测试')
  await downloaded(page,button(d,'下载原件'),'旧包.zip',old); await close(page)
  assert.deepEqual(await snapshots(page),baseline)
})

test('超限、坏格式、不支持、原件完整性失败各有回退；延迟读取切换不展示旧件',async t=>{
  const {page}=await profile(t)
  const office=input('图表.docx','application/vnd.openxmlformats-officedocument.wordprocessingml.document','metadata-only')
  const tooBig=input('大文本.txt','text/plain',Buffer.alloc(2*1024*1024+1,65))
  const bad=input('半个.json','application/json','{"甲":')
  const files=[office,tooBig,bad,input('坏图.png','image/png','ordinary text'),input('坏文件.pdf','application/pdf','ordinary text'),input('坏音频.mp3','audio/mpeg','ordinary text'),input('坏编码.txt','text/plain',[0xff,0x82,0xff]),input('切换甲.txt','text/plain','旧件即将关闭'),input('切换乙.txt','text/plain','仅显示当前文件')]
  await upload(page,...files)
  for(const [file,reason] of [[office,/不支持预览/],[tooBig,/预览上限/],[files[3],/图片头损坏|图片无法解码/],[files[4],/无法解析 PDF|PDF 页面无法渲染/],[files[5],/媒体文件头/],[files[6],/编码/]]){
    const d=await open(page,file.name);await d.getByRole('status').filter({hasText:reason}).first().waitFor()
    await downloaded(page,button(d,'下载原件'),file.name,file.buffer);await close(page)
  }
  const malformed=await open(page,bad.name);await malformed.getByText(/JSON 解析失败/).waitFor()
  await assertText(malformed,bad.buffer.toString());await close(page)
  // Delay only the old preview's small raw verification, after all imports have finished.
  await page.evaluate(()=>{
    const digest=crypto.subtle.digest.bind(crypto.subtle)
    crypto.subtle.digest=async function(...args){
      crypto.subtle.digest=digest
      window.previewWaiting=true
      await new Promise(resolve=>{window.previewRelease=resolve})
      return digest(...args)
    }
  })
  await open(page,'切换甲.txt'); await page.waitForFunction(()=>window.previewWaiting===true)
  await close(page);await open(page,'切换乙.txt');await page.evaluate(()=>window.previewRelease())
  await assertText(dialog(page),'仅显示当前文件');await close(page)
  await page.evaluate(async()=>{
    const {entries}=await backupQA.rawRecords(),entry=entries.find(x=>x.name==='切换乙.txt')
    const original=await backupQA.row('originals',entry.id)
    await backupQA.mutateStore('originals','put',{...original,data:new Blob([new Uint8Array(entry.size)],{type:entry.type})})
  })
  const corrupt=await open(page,'切换乙.txt');await corrupt.getByRole('alert').filter({hasText:/无法预览/}).waitFor()
  assert.equal(await text(corrupt).count(),0)
  await button(corrupt,'下载原件').click();await corrupt.getByRole('alert').filter({hasText:/未下载/}).waitFor()
})

test('合成中文 PDF：内嵌中文字形与同内容灰度扫描页均按笔画像素核验',async t=>{
  const {page}=await profile(t),name='中文扫描样本.pdf'
  await upload(page,input(name,'application/pdf',chineseScanPdf()))
  const d=await open(page,name)
  const expected=glyphs[0].map((line,row)=>line+'0'+glyphs[1][row])
  for(const n of [1,2]){
    if(n===2)await button(d,'下一页').click()
    const c=d.locator('canvas[aria-label="PDF 第 '+n+' 页"]');await c.waitFor({state:'visible'})
    const actual=await c.evaluate(c=>{
      const p=c.getContext('2d'),v=p.getImageData(0,0,c.width,c.height).data
      return Array.from({length:9},(_,r)=>Array.from({length:15},(_,k)=>{
        const x=Math.floor((k+1.5)*c.width/17),y=Math.floor((r+1.5)*c.height/11)
        return v[4*(x+c.width*y)]<128?'1':'0'
      }).join(''))
    });assert.deepEqual(actual,expected)
  }
})

test('readOriginal 的预览快照/大小实时守卫在任何载荷读取前拒绝不一致',async t=>{
  const {page}=await profile(t)
  const out=await page.evaluate(async()=>{
    const {service}=window.backupQA
    const entry=await service.importFile(new File(['abcdef'],'synthetic.txt',{type:'text/plain'}))
    const before=IDBObjectStore.prototype.get
    let originals=0
    IDBObjectStore.prototype.get=function(...args){if(this.name==='originals') originals++;return before.apply(this,args)}
    const counts=[]
    try{
      for(const [e,limit] of [[{...entry,name:'stale.txt'},6],[entry,5],[{...entry,type:'text/css'},6]]) {
        try{await service.readOriginal(e,{},limit);throw Error('Unexpected success')}catch(e){if(!e.message.includes('资料信息已变化'))throw e}
        counts.push(originals)
      }
      const bytes=await (await service.readOriginal(entry,{},6)).text()
      return {counts,originals,bytes}
    }finally{IDBObjectStore.prototype.get=before}
  })
  assert.deepEqual(out,{counts:[0,0,0],originals:1,bytes:'abcdef'})
})
