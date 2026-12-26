import assert from 'node:assert/strict'
import test from 'node:test'
import {parseHex,parseRgb,rgbOf,readPalettePrefs,writePalettePrefs,rememberColor,toggleFavorite,palettePrefsKey,paletteMaxColors} from '../src/canvas/palettePrefs.ts'
test('HEX 与 RGB 严格输入：不接受截断、负值、十六进制 RGB 和超界透明颜色混入',()=>{
  assert.equal(parseHex('#aAbBcC'),'#aabbcc');assert.equal(parseHex(' 112233 '),'#112233')
  for(const v of ['#abc','#11223344','transparent','#fffffg',' #001122x ','# 001122'])assert.equal(parseHex(v),null)
  assert.equal(parseRgb(['0','05','255']),'#0005ff');assert.deepEqual(rgbOf('#ff0480'),[255,4,128])
  for(const v of [['-1','0','0'],['256','0','0'],['0.3','0','0'],['1e2','0','0'],['0x12','0','0'],['','0','0'],['0','0'],['1','2','3','4']])assert.equal(parseRgb(v),null)
})
test('本地最近/收藏偏好校验、去重、容量和失败降级，不改工程对象',()=>{
  const data=new Map(),storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)}
  data.set(palettePrefsKey,JSON.stringify({recent:['#AABBCC','#aabbcc','none','#012345'],favorites:['#abc','#000000',null,'#000000']}))
  let p=readPalettePrefs(storage);assert.deepEqual(p,{recent:['#aabbcc','#012345'],favorites:['#000000']})
  for(let i=0;i<30;i++)p=rememberColor(p,'#'+i.toString(16).padStart(6,'0'))
  assert.equal(p.recent.length,paletteMaxColors);assert.equal(p.recent[0],'#00001d')
  p=toggleFavorite(p,'#00001D');assert.equal(p.favorites[0],'#00001d');p=toggleFavorite(p,'#00001d');assert.deepEqual(p.favorites,['#000000'])
  assert.strictEqual(rememberColor(p,'none'),p)
  writePalettePrefs(p,storage);assert.deepEqual(readPalettePrefs(storage),p)
  data.set(palettePrefsKey,'not json');assert.deepEqual(readPalettePrefs(storage),{recent:[],favorites:[]})
  assert.doesNotThrow(()=>writePalettePrefs(p,{setItem:()=>{throw Error('disabled')}}))
})
