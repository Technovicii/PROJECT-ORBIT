// ZIP members intentionally arrive as application/octet-stream. Verify the actual user's ZIP
// buttons route each selected basename to its safe viewer, not just the standalone upload path.
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { profile } from './browserProfile.mjs'
import { media, twoPagePdf, zipFixture } from './previewFixtures.mjs'

test('普通 ZIP 内图片、Markdown、JSON、代码、PDF、原生音视频使用原件预览器，不增加独立库记录',async t=>{
  const {page}=await profile(t)
  const green=await page.evaluate(()=>{
    const c=document.createElement('canvas');c.width=7;c.height=5
    const ctx=c.getContext('2d');ctx.fillStyle='green';ctx.fillRect(0,0,7,5)
    return c.toDataURL('image/png').split(',')[1]
  })
  const json='{"归档":true}',code='const message = "<i>not markup</i>";'
  const files=[['图.png',Buffer.from(green,'base64')],['笔记.md','# 归档笔记\n- 本地记录\n![远端图](https://example.invalid/blocked.png)'],
    ['数据.json',json],['示例.js',code],['图册.pdf',twoPagePdf()],...Object.entries(media).map(([extension,bytes])=>['静默.'+extension,bytes])]
  const packed=await zipFixture(files.map(([name,b])=>['新学期/'+name,b]))
  await page.getByLabel('选择文件',{exact:true}).setInputFiles({name:'合集.zip',mimeType:'application/zip',buffer:packed})
  await page.getByRole('button',{name:/确认导入/}).click();await page.getByText('已保存 1 份资料',{exact:true}).waitFor()
  await page.getByRole('button',{name:'预览：合集.zip',exact:true}).click()
  const d=page.getByRole('dialog',{name:'文件预览'}),zip=d.getByRole('region',{name:'ZIP 目录浏览'})
  const btn=name=>zip.getByRole('button',{name,exact:true})
  await btn('打开目录 新学期').click()
  const statuses=[]
  for(const [name,bytes] of files){
    await btn('预览 '+name).click()
    if(name.endsWith('.png')){
      const pic=zip.getByRole('img',{name});await pic.waitFor()
      assert.equal(await pic.evaluate(async e=>{await e.decode();return e.naturalWidth+'x'+e.naturalHeight}),'7x5')
    }else if(name.endsWith('.md')){
      const article=zip.getByRole('article',{name:'Markdown 内容'});await article.getByRole('heading',{name:'归档笔记'}).waitFor()
      assert.equal(await article.locator('img').count(),0)
    }else if(name.endsWith('.json')||name.endsWith('.js')){
      assert.equal(await zip.locator('pre[aria-label="文本内容"]').textContent(),name.endsWith('.json')?JSON.stringify(JSON.parse(json),null,2):code)
    }else if(name.endsWith('.pdf')){
      const check=async(n,rgb)=>{
        const c=zip.locator('canvas[aria-label="PDF 第 '+n+' 页"]');await c.waitFor({state:'visible'})
        assert.deepEqual(await c.evaluate(c=>Array.from(c.getContext('2d').getImageData(c.width>>1,c.height>>1,1,1).data)),rgb)
      }
      await check(1,[255,0,0,255]);await btn('下一页').click();await check(2,[0,0,255,255])
      const waiting=page.waitForEvent('download');await btn('提取下载 '+name).click()
      const out=await waiting;assert.equal(out.suggestedFilename(),name);assert.deepEqual(await readFile(await out.path()),bytes)
    }else{
      const mime={mp3:'audio/mpeg',wav:'audio/wav',mp4:'video/mp4; codecs="avc1.42E00A"',webm:'video/webm; codecs="vp9"'}[name.split('.').pop()]
      const supported=await page.evaluate(m=>!!document.createElement(m.startsWith('audio')?'audio':'video').canPlayType(m),mime)
      if(supported){
        await page.waitForFunction(()=>{const m=document.querySelector('.zip-browser audio,.zip-browser video');return m&&m.duration>0&&m.readyState>=1})
        const m=zip.locator('audio,video')
        assert.ok(await m.evaluate(async e=>{if(!e.controls||!e.paused||e.autoplay)return false;await e.play();e.pause();return e.paused}))
        statuses.push(name+' 播放')
      }else{
        await zip.getByRole('status').filter({hasText:/媒体无法播放|不支持/}).waitFor()
        statuses.push(name+' 浏览器不支持，已降级')
      }
    }
    await btn('返回 ZIP 目录').click()
  }
  assert.deepEqual(await page.evaluate(async()=>{const state=await backupQA.rawRecords();return [state.entries.length,state.originals.length,state.entries[0].name]}),[1,1,'合集.zip'])
  t.diagnostic(statuses.join('；'))
})
