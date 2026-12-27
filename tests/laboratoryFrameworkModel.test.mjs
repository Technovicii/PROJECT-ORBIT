import test from 'node:test'
import assert from 'node:assert/strict'
import {orderedCatalog, findTool, searchTools, sanitizePreferences, readPreferences, writePreferences, preferencesKey} from '../src/laboratory/catalog.ts'
import {ToolMemory} from '../src/laboratory/session.ts'
const def=(id,order)=>({id,order,name:id,category:'内置工具',description:'离线',keywords:['扫码','QR'],tabs:[{id:'open',name:'打开'}]})
test('#53 注册表确保唯一 ID、有可用子工具、稳定排序，未知 ID 不运行',()=>{
  const a=def('a',4),b=def('b',0)
  assert.deepEqual(orderedCatalog([a,b]),[b,a]);assert.equal(findTool([a],'removed'),undefined)
  assert.throws(()=>orderedCatalog([a,a]));assert.throws(()=>orderedCatalog([{...a,tabs:[]}]))
  assert.throws(()=>orderedCatalog([{...a,tabs:[a.tabs[0],a.tabs[0]]}]))
  for(const q of ['qr','ＱＲ','扫码 打开','离线'])assert.deepEqual(searchTools([a],q),[a])
  assert.deepEqual(searchTools([a],'不存在'),[])
})
test('#53 持久偏好白名单：去重、过滤未知、最近最多六项，版本异常或损坏回退',()=>{
  const ids=Array.from({length:9},(_,i)=>String(i)),base={version:1,favorites:[],recent:[],angleMode:'DEG'}
  for(const value of [null,42,'bad',[],{}, {version:3,angleMode:'RAD'}])assert.deepEqual(sanitizePreferences(value,ids),base)
  assert.deepEqual(sanitizePreferences({version:1,expression:'PRIVATE',angleMode:'RAD',favorites:['1','unknown','1',true],recent:[...ids,'3']},ids),
    {version:1,favorites:['1'],recent:ids.slice(0,6),angleMode:'RAD'})
})
test('#53 草稿隔离、订阅和空输入：非内容偏好不触发离开保护，清空不修改其它工具',()=>{
  const math=new ToolMemory(),text=new ToolMemory();let changes=0
  const off=math.subscribe(()=>changes++);math.write('x','DEG','RAD',false);assert.equal(math.dirty,false)
  math.write('expr','2+3','',true);assert.equal(math.dirty,true);assert.equal(text.read('expr',''),'')
  math.write('expr','2+3','',true);assert.equal(changes,2)
  off();math.write('expr','','',true);assert.equal(math.dirty,false);assert.equal(changes,2)
  math.write('history',['synthetic'],[],true);assert.equal(math.dirty,true);math.write('history',[],[],true);assert.equal(math.dirty,false)
})

test('#53 浏览器存储被禁或损坏仍可用；写入时丢弃非偏好字段',()=>{
  const old=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  let saved=''
  try {
    Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
      getItem:()=>{throw new Error('Denied')},setItem:()=>{throw new Error('Quota')},
    }})
    const empty=readPreferences(['math']);assert.equal(empty.angleMode,'DEG')
    assert.doesNotThrow(()=>writePreferences(empty,['math']))
    Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
      getItem:()=>saved,setItem:(k,v)=>{assert.equal(k,preferencesKey);saved=v},
    }})
    for(const bad of ['{','x'.repeat(10000),'{"version":2}']){saved=bad;assert.deepEqual(readPreferences(['math']),empty)}
    writePreferences({...empty,angleMode:'RAD',recent:['math','gone'],input:'secret'},['math'])
    assert.deepEqual(JSON.parse(saved),{...empty,angleMode:'RAD',recent:['math']});assert.ok(!saved.includes('secret'))
  } finally {if(old)Object.defineProperty(globalThis,'localStorage',old);else delete globalThis.localStorage}
})

test('#60 模块错误不外传原文，返回可复制的固定分类；重试可以成功', async () => {
  const {loadLabView, labFailureCode, labDiagnostic} = await import('../src/laboratory/viewFailure.ts')
  // Fictional paths, filenames and QR payload; none may reach React or clipboard.
  const privateInfo = 'C:/example/private-photo.png?qr=synthetic_private_text'
  for (const [failure, code] of [
    [new Error('Unable to preload CSS for ' + privateInfo), 'LAB_STYLE_LOAD'],
    [new TypeError('Failed to fetch ' + privateInfo), 'LAB_MODULE_LOAD'],
    [privateInfo, 'LAB_MODULE_LOAD'],
  ]) {
    let calls = 0
    const load = () => ++calls === 1 ? Promise.reject(failure) : Promise.resolve('ready')
    await assert.rejects(loadLabView(load), error => {
      assert.equal(error.message, code)
      assert.equal(error.cause, undefined)
      assert.equal(labFailureCode(error), code)
      assert.match(labDiagnostic(code), new RegExp(code))
      assert.ok(!labDiagnostic(code).includes(privateInfo))
      return true
    })
    assert.equal(await loadLabView(load), 'ready')
    assert.equal(calls, 2)
  }
  const render = labFailureCode(new Error(privateInfo))
  assert.equal(render, 'LAB_VIEW_RENDER')
  assert.ok(!labDiagnostic(render).includes(privateInfo))
})
