import test from 'node:test'
import assert from 'node:assert/strict'
import { checkModulePaths, relativeReferences } from '../scripts/check-module-paths.mjs'

const importer = 'src/qr/index.tsx'
const inspect = (others, code) => checkModulePaths([importer,...others], relativeReferences(importer,code)).issues

test('原 QR Windows 冲突：列出入口及两个候选；即使显式扩展名也提示危险同名',()=>{
  const files = ['src/qr/Scan.tsx','src/qr/scan.ts']
  const errors = inspect(files, "import Scan from './Scan'")
  assert.equal(errors.length,2)
  assert.ok(errors.some(e => ['index.tsx → ./Scan','Scan.tsx','scan.ts','解析不唯一'].every(k=>e.includes(k))))
  assert.equal(inspect(files, "import Scan from './Scan.tsx'").length,1)
})
test('改名后可解析；同名不同目录、样式和声明文件不构成运行时冲突',()=>{
  const files = ['src/qr/QrScanner.tsx','src/qr/qrScanUtils.ts','src/qr/QrScanner.css','src/qr/QrScanner.d.ts',
    'src/qr/Shared.d.ts','src/other/QrScanner.tsx']
  assert.deepEqual(inspect(files, "import X from './QrScanner'; export * from './qrScanUtils';import './QrScanner.css';import type {A} from './Shared'"),[])
  assert.equal(inspect(files, "import X from './Shared'").length,1)
})
test('完整 Git 路径的大小写碰撞不只检查可执行源码',()=>{
  const errors=inspect(['public/map.svg','public/MAP.svg'], '')
  assert.equal(errors.length,1)
  assert.match(errors[0],/MAP\.svg.*map\.svg/)
})
test('导入者目录相对路径及大小写：标出真实候选，不依赖当前文件系统',()=>{
  const errors = inspect(['src/Helpers/math.ts'], "export * from '../helpers/Math'")
  assert.equal(errors.length,1)
  assert.ok(errors[0].includes('index.tsx → ../helpers/Math') && errors[0].includes('src/Helpers/math.ts'))
})
test('目录入口与并列源码有歧义，显式路径或尾斜线不歧义',()=>{
  const files=['src/qr/card.ts','src/qr/card/index.tsx']
  const errors=inspect(files, "import('./card')")
  assert.equal(errors.length,1)
  assert.ok(['card.ts','card/index.tsx','解析不唯一'].every(k=>errors[0].includes(k)))
  assert.deepEqual(inspect(files, "import './card/index';import './card.ts';import './card/'"),[])
  assert.match(inspect(['src/qr/card/Index.ts'], "import './card'")[0],/大小写/)
  assert.match(inspect(['src/qr/card.TSX'], "import './card'")[0],/大小写/)
})
test('AST 识别静态、动态与 Worker 相对路径，忽略注释、普通字符串、裸包及非字面动态目标',()=>{
  const refs=relativeReferences(importer, [
    "/*import './fake'*/const text=\"export * from './fake'\";import React from 'react'",
    "import './side';export {A} from './a';export * from '../b';const d=import('./worker.ts?worker&inline')",
    "const e=import(`./literal`);const f=import(name);new Worker(new URL('./run.worker.ts',import.meta.url));new URL('./url',base)",
    "type T=import('./Shared').T",
  ].join('\n'))
  assert.deepEqual(refs.map(r=>r.spec).sort(),['../b','./Shared','./a','./literal','./run.worker.ts','./side','./worker.ts?worker&inline'].sort())
  assert.ok(refs.find(r=>r.spec==='./run.worker.ts').exact)
  assert.ok(refs.find(r=>r.spec==='./Shared').typeOnly)
  assert.deepEqual(inspect(['src/qr/worker.ts'], "import('./worker.ts?worker&inline')"),[])
})
test('模块名含点，缺失相对目标，JSON 模块和显式 Worker URL',()=>{
  assert.deepEqual(inspect(['src/qr/tool.worker.ts','src/qr/settings.json'],"import './tool.worker'; import './settings'"),[])
  assert.match(inspect(['src/qr/tool.worker.ts'], "new URL('./tool.worker',import.meta.url)")[0],/未找到/)
  assert.deepEqual(inspect(['src/qr/win.tsx','src/qr/math.mts'],"import './win.js'; import './math.mjs'"),[])
  assert.match(inspect(['src/qr/Win.tsx'], "import './win.js'")[0],/大小写/)
  assert.match(inspect([], "import './absent'")[0],/index.tsx → .\/absent：未找到/)
})
