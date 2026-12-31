import assert from 'node:assert/strict'
import test from 'node:test'
import manifest from '../package.json' with { type:'json' }
import { formatBytes, InvalidSystemInfo, parseDesktopInfo, usedPercent } from '../src/settings/systemInfo.ts'
import { readSystemInfo } from '../src/settings/readSystemInfo.ts'

const GiB = 1024 ** 3
const desktop = () => ({
  appVersion:'9.4.7', runtime:'desktop-dev', osVersion:'Windows build 26000',
  cpuArch:'ARM64', cpuArchKind:'device', totalMemoryBytes:16 * GiB,
  appDataDir:'D:\\虚构资料\\Orbit', volume:{ mountPoint:'D:\\', totalBytes:500 * GiB, availableBytes:160 * GiB },
  fieldErrors:{},
})

test('真实调用入口：普通网页只返回构建版本；有一个类似桥的对象也不会调用 IPC', async t => {
  let calls=0
  const probe = { __TAURI_INTERNALS__:{ invoke(){calls++; throw Error('web must not invoke')} } }
  t.after(() => { delete globalThis.window; delete globalThis.isTauri })
  globalThis.window=probe
  for (const mark of [false,undefined]) {
    globalThis.isTauri=mark
    assert.deepEqual(await readSystemInfo(),{
      appVersion:manifest.version, runtime:'web', osVersion:null, cpuArch:null, cpuArchKind:null,
      totalMemoryBytes:null, appDataDir:null, volume:null, fieldErrors:{},
    })
  }
  assert.equal(calls,0)
})

test('模拟桌面注入，真实官方 SDK 仅调用 get_system_info，不携带卷或路径', async t => {
  const calls=[], info=desktop()
  t.after(() => { delete globalThis.window; delete globalThis.isTauri })
  globalThis.isTauri=true
  globalThis.window={ __TAURI_INTERNALS__:{ invoke(cmd,args){ calls.push([cmd,args]); return info } } }
  for (const mode of ['desktop-dev','desktop-release']) {
    info.runtime=mode
    assert.deepEqual(await readSystemInfo(),info)
  }
  assert.deepEqual(calls,[['get_system_info',{}],['get_system_info',{}]])
})

test('调用异常不携带本机路径或原始诊断；正常字段不被其他失败覆盖', async t => {
  t.after(() => { delete globalThis.window; delete globalThis.isTauri })
  globalThis.isTauri=true
  globalThis.window={ __TAURI_INTERNALS__:{ invoke(){ throw Error('PRIVATE_TEST_DETAIL') } } }
  await assert.rejects(readSystemInfo(), error =>
    error.message === '未能读取系统信息，请重试。' && !('cause' in error))
  const info=desktop()
  const s=parseDesktopInfo({...info, fieldErrors:{volume:'PRIVATE_TEST_DETAIL'}})
  assert.equal(s.volume,null); assert.equal(s.appDataDir,info.appDataDir)
  assert.deepEqual(s.fieldErrors,{volume:'暂不可用'})
})

test('桌面身份无效为整次失败；有效桌面快照的字段独立降级，不展示原始错误', () => {
  for (const bad of [null,false,'{}',[],{}, {runtime:'web'}, {runtime:'desktop'}]) {
    assert.throws(() => parseDesktopInfo(bad), InvalidSystemInfo)
  }
  const info=desktop()
  Object.assign(info,{ osVersion:null, cpuArchKind:'unknown', totalMemoryBytes:NaN,
    fieldErrors:{ osVersion:'C:\\example\\private', untrusted:'not for display' } })
  const snapshot=parseDesktopInfo(info)
  assert.equal(snapshot.appVersion,info.appVersion); assert.deepEqual(snapshot.volume,info.volume)
  assert.equal(snapshot.osVersion,null); assert.equal(snapshot.cpuArch,null); assert.equal(snapshot.cpuArchKind,null)
  assert.equal(snapshot.totalMemoryBytes,null)
  assert.deepEqual(snapshot.fieldErrors,{ osVersion:'暂不可用', cpuArch:'暂不可用', totalMemoryBytes:'暂不可用' })
  assert.ok(!JSON.stringify(snapshot).includes('private'))
  info.cpuArchKind='process'; assert.equal(parseDesktopInfo(info).cpuArchKind,'process')
})

test('长中文目录可精确复制，缺失或不可识别的卷不能把假容量归给数据目录', () => {
  const info=desktop()
  info.appDataDir='D:\\'+'虚构路径段\\'.repeat(750)+'应用资料'
  assert.equal(parseDesktopInfo(info).appDataDir,info.appDataDir)
  for (const path of [null,'',{}, '含\n换行', '过'.repeat(32769)]) {
    const s=parseDesktopInfo({...info,appDataDir:path})
    assert.equal(s.appDataDir,null); assert.equal(s.volume,null)
  }
  for (const mountPoint of [null,'',false]) {
    assert.equal(parseDesktopInfo({...info,volume:{...info.volume,mountPoint}}).volume,null)
  }
  info.volume.totalBytes=-1
  const s=parseDesktopInfo(info)
  assert.equal(s.volume.totalBytes,null); assert.equal(s.volume.availableBytes,160*GiB)
  assert.equal(usedPercent(s.volume),null)
})

test('空闲为零有效；无效字节、矛盾数据和零分母不显示百分比', () => {
  const info=desktop(), volume=info.volume
  for (const v of [NaN,Infinity,-1,0.5,Number.MAX_SAFE_INTEGER+1,'0',null]) {
    const s=parseDesktopInfo({...info,volume:{...volume,availableBytes:v}})
    assert.equal(s.volume.availableBytes,null)
    assert.equal(usedPercent(s.volume),null)
    assert.equal(formatBytes(v),'暂不可用')
  }
  const inconsistent=parseDesktopInfo({...info,volume:{...volume,availableBytes:volume.totalBytes+1}})
  assert.equal(inconsistent.volume.availableBytes,null)
  assert.equal(usedPercent(inconsistent.volume),null)
  const full=parseDesktopInfo({...info,volume:{...volume,availableBytes:0}})
  assert.equal(full.volume.availableBytes,0); assert.equal(usedPercent(full.volume),100)
  assert.equal(usedPercent({...volume,availableBytes:volume.totalBytes}),0)
  assert.equal(usedPercent({...volume,availableBytes:0,totalBytes:0}),null)
  assert.equal(usedPercent(null),null)
})

test('1024 进制换算与容量条口径；正值不会格式化为假零容量', () => {
  assert.equal(formatBytes(0),'0 GiB')
  assert.equal(formatBytes(1),'< 0.1 GiB')
  assert.equal(formatBytes(Math.round(86.2*GiB)),'86.2 GiB')
  assert.equal(formatBytes(1536*GiB),'1.5 TiB')
  assert.equal(usedPercent({mountPoint:'D:\\',totalBytes:1000,availableBytes:400}),60)
})
