// Production UI with local-only synthetic records. Picker/write faults are explicitly simulated.
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {profile} from './browserProfile.mjs'
import {button,start,create,named,shot} from './canvasBrowserHelpers.mjs'
import {clickWorld,editor,rows,textAt} from './canvasElementHelpers.mjs'
import {popup} from './canvasExportQaHelpers.mjs'

test('编辑中禁止生成文件，保留草稿与原选区；关闭后恢复触发按钮的焦点',async t=>{
  const {page:p}=await profile(t,1200,false);await start(p);await create(p,'导出守护测试')
  if(await button(p,'关闭操作提示').isVisible())await button(p,'关闭操作提示').click()
  await button(p,'文字工具').click();await clickWorld(p,0,0);await editor(p).fill('尚未提交的试验文字')
  await button(p,'导出').click();await p.getByRole('menuitem',{name:'导出作品'}).click()
  await p.getByText('请先完成或取消当前编辑，再导出画布。').waitFor()
  assert.equal(await editor(p).inputValue(),'尚未提交的试验文字');assert.equal((await rows(p)).nodes.length,0)
  await button(p,'提交正文').click();await named(p).waitFor()
  const item=(await rows(p)).nodes[0];assert.equal(item.text,'尚未提交的试验文字')
  const d=await popup(p)
  await d.getByAltText('当前范围的作品预览').waitFor()
  const r=await d.boundingBox(),v=p.viewportSize();assert.ok(Math.abs(r.x+r.width/2-v.width/2)<2&&Math.abs(r.y+r.height/2-v.height/2)<2,'export sheet centered')
  assert.equal(await d.getByLabel('导出范围').inputValue(),'selection')
  await d.getByLabel('导出范围').selectOption('region')
  const crop=p.getByRole('dialog',{name:'框选导出区域'});await crop.waitFor();await p.keyboard.press('Escape')
  assert.equal(await d.getByLabel('导出范围').inputValue(),'selection')
  await d.getByLabel('导出范围').selectOption('region');await crop.waitFor()
  await p.keyboard.press('ArrowRight');await p.keyboard.press('Shift+ArrowRight')
  await p.keyboard.press('Enter');await d.waitFor()
  assert.equal(await d.getByLabel('导出范围').inputValue(),'region')
  await p.keyboard.press('Escape');await d.waitFor({state:'hidden'})
  assert.equal((await rows(p)).nodes[0].revision,item.revision)
  await p.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='导出')
})

test('原生保存：受控文件写错不谎报成功，重试区分写盘和下载',async t=>{
  const {page:p}=await profile(t,1200,false);await start(p);await create(p,'保存测试')
  if(await button(p,'关闭操作提示').isVisible())await button(p,'关闭操作提示').click()
  await textAt(p,'文字','示例文本',0,0,1)
  const d=await popup(p);await d.getByAltText('当前范围的作品预览').waitFor()
  await p.evaluate(()=>{
    window.qaSave={writes:0,aborts:0,closes:0,fail:true,active:false}
    Object.defineProperty(window,'showSaveFilePicker',{configurable:true,value:async({suggestedName})=>{
      qaSave.active=navigator.userActivation.isActive;qaSave.name=suggestedName
      return {name:suggestedName,createWritable:async()=>({
        write:async b=>{qaSave.writes++;if(qaSave.fail)throw Error('模拟磁盘写入失败');qaSave.bytes=b.size},
        close:async()=>{qaSave.closes++},abort:async()=>{qaSave.aborts++}
      })}
    }})
  })
  let dl=0;p.on('download',()=>dl++)
  await d.getByRole('textbox',{name:'文件名'}).fill('A:B.png')
  await button(d,'导出作品').click();await d.getByText('模拟磁盘写入失败',{exact:false}).waitFor()
  assert.deepEqual(await p.evaluate(()=>[qaSave.active,qaSave.name,qaSave.writes,qaSave.aborts,qaSave.closes]),[true,'A_B.png',1,1,0])
  await shot(p,'46-08-write-error')
  await p.evaluate(()=>{qaSave.fail=false});await button(d,'导出作品').click()
  await d.getByText(/已写入文件：A_B.png/).waitFor()
  assert.equal(dl,0);assert.deepEqual(await p.evaluate(()=>[qaSave.writes,qaSave.aborts,qaSave.closes,qaSave.bytes>0]),[2,1,1,true])
})
