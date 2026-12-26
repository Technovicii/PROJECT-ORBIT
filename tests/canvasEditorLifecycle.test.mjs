import assert from 'node:assert/strict'
import { test } from 'node:test'
import { profile } from './browserProfile.mjs'
import { button, start, create, card, nameField, readRows } from './canvasBrowserHelpers.mjs'
import { editor, tool, clickWorld, makeImages } from './canvasElementHelpers.mjs'
import { attachService, op, dbSnapshot } from './canvasBoardManagementHelpers.mjs'

async function tabs(t) {
  const {page,tab}=await profile(t,900,false)
  const other=await tab({enterApp:false})
  await attachService(other,true)
  await start(page); await create(page,'合成测试板')
  return {page,other,board:(await readRows(page)).boards[0]}
}
async function discard(page) {
  await button(page,'放弃草稿并返回列表').click()
  assert.equal(await button(page,'保留草稿').evaluate(e=>e===document.activeElement),true)
  await button(page,'确认放弃并返回列表').click()
  await button(page,'新建画布').first().waitFor()
}
test('远页永久删除时可取回名称草稿，取消放弃不丢失；旧名称不会复活画布',async t=>{
  const {page,other,board}=await tabs(t)
  await button(page,'重命名画布').click()
  // Reproduce a visible composition before an input/change event: the
  // controlled React value still contains the old title at this point.
  await nameField(page).evaluate(el=>{
    el.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}))
    el.value='尚未提交的名称'
    el.dispatchEvent(new CompositionEvent('compositionupdate',{bubbles:true,data:el.value}))
  })
  const trash=await op(other,'trashBoard',board.id,board.revision)
  await op(other,'purgeBoard',board.id,trash.revision)
  const draft=page.getByLabel('未提交的画布名称',{exact:true})
  await draft.waitFor()
  await button(page,'放弃草稿并返回列表').click()
  await button(page,'保留草稿').click()
  assert.equal(await draft.inputValue(),'尚未提交的名称')
  await discard(page)
  assert.equal((await readRows(page)).boards.length,0)
})
test('恢复后手动打开：休眠标签遗留的旧正文只读，不能自动套到新会话',async t=>{
  const {page,other,board}=await tabs(t)
  await tool(page,'文字').click();await clickWorld(page,0,0)
  await editor(page).fill('合成的旧正文')
  await page.waitForFunction(id=>sessionStorage.getItem('orbit.canvas.draft.'+id)?.includes('合成的旧正文'),board.id)
  const old=await page.evaluate(id=>sessionStorage.getItem('orbit.canvas.draft.'+id),board.id)
  const trash=await op(other,'trashBoard',board.id,board.revision)
  await op(other,'restoreBoard',board.id,trash.revision)
  await page.locator('[data-canvas-invalid-session]').waitFor()
  await discard(page)
  // A suspended/closed tab may never have observed the removal event.
  await page.evaluate(([id,text])=>sessionStorage.setItem('orbit.canvas.draft.'+id,text),[board.id,old])
  await button(card(page,board.id),'打开').click()
  const recovered=page.getByLabel('未提交的正文',{exact:true})
  await recovered.waitFor()
  assert.equal(await recovered.inputValue(),'合成的旧正文')
  assert.equal(await recovered.evaluate(e=>e.readOnly),true)
  assert.equal(await editor(page).count(),0)
  assert.equal((await op(other,'loadScene',board.id)).nodes.length,0)
  await discard(page)
})
test('图片解码中途永久删除：晚回调不建资产，用户能下载原始待导入文件',async t=>{
  const {page,other,board}=await tabs(t),file=(await makeImages(page)).png
  await page.evaluate(()=>{
    const native=window.createImageBitmap
    window.createImageBitmap=async(...args)=>{
      await new Promise(done=>{window.resumeSyntheticDecode=done})
      try{return await native(...args)}finally{window.syntheticDecodeFinished=true}
    }
  })
  await page.locator('input[data-canvas-image-input]').setInputFiles(file)
  await page.waitForFunction(()=>!!window.resumeSyntheticDecode)
  const trash=await op(other,'trashBoard',board.id,board.revision)
  await op(other,'purgeBoard',board.id,trash.revision)
  const download=button(page,'下载待导入图片：'+file.name)
  await download.waitFor()
  await page.evaluate(()=>window.resumeSyntheticDecode())
  await page.waitForFunction(()=>window.syntheticDecodeFinished)
  const [saved]=await Promise.all([page.waitForEvent('download'),download.click()])
  assert.equal(saved.suggestedFilename(),file.name)
  const chunks=[]
  for await (const chunk of await saved.createReadStream())chunks.push(chunk)
  assert.deepEqual(Buffer.concat(chunks),file.buffer)
  for(const rows of Object.values(await dbSnapshot(other)))assert.equal(rows.length,0)
})
