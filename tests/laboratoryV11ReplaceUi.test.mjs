import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {join} from 'node:path'
import test from 'node:test'
import {profile,origin} from './browserProfile.mjs'

const button=(p,name)=>p.getByRole('button',{name,exact:true})
const field=(p,name)=>p.getByRole('textbox',{name,exact:true})
const group=(p,i)=>p.getByRole('group',{name:'规则 '+i,exact:true})
async function enter(t,width,init){
  const {page:p}=await profile(t,width,false)
  if(init)await p.addInitScript(init)
  if(width===320)await p.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'})
  await p.goto(origin);const lab=p.locator('.module-card[data-module="laboratory"]')
  await lab.waitFor({timeout:45000});await lab.click();await button(p,'查找替换').click()
  return p
}
async function shot(p,name){
  if(!process.env.ORBIT_LAB_SHOTS)return
  await mkdir(process.env.ORBIT_LAB_SHOTS,{recursive:true})
  await p.screenshot({path:join(process.env.ORBIT_LAB_SHOTS,'issue61-text-'+name+'.png')})
}
async function preview(p){await button(p,'预览替换').click();await field(p,'替换完整结果').waitFor()}
test('真实生产入口：顺序预览/换序/禁用/首个、显式确认与撤销、无效行、组合输入与保密',{timeout:110000},async t=>{
  const p=await enter(t,1440),raw=field(p,'待替换原文'),got=field(p,'替换完整结果')
  const source='合成活动：轨道 01\n合成活动：轨道 02';await raw.fill(source)
  await field(p,'规则 1 查找').fill('轨道');await field(p,'规则 1 替换为').fill('ORBIT')
  await button(p,'添加规则').click()
  await group(p,2).getByLabel('匹配方式').selectOption('regex')
  await field(p,'规则 2 查找').fill('ORBIT (\\d+)');await field(p,'规则 2 替换为').fill('项目 $1')
  await preview(p);await p.getByRole('status').filter({hasText:'共命中 4 次，实际替换 4 次'}).waitFor()
  assert.equal(await got.inputValue(),source.replaceAll('轨道','项目'));assert.equal(await raw.inputValue(),source)
  await p.getByLabel('替换前后差异').getByText(/＋ 增加/).first().waitFor()
  await p.evaluate(()=>{document.querySelector('main').scrollTop=0});await shot(p,'normal')
  await button(p,'规则 2 上移').click();assert.equal(await got.count(),0)
  await preview(p);assert.equal(await got.inputValue(),source.replaceAll('轨道','ORBIT'))
  await group(p,1).getByLabel('启用').uncheck();await group(p,2).getByLabel(/全局替换/).uncheck()
  await preview(p);const expected=source.replace('轨道','ORBIT')
  assert.equal(await got.inputValue(),expected);await button(p,'确认替换原文').click()
  assert.equal(await raw.inputValue(),expected);await button(p,'撤销上次替换').click();assert.equal(await raw.inputValue(),source)
  await group(p,1).getByLabel('启用').check();await field(p,'规则 1 查找').fill('[')
  await button(p,'预览替换').click();await p.getByRole('alert').filter({hasText:/第 1 条.*正则表达式无效/}).waitFor()
  assert.equal(await field(p,'规则 1 查找').getAttribute('aria-invalid'),'true');assert.equal(await got.count(),0);assert.equal(await raw.inputValue(),source)
  await p.locator('#lab-replace-result').scrollIntoViewIfNeeded();await shot(p,'invalid')
  await raw.dispatchEvent('compositionstart',{data:'内'});assert.ok(await button(p,'预览替换').isDisabled())
  await raw.dispatchEvent('compositionend',{data:'内容'});assert.ok(await button(p,'预览替换').isEnabled())
  const privateText='ORBIT_PRIVATE_FIXTURE 原文';await raw.fill(privateText)
  await p.getByRole('tab',{name:'JSON',exact:true}).click();await p.getByRole('tab',{name:'查找替换'}).click();assert.equal(await raw.inputValue(),privateText)
  assert.ok(!await p.evaluate(()=>[JSON.stringify(localStorage),JSON.stringify(sessionStorage),location.href].some(x=>x.includes('ORBIT_PRIVATE_FIXTURE'))))
  p.once('dialog',d=>d.accept());await button(p,'清空此组').click();await p.waitForFunction(()=>document.querySelector('[aria-label="待替换原文"]')?.value==='')
  assert.equal(await group(p,2).count(),0)
})
test('离线 Worker：模拟应答滞留验证取消、硬超时、过期与重建；长输入期间可切换，320px 实录',{timeout:105000},async t=>{
  const p=await enter(t,320,()=>{
    const W=window.Worker
    window.replaceProbe={started:0,terminated:0,hold:false,deliver:null,held:[]}
    window.Worker=class extends W{
      postMessage(...args){
        if(args[0]?.rules){this.tracked=true;const q=window.replaceProbe;++q.started
          if(q.hold){
            const handler=this.onmessage,request=q.started
            q.deliver=()=>handler.call(this,{data:{result:{text:'过期值',hits:0,changed:0,counts:[],delta:{lines:[],abbreviated:false}}}})
            this.onmessage=e=>{if(e.data?.result)q.held.push(request)}
          }
        }
        return super.postMessage(...args)
      }
      terminate(){if(this.tracked)++window.replaceProbe.terminated;return super.terminate()}
    }
  })
  const raw=field(p,'待替换原文'),result=field(p,'替换完整结果')
  const src='合成素材 A\n'.repeat(9000)
  await p.getByLabel('导入 UTF-8 文件',{exact:true}).setInputFiles({name:'合成长原文.txt',mimeType:'text/plain',buffer:Buffer.from(src)})
  await p.waitForFunction(n=>document.querySelector('[aria-label="待替换原文"]')?.value.length===n,src.length)
  await field(p,'规则 1 查找').fill('素材');await field(p,'规则 1 替换为').fill('材料')
  await p.evaluate(()=>{window.replaceProbe.hold=true})
  await button(p,'预览替换').click();await button(p,'取消预览').click()
  await p.getByRole('status').filter({hasText:'预览已取消'}).waitFor()
  assert.equal(await raw.inputValue(),src)
  await p.evaluate(()=>window.replaceProbe.deliver());assert.equal(await result.count(),0)
  await button(p,'预览替换').click()
  await p.getByRole('alert').filter({hasText:'预览超时'}).waitFor({timeout:20000});assert.equal(await raw.inputValue(),src)
  assert.ok(await p.evaluate(()=>window.replaceProbe.held.includes(2)),'第二次请求必须实际收到并拦截 Worker 计算结果')
  await p.evaluate(()=>window.replaceProbe.deliver());assert.equal(await result.count(),0)
  await button(p,'预览替换').click()
  await p.getByRole('status').filter({hasText:'正在本地计算'}).waitFor()
  await p.getByRole('tab',{name:'JSON',exact:true}).click()
  await field(p,'JSON 原文').fill('{"可用":true}');await button(p,'校验语法').click();await p.getByText('语法有效。').waitFor()
  await p.evaluate(()=>window.replaceProbe.deliver())
  await p.getByRole('tab',{name:'查找替换'}).click();assert.equal(await raw.inputValue(),src);assert.equal(await result.count(),0)
  await p.evaluate(()=>{window.replaceProbe.hold=false});await preview(p);assert.equal(await result.inputValue(),src.replaceAll('素材','材料'))
  await p.evaluate(()=>window.replaceProbe.deliver())
  assert.equal(await result.inputValue(),src.replaceAll('素材','材料'))
  const counts=await p.evaluate(()=>[window.replaceProbe.started,window.replaceProbe.terminated]);assert.deepEqual(counts,[4,4])
  p.once('dialog',d=>d.accept())
  await p.getByLabel('导入 UTF-8 文件',{exact:true}).setInputFiles({name:'合成样品.txt',mimeType:'text/plain',buffer:Buffer.from('样品：A-01\n样品：A-02')})
  await p.waitForFunction(()=>document.querySelector('[aria-label="待替换原文"]')?.value.startsWith('样品：'));await field(p,'规则 1 查找').fill('样品');await field(p,'规则 1 替换为').fill('资料')
  await preview(p);await button(p,'定位结果').click()
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&document.querySelector('main').scrollWidth<=document.querySelector('main').clientWidth+1))
  await shot(p,'320')
})
