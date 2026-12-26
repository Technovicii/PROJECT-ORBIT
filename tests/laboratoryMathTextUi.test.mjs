import assert from 'node:assert/strict'
import {mkdir,readFile} from 'node:fs/promises'
import {join} from 'node:path'
import test from 'node:test'
import {origin,profile} from './browserProfile.mjs'
const button=(p,name)=>p.getByRole('button',{name,exact:true})
const tab=(p,name)=>p.getByRole('tab',{name,exact:true})
async function begin(t,width,kind,{dark=false,init}={}){
  const {page:p,context}=await profile(t,width,false)
  if(dark)await p.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'})
  if(init)await p.addInitScript(init)
  await p.goto(origin)
  const entry=p.locator('.module-card[data-module="laboratory"]')
  await entry.waitFor({timeout:45000});await entry.click();await button(p,kind).click()
  return {p,context}
}
async function shot(p,name){
  if(!process.env.ORBIT_LAB_SHOTS)return
  await mkdir(process.env.ORBIT_LAB_SHOTS,{recursive:true})
  await p.screenshot({path:join(process.env.ORBIT_LAB_SHOTS,'issue53-'+name+'.jpg'),type:'jpeg',quality:88})
}
async function noOverflow(p){assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&document.querySelector('main').scrollWidth<=document.querySelector('main').clientWidth+1))}
test('真实数学入口：计算、失效、历史、角度、切换恢复和十量纲换算',{timeout:110000},async t=>{
  const {p}=await begin(t,1440,'科学计算器')
  const expr=p.getByLabel('表达式',{exact:true}),answer=p.locator('output[aria-label="计算结果"]')
  await button(p,'(').click();assert.equal(await expr.inputValue(),'(')
  for(const [s,want] of [['2+3×4','14'],['-2^2','-4'],['sin(30°)','0.5']]){
    await expr.fill(s);await expr.press('Enter');assert.equal(await answer.textContent(),want)
  }
  await button(p,'RAD · 弧度').click();assert.equal(await answer.count(),0)
  await expr.fill('sin(π/2)');await expr.press('Enter');assert.equal(await answer.textContent(),'1')
  await button(p,'代入结果').click();assert.equal(await expr.inputValue(),'1');assert.equal(await answer.count(),0)
  await expr.fill('1/0');await expr.press('Enter');await p.getByRole('alert').filter({hasText:'零'}).waitFor()
  assert.equal(await answer.count(),0)
  await expr.fill('π × (12 ÷ 2)^2');await expr.press('Enter');assert.ok((await answer.textContent()).startsWith('113.0973'))
  await shot(p,'math-calculator')
  await tab(p,'单位换算').click()
  const group=p.getByLabel('量纲',{exact:true}),from=p.getByLabel('从单位',{exact:true}),to=p.getByLabel('到单位',{exact:true}),input=p.getByLabel('换算数值',{exact:true}),out=p.locator('output[aria-label="换算结果"]')
  for(const [g,a,b,v,want] of [['温度','°F','°C','32','0 °C'],['压力','MPa','N/mm²','1','1 N/mm²'],['扭矩','N·m','N·mm','1','1000 N·mm']]){
    await group.selectOption(g);await from.selectOption(a);await to.selectOption(b);await input.fill(v);assert.equal(await out.textContent(),want)
  }
  await button(p,'互换方向').click();assert.equal(await input.inputValue(),'1000');assert.equal(await out.textContent(),'1 N·m')
  await input.fill('bad');await p.getByRole('alert').waitFor();assert.equal(await out.count(),0)
  await tab(p,'科学计算器').click();assert.equal(await expr.inputValue(),'π × (12 ÷ 2)^2')
  assert.ok((await answer.textContent()).startsWith('113.0973'))
  await p.locator('summary').filter({hasText:'本次计算记录'}).click();await p.locator('.lab-history button').filter({hasText:'2+3×4'}).click()
  assert.equal(await expr.inputValue(),'2+3×4');assert.equal(await answer.textContent(),'14')
  await noOverflow(p)
})
test('真实窄屏文本：本地导入、统计、整理预览与撤销、无损 JSON 下载/错误、保密',{timeout:100000},async t=>{
  const {p}=await begin(t,320,'统计与整理',{dark:true});const raw=p.getByRole('textbox',{name:'原文',exact:true})
  await p.locator('input[type=file]').setInputFiles({name:'合成.txt',mimeType:'text/plain',buffer:Buffer.from('资料👩‍🔧\r\nA\r\nA\r\n')})
  await p.waitForFunction(()=>document.querySelector('.lab-text-stats')?.innerText.includes('UTF-8'))
  await p.waitForFunction(()=>document.querySelector('textarea')?.value.includes('资料'))
  const original=await raw.inputValue();await p.getByLabel('整理方式').selectOption('unique');await button(p,'预览整理').click()
  const rendered=await p.getByLabel('整理预览结果').inputValue();assert.equal(rendered,'资料👩‍🔧\nA\n');assert.equal(await raw.inputValue(),original)
  await button(p,'替换原文').click();assert.equal(await raw.inputValue(),rendered);await button(p,'撤销替换').click();assert.equal(await raw.inputValue(),original)
  await tab(p,'JSON').click();const json=p.getByLabel('JSON 原文',{exact:true}),out=p.getByLabel('JSON 输出')
  const strange='{"重复":900719925474099312345678,"重复":2,"note":"ORBIT_PRIVATE_FIXTURE <script>"}'
  await json.fill(strange);await button(p,'格式化').click();assert.ok((await out.inputValue()).includes('900719925474099312345678'));await p.getByText(/发现 1 处重复键/).waitFor()
  await button(p,'压缩').click();assert.equal(await out.inputValue(),strange)
  const downloaded=p.waitForEvent('download');await button(p,'下载 JSON').click();const f=await downloaded
  assert.equal(await readFile(await f.path(),'utf8'),strange)
  await json.fill('{\n"x": 1,\n}');assert.equal(await out.count(),0);await button(p,'校验语法').click();await p.getByRole('alert').filter({hasText:'第 3 行，第 1 列'}).waitFor()
  assert.equal(await json.inputValue(),'{\n"x": 1,\n}');await button(p,'定位结果').click();await noOverflow(p);await shot(p,'text-json-error-320')
  await p.locator('input[type=file]').setInputFiles({name:'bad.txt',mimeType:'text/plain',buffer:Buffer.from([255])});await p.getByRole('alert').filter({hasText:'UTF-8'}).waitFor()
  assert.equal(await json.inputValue(),'{\n"x": 1,\n}');assert.equal(await p.evaluate(()=>JSON.stringify(localStorage).includes('ORBIT_PRIVATE_FIXTURE')),false);assert.equal(p.url(),origin+'/')
  await tab(p,'统计与整理').click();assert.equal(await raw.inputValue(),original)
  p.once('dialog',d=>d.accept())
  await p.locator('input[type=file]').setInputFiles({name:'合成长文本.txt',mimeType:'text/plain',buffer:Buffer.from('汉A'.repeat(6000))})
  await p.waitForFunction(()=>[...document.querySelectorAll('.lab-text-stats dt')].some(d=>d.textContent==='字符数'&&d.nextElementSibling.textContent==='12000'))
})
test('长文本实测：真实断网 Worker 开始后取消，恢复、过期应答、翻页与下一处差异',{timeout:110000},async t=>{
  const {p}=await begin(t,1440,'文本对比',{init:()=>{
    const Native=window.Worker
    window.__labDiffProbe={starts:0,terminates:0,cancel:false,ms:null}
    window.Worker=class extends Native{
      postMessage(...args){
        if(args[0]&&'ignore' in args[0]){
          const probe=window.__labDiffProbe;probe.starts++;const start=performance.now()
          this.addEventListener('message',()=>{probe.ms=performance.now()-start},{once:true})
          if(probe.cancel&&args[0].left&&args[0].right){
            probe.cancel=false
            // The real Worker has already received the request; cancel in this turn before its reply.
            const sent=super.postMessage(...args)
            ;[...document.querySelectorAll('button')].find(b=>b.textContent==='取消比较')?.click()
            return sent
          }
        }
        return super.postMessage(...args)
      }
      terminate(){window.__labDiffProbe.terminates++;return super.terminate()}
    }
  }})
  const src=p.getByRole('textbox',{name:'原文本',exact:true}),dst=p.getByRole('textbox',{name:'新文本',exact:true})
  const lines=Array.from({length:5000},(_,i)=>'第 '+i+' 行');const left=lines.join('\n');lines.splice(2100,1300,...Array.from({length:1300},(_,i)=>'替换 '+i));const right=lines.join('\n')
  await p.getByLabel('导入原文本',{exact:true}).setInputFiles({name:'原文.txt',mimeType:'text/plain',buffer:Buffer.from(left)})
  await p.waitForFunction(()=>document.querySelector('textarea[aria-label="原文本"]').value.endsWith('第 4999 行'))
  await p.evaluate(()=>{window.__labDiffProbe.cancel=true})
  await p.getByLabel('导入新文本',{exact:true}).setInputFiles({name:'新文.txt',mimeType:'text/plain',buffer:Buffer.from(right)})
  await p.getByText('比较已取消，原文保留。').waitFor();assert.ok((await p.evaluate(()=>window.__labDiffProbe)).terminates>0)
  await button(p,'重新比较').click();await p.getByText(/共 1300 处差异/).waitFor({timeout:40000})
  t.diagnostic('5000-line browser worker real message round trip: '+(await p.evaluate(()=>window.__labDiffProbe.ms)).toFixed(1)+'ms (includes transfer and scheduling)')
  await button(p,'下一处').click();await p.locator('[data-row="2100"][data-current="true"]').waitFor()
  assert.ok(await p.locator('.lab-diff-row').count()<=50);await noOverflow(p)
  await src.fill('报名日期：3月1日\n报名材料：成绩单\n报名地址：校内系统');await dst.fill('报名日期：3月5日\n报名材料：获奖证书\n报名地址：校内系统\n联系人：活动小组')
  await p.getByText(/共 3 处差异/).waitFor();await button(p,'下一处').click();await shot(p,'text-diff')
  await button(p,'交换两侧').click();await p.getByText(/删除 1，修改 2/).waitFor()
  await src.fill('a b');await dst.fill('ab');await p.getByLabel('忽略空白').check();await p.getByText(/共 0 处差异/).waitFor()
})
