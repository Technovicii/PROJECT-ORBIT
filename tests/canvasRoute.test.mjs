import assert from 'node:assert/strict'
import { readdir } from 'node:fs/promises'
import { test } from 'node:test'
import { profile, origin } from './browserProfile.mjs'
import { back, button, create, nav, readRows, start, surface, named } from './canvasBrowserHelpers.mjs'

// Also catch Windows resolution regressions on case-sensitive CI runners.
test('Canvas 模块的无扩展名路径在大小写不敏感的系统上必须唯一', async () => {
  const seen = new Map()
  for (const file of await readdir('src/canvas', { recursive: true })) {
    if (!/\.[jt]sx?$/.test(file)) continue
    const key = file.toLowerCase().replace(/\.[jt]sx?$/, '')
    assert.ok(!seen.has(key), [seen.get(key), file].join(' / '))
    seen.set(key, file)
  }
})

const failed = p => p.getByRole('alert').filter({ hasText: '无限画布暂时无法打开' })
const catalog = p => p.getByRole('button', { name: '新建画布', exact: true, disabled: false }).first().waitFor()
const session = p => p.evaluate(() => ['orbit.shell.canvasActive', 'orbit.canvas.lastBoard',
  'orbit.canvas.lastBoardGeneration'].map(key => sessionStorage.getItem(key)))

for (const ext of ['js', 'css']) test('Canvas ' + ext + ' 断载隔离，重新加载实际补发资源请求', async t => {
  const { page: p } = await profile(t, 1280, false)
  let requests = 0, offline = true
  await p.route(url => /\/CanvasPage[-.]/.test(url.pathname) && url.pathname.endsWith('.' + ext),
    r => { requests++; return offline ? r.abort() : r.fallback() })
  await p.goto(origin)
  await nav(p, 'Canvas').click()
  await failed(p).waitFor()
  const failedRequests = requests
  assert.ok(failedRequests > 0)
  await p.locator('.topbar').waitFor()
  await nav(p, 'Tasks').waitFor()
  assert.deepEqual(await session(p), [null, null, null])
  offline = false
  await button(p, '重新加载').click()
  await catalog(p)
  assert.ok(requests > failedRequests)
  assert.equal((await session(p))[0], '1')
})

test('Canvas 渲染失败保留外壳，详情及剪贴板无原始异常，窄屏可重开列表并离开', async t => {
  const { page: p } = await profile(t, 1280, false)
  await start(p)
  await create(p, 'private-board-title')
  await p.evaluate(() => {
    const format = Date.prototype.toLocaleString
    Date.prototype.toLocaleString = () => { throw Error('private-exception-token') }
    window.restoreTime = () => { Date.prototype.toLocaleString = format }
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.copied = text } } })
  })
  await button(p, '返回画布列表').click()
  await failed(p).waitFor()
  await p.setViewportSize({width: 320, height: 550})
  await p.locator('summary').click()
  await button(p, '复制脱敏错误信息').click()
  assert.match(await p.evaluate(() => window.copied), /^PROJECT ORBIT · CANVAS_RENDER · 视图渲染失败$/)
  assert.doesNotMatch(await p.locator('main').innerText(), /private-/)
  assert.ok(await p.locator('.canvas-failure').evaluate(el => el.scrollWidth <= el.clientWidth))
  await p.evaluate(() => window.restoreTime())
  await button(p, '返回画布列表').click()
  await catalog(p)
  await button(p, '打开').click()
  await named(p).waitFor()
  await p.setViewportSize({width: 1280, height: 800})
  await nav(p, 'Tasks').click()
  await p.locator('.task-heading').waitFor()
})

test('恢复时工作区崩溃只回退一次，保留原板、临时草稿和正常刷新恢复能力', async t => {
  const { page: p } = await profile(t, 1280, false)
  await start(p)
  await create(p, 'synthetic')
  const before = await readRows(p)
  await p.evaluate(() => sessionStorage.setItem('synthetic.draft', 'preserved'))
  await p.addInitScript(() => {
    const add = window.addEventListener
    window.inputSignals = []
    window.addEventListener = function(type, listener, options) {
      if (type === 'blur' && options?.signal) window.inputSignals.push(options.signal)
      return add.call(this, type, listener, options)
    }
    const original = Element.prototype.getBoundingClientRect
    Element.prototype.getBoundingClientRect = function() {
      if (this.matches('.canvas-surface') && !sessionStorage.getItem('synthetic.repaired')) throw Error('synthetic viewport failure')
      return original.call(this)
    }
  })
  await p.reload()
  await catalog(p)
  assert.deepEqual(await session(p), ['1', null, null])
  assert.deepEqual(await readRows(p), before)
  assert.ok(await p.evaluate(() => window.inputSignals.every(signal => signal.aborted)))
  assert.equal(await p.evaluate(() => sessionStorage.getItem('synthetic.draft')), 'preserved')
  await p.reload()
  await catalog(p)
  await button(p, '打开').click()
  await failed(p).waitFor()
  assert.deepEqual(await session(p), [null, null, null])
  await nav(p, 'Tasks').click()
  await p.locator('.task-heading').waitFor()
  await p.evaluate(() => sessionStorage.setItem('synthetic.repaired', '1'))
  await nav(p, 'Canvas').click()
  await button(p, '打开').click()
  await named(p).waitFor()
  await p.reload()
  await named(p).waitFor()
  assert.equal((await session(p))[1], before.boards[0].id)
})

test('上次画布不存在、生命周期失效及读取异常均返回列表，输入异常保留编辑器', async t => {
  const { page: p } = await profile(t, 1280, false)
  const errors = []
  p.on('pageerror', error => errors.push(error.message))
  await start(p)
  await create(p, 'synthetic')
  const before = await readRows(p)
  await surface(p).evaluate(el => {
    el.getBoundingClientRect = () => { throw Error('synthetic input') }
    el.dispatchEvent(new WheelEvent('wheel', {deltaY: 30}))
    delete el.getBoundingClientRect
  })
  await p.getByText('画布操作失败，请重试。', {exact: true}).first().waitFor()
  await back(p)
  for (const [id, generation] of [['missing', ''], [before.boards[0].id, 'expired'], [before.boards[0].id, '']]) {
    if (id !== 'missing' && !generation) await p.addInitScript(() => {
      const get = IDBObjectStore.prototype.get
      IDBObjectStore.prototype.get = function(...args) {
        if (this.name === 'views' && this.transaction.db.name === 'orbit.canvas') throw new DOMException('synthetic', 'UnknownError')
        return get.apply(this, args)
      }
    })
    await p.evaluate(([id, generation]) => {
      sessionStorage.setItem('orbit.canvas.lastBoard', id)
      sessionStorage.setItem('orbit.canvas.lastBoardGeneration', generation)
    }, [id, generation])
    await p.reload()
    await catalog(p)
    assert.deepEqual(await session(p), ['1', null, null])
    assert.deepEqual(await readRows(p), before)
  }
  assert.deepEqual(errors, [])
})

test('文件工具断载可重新打开，持续失败不会反复请求，首页入口仍可用', async t => {
  const { page: p } = await profile(t, 1280, false)
  let requests = 0, offline = true
  await p.route(url => /\/CanvasTransferDialog-.*\.js$/.test(url.pathname),
    r => { requests++; return offline ? r.abort() : r.fallback() })
  await start(p)
  await button(p, '导入').click()
  await failed(p).waitFor()
  const count = requests
  await p.waitForTimeout(400)
  assert.equal(requests, count)
  await button(p, '返回首页').click()
  await p.locator('.module-card[data-module="canvas"]').waitFor()
  offline = false
  await nav(p, 'Canvas').click()
  await button(p, '导入').click()
  await p.getByRole('dialog', { name: '导入画布', exact: true }).waitFor()
  assert.ok(requests > count)
})
