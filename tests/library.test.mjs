import assert from 'node:assert/strict'
import { mkdtempDisposable, readFile, readdir, rename, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright-core'
import { preview } from 'vite'
import { samples } from './samples.mjs'

// 默认使用 Edge；无 Edge 的测试环境可以指定兼容的 Chromium 可执行文件。
const browserOptions = process.env.ORBIT_TEST_BROWSER_PATH
  ? { executablePath: process.env.ORBIT_TEST_BROWSER_PATH, headless: true }
  : { channel: 'msedge', headless: true }
let server, browser, page
const sample = (name, content, mimeType = 'text/plain') => ({
  name, mimeType, buffer: Buffer.from(content),
})

async function enterLibrary(page) {
  await page.goto(server.resolvedUrls.local[0])
  // A slow headless host may need longer to cold-parse the built application than
  // the subsequent interactive assertions allow. Wait for the actual dashboard, not a sleep.
  await page.locator('.module-card[data-module="knowledge"]').waitFor({ timeout: 45_000 })
  await page.locator('.module-card[data-module="knowledge"]').click()
  await page.getByRole('button', { name: '添加资料' }).waitFor()
}

before(async () => {
  server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
  browser = await chromium.launch(browserOptions)
  page = await browser.newPage()
  page.setDefaultTimeout(5000)
  await enterLibrary(page)
})

after(async () => {
  await browser?.close()
  await server?.close()
})

test('批量选择、逐项校验、移除并重新选择同一文件', async () => {
  const input = page.locator('input[type=file]')
  const valid = sample('示例.txt', 'abc')
  await input.setInputFiles([valid, sample('empty.txt', ''), sample('error.exe', 'bad')])
  const pending = page.getByRole('list', { name: '待导入文件' })
  await pending.getByText(/不能导入空文件/).waitFor()
  assert.equal(await pending.getByRole('alert').count(), 2)
  assert.match(await pending.innerText(), /3 B/)
  await pending.getByRole('button', { name: '移除 示例.txt' }).click()
  await input.setInputFiles(valid)
  assert.equal(await pending.getByText('示例.txt').count(), 1)
})

async function records(page) {
  return page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const open = indexedDB.open('orbit.library')
      open.onsuccess = () => resolve(open.result)
      open.onerror = () => reject(open.error)
    })
    try {
      const tx = db.transaction(['entries', 'originals'])
      const read = request => new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      const [entries, ids] = await Promise.all([
        read(tx.objectStore('entries').getAll()), read(tx.objectStore('originals').getAllKeys()),
      ])
      return { names: entries.map(item => item.name).sort(), ids, keys: entries.map(item => item.id) }
    } finally {
      db.close()
    }
  })
}

async function saveFiles(page, files) {
  await page.locator('input[type=file]').setInputFiles(files)
  await page.getByRole('button', { name: /确认导入/ }).click()
}

test('第二张表写入失败时整份回滚，保留既有文件和失败项，可重试', async () => {
  await enterLibrary(page)
  await saveFiles(page, sample('kept.txt', 'existing'))
  await page.getByText('已保存 1 份资料', { exact: true }).waitFor()
  const before = await records(page)
  assert.deepEqual(before.names, ['kept.txt'])
  assert.deepEqual(before.keys, before.ids)
  for (const name of ['QuotaExceededError', 'AbortError']) {
    await page.evaluate(name => {
      const add = IDBObjectStore.prototype.add
      IDBObjectStore.prototype.add = function (...args) {
        if (this.name === 'originals') {
          IDBObjectStore.prototype.add = add
          if (name === 'AbortError') this.transaction.abort()
          throw new DOMException('', name)
        }
        return add.apply(this, args)
      }
    }, name)
    if (name === 'QuotaExceededError') await saveFiles(page, sample('retry.txt', 'retry'))
    else await page.getByRole('button', { name: /重试导入/ }).click()
    const message = name === 'QuotaExceededError' ? /空间不足/ : /操作失败/
    await page.getByRole('alert').filter({ hasText: message }).waitFor()
    assert.deepEqual(await records(page), before)
  }
  await page.getByRole('button', { name: /重试导入/ }).click()
  await page.getByText('已保存 1 份资料', { exact: true }).waitFor()
  const result = await records(page)
  assert.deepEqual(result.names, ['kept.txt', 'retry.txt'])
  assert.deepEqual(result.keys, result.ids)
})

async function verifyDownload(page, name, bytes) {
  const downloading = page.waitForEvent('download')
  await page.getByRole('button', { name: '下载原件' }).click()
  const download = await downloading
  assert.equal(download.suggestedFilename(), name)
  assert.ok(bytes.equals(await readFile(await download.path())))
  await download.delete()
}

test('窄屏列表、详情、下载、软删除及撤销', async () => {
  await page.setViewportSize({ width: 320, height: 640 })
  await enterLibrary(page)
  const name = '测试' + 'x'.repeat(80) + '.txt'
  const file = sample(name, 'example')
  await saveFiles(page, file)
  const row = page.getByRole('list', { name: '已保存文件' }).getByText(name)
  await row.click()
  const details = page.getByRole('dialog', { name: '文件详情' })
  await details.getByText('text/plain').waitFor()
  assert.ok(await page.evaluate(() => ['main', '.library-details'].every(selector => {
    const el = document.querySelector(selector)
    return el.scrollWidth <= el.clientWidth
  })))
  await verifyDownload(page, name, file.buffer)
  await details.getByRole('button', { name: '移入回收站', exact: true }).click()
  await row.waitFor({ state: 'detached' })
  const result = await records(page)
  assert.ok(result.names.includes(name), 'soft deletion retains catalog and payload')
  assert.deepEqual(result.keys, result.ids)
  await page.getByRole('button', { name: '撤销', exact: true }).click()
  await row.waitFor()
  assert.deepEqual(await records(page), result)
})

test('同批重复仅跳过原件，同名不同内容仍独立取回', async () => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await enterLibrary(page)
  const name = '同名.txt'
  const files = ['AAA', 'BBB', 'AAA'].map(text => sample(name, text))
  await saveFiles(page, files)
  const rows = page.getByRole('list', { name: '已保存文件' }).locator('button.library-row').filter({ hasText: name })
  await rows.nth(1).waitFor()
  await page.getByText(/已存在\s*1/).first().waitFor()
  assert.equal(await rows.count(), 2)
  assert.equal((await records(page)).names.filter(n => n === name).length, 2)
  for (const [index, file] of files.slice(0, 2).reverse().entries()) {
    await rows.nth(index).click()
    await verifyDownload(page, name, file.buffer)
    await page.keyboard.press('Escape')
  }
})

test('移动磁盘样本后，刷新、关闭并重新启动浏览器，逐字节取回 PDF、PNG 和 DOCX', async t => {
  const temp = await mkdtempDisposable(join(tmpdir(), 'orbit-restart-'))
  t.after(() => temp.remove())
  const paths = samples.map(([name]) => join(temp.path, name))
  for (const [index, [, data]] of samples.entries()) await writeFile(paths[index], data)
  const origin = server.resolvedUrls.local[0]
  // 只提供本次构建的静态资源，隔离本机代理对 HTML 的注入，其他请求一律报错。
  const assets = new Map([['', 'dist/index.html'], ['orbit.svg', 'dist/orbit.svg']])
  for (const name of await readdir('dist/assets')) assets.set('assets/' + name, join('dist/assets', name))
  for (const restart of [false, true]) {
    const context = await chromium.launchPersistentContext(join(temp.path, 'profile'), browserOptions)
    try {
      const tab = context.pages()[0] ?? await context.newPage()
      tab.setDefaultTimeout(10000)
      const unexpected = []
      await context.route('**/*', route => {
        const request = route.request()
        const path = request.url().startsWith(origin) && assets.get(request.url().slice(origin.length))
        if (path && request.method() === 'GET') return route.fulfill({ path })
        unexpected.push([request.method(), new URL(request.url()).origin, request.resourceType()])
        return route.abort()
      })
      tab.on('pageerror', () => unexpected.push('page error'))
      tab.on('console', message => {
        if (samples.some(([name]) => message.text().includes(name))) unexpected.push('logged filename')
      })
      await enterLibrary(tab)
      if (!restart) {
        await saveFiles(tab, paths)
        await tab.getByText('已保存 3 份资料').waitFor()
        for (const path of paths) await rename(path, path + '.moved')
        await tab.reload()
        await tab.locator('.module-card[data-module="knowledge"]').click()
      }
      for (const [name, bytes] of samples) {
        await tab.getByRole('list', { name: '已保存文件' }).getByText(name).click()
        await verifyDownload(tab, name, bytes)
        await tab.getByRole('button', { name: '关闭详情' }).click()
      }
      assert.deepEqual(unexpected, [])
    } finally {
      await context.close()
    }
  }
})

test('导入并取回 100 MiB 文件，拒绝超限 1 字节的文件', async t => {
  const temp = await mkdtempDisposable(join(tmpdir(), 'orbit-limit-'))
  t.after(() => temp.remove())
  const size = 100 * 1024 ** 2
  const name = 'limit.txt'
  const file = join(temp.path, name)
  const tooLarge = join(temp.path, 'oversize.txt')
  await writeFile(file, 'ORBIT')
  await truncate(file, size)
  await writeFile(tooLarge, '')
  await truncate(tooLarge, size + 1)
  const tab = await browser.newPage()
  t.after(() => tab.close())
  tab.setDefaultTimeout(30000)
  await enterLibrary(tab)
  await saveFiles(tab, [file, tooLarge])
  await tab.getByText(/单个文件不能超过 100 MiB/).waitFor()
  await tab.getByRole('list', { name: '已保存文件' }).getByText(name, { exact: true }).click()
  assert.deepEqual((await records(tab)).names, [name])
  await verifyDownload(tab, name, await readFile(file))
})

test('只在下载时读取原件，删除失败保留副本，重试后源文件仍完整', async t => {
  const temp = await mkdtempDisposable(join(tmpdir(), 'orbit-delete-'))
  t.after(() => temp.remove())
  const name = '副本.txt'
  const path = join(temp.path, name)
  const bytes = Buffer.from('ORBIT example')
  await writeFile(path, bytes)
  const tab = await browser.newPage({ colorScheme: 'dark' })
  t.after(() => tab.close())
  tab.setDefaultTimeout(5000)
  await enterLibrary(tab)
  await saveFiles(tab, path)
  await tab.getByText('已保存 1 份资料').waitFor()
  await tab.addInitScript(() => {
    window.originalReads = 0
    for (const method of ['get', 'getAll', 'openCursor']) {
      const original = IDBObjectStore.prototype[method]
      IDBObjectStore.prototype[method] = function (...args) {
        if (this.name === 'originals') window.originalReads++
        return original.apply(this, args)
      }
    }
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'entries' && args[0].deletedAt !== undefined) {
        IDBObjectStore.prototype.put = put
        throw new DOMException('', 'AbortError')
      }
      return put.apply(this, args)
    }
  })
  await enterLibrary(tab)
  await tab.getByRole('list', { name: '已保存文件' }).getByText(name).click()
  assert.equal(await tab.evaluate(() => window.originalReads), 0)
  await tab.getByRole('button', { name: '移入回收站', exact: true }).click()
  await tab.getByRole('alert').first().waitFor()
  await verifyDownload(tab, name, bytes)
  assert.equal(await tab.evaluate(() => window.originalReads), 1)
  await tab.getByRole('button', { name: '移入回收站', exact: true }).click()
  await tab.getByText(/还没有文件/).first().waitFor()
  const state = await records(tab)
  assert.deepEqual(state.keys, state.ids)
  assert.deepEqual(state.names, [name])
  assert.ok(bytes.equals(await readFile(path)))
})

// 暂停第二份文件的读取，让页面切换确定发生在批量导入期间。
for (const [layout, width] of [['桌面', 1280], ['手机', 375]]) {
  test(layout + '导航切换后保留后台导入结果，只重试失败项', async t => {
    const tab = await browser.newPage({ viewport: { width, height: 800 } })
    t.after(() => tab.close())
    tab.setDefaultTimeout(10000)
    await enterLibrary(tab)
    await tab.getByText(/还没有文件/).waitFor()
    const files = ['a.txt', 'b.txt', 'c.txt'].map((name, i) => sample(name, 'sample-' + i))
    await tab.evaluate(() => {
      const read = File.prototype.arrayBuffer
      File.prototype.arrayBuffer = async function () {
        if (this.name === 'b.txt') {
          File.prototype.arrayBuffer = read
          await new Promise(resolve => { window.releaseFileRead = resolve })
          const add = IDBObjectStore.prototype.add
          IDBObjectStore.prototype.add = function (...args) {
            if (this.name === 'originals') {
              IDBObjectStore.prototype.add = add
              throw new DOMException('', 'QuotaExceededError')
            }
            return add.apply(this, args)
          }
        }
        return read.call(this)
      }
    })
    async function navigate(name) {
      if (width < 900) await tab.getByRole('button', { name: '打开导航' }).click()
      const nav = tab.locator(width < 900 ? 'dialog[open]' : 'aside')
      await nav.getByRole('button', { name, exact: true }).click()
      await tab.getByRole('heading', { name, level: 1, exact: true }).waitFor()
    }
    await tab.locator('input[type=file]').setInputFiles(files)
    assert.deepEqual((await records(tab)).names, [])
    await tab.getByRole('button', { name: /确认导入/ }).click()
    await tab.waitForFunction(() => typeof window.releaseFileRead === 'function')
    await navigate('Dashboard')
    await tab.evaluate(() => window.releaseFileRead())
    await navigate('Library 个人资料库')
    await tab.getByText('已保存 2 份资料，1 份未保存', { exact: true }).waitFor()
    const queue = tab.getByRole('list', { name: '待导入文件' })
    const failed = queue.getByRole('listitem')
    assert.equal(await failed.count(), 1)
    await failed.getByText('b.txt', { exact: true }).waitFor()
    await failed.getByRole('alert').filter({ hasText: '空间不足' }).waitFor()
    const before = await records(tab)
    assert.deepEqual(before.names, ['a.txt', 'c.txt'])
    assert.deepEqual(before.keys, before.ids)
    await tab.getByRole('button', { name: /重试导入/ }).click()
    await tab.getByText('已保存 1 份资料', { exact: true }).waitFor()
    const after = await records(tab)
    assert.deepEqual(after.names, files.map(f => f.name))
    assert.deepEqual(after.keys, after.ids)
    assert.ok(before.ids.every(id => after.ids.includes(id)))
    for (const { name, buffer } of files) {
      await tab.getByRole('list', { name: '已保存文件' }).getByText(name, { exact: true }).click()
      await verifyDownload(tab, name, buffer)
      await tab.getByRole('button', { name: '关闭详情' }).click()
    }
  })
}

// 分类功能使用各自独立的浏览器上下文，不污染原件导入/取回的回归用例。
const sectionButton = (tab, name) => tab.getByRole('navigation', { name: '资料板块' })
  .getByRole('button', { name, exact: true })
const results = tab => tab.getByRole('list', { name: '已保存文件' }).locator('button.library-row')
const details = tab => tab.getByRole('dialog', { name: '文件详情' })
const search = tab => tab.getByRole('searchbox', { name: '搜索资料' })
const resetFilters = tab => tab.getByRole('button', { name: '清除筛选', exact: true })

async function catalogTab(t, width = 1280) {
  const tab = await browser.newPage({ viewport: { width, height: 800 } })
  t.after(() => tab.close())
  tab.setDefaultTimeout(8000)
  return tab
}

async function editCurrent(tab, { displayName, section, tags }) {
  const dialog = details(tab)
  await dialog.getByRole('button', { name: '编辑资料' }).click()
  if (displayName !== undefined) await dialog.getByRole('textbox', { name: '显示名' }).fill(displayName)
  if (section !== undefined) await dialog.getByRole('combobox', { name: '主板块' }).selectOption({ label: section })
  if (tags !== undefined) await dialog.getByRole('textbox', { name: '标签' }).fill(tags)
  await dialog.getByRole('button', { name: '保存修改' }).click()
  await dialog.getByRole('button', { name: '编辑资料' }).waitFor()
  await dialog.getByRole('button', { name: '关闭详情' }).click()
}

async function checkResultNames(tab, names) {
  const rows = results(tab)
  if (names.length) await rows.nth(names.length - 1).waitFor()
  await rows.nth(names.length).waitFor({ state: 'detached' })
  const texts = await rows.allInnerTexts()
  assert.equal(texts.length, names.length)
  for (const name of names) assert.ok(texts.some(text => text.includes(name)), '缺少资料：' + name)
}

test('五类资料：按板块浏览，交叉检索显示名、原文件名和标签', async t => {
  const tab = await catalogTab(t)
  await enterLibrary(tab)
  await tab.getByText(/还没有文件/).waitFor()
  await tab.getByRole('button', { name: '添加资料' }).waitFor()
  const files = [
    [sample('讲义.txt', 'synthetic notes'), '学习资源'],
    [sample('成绩单.txt', 'synthetic grades'), '成绩单'],
    [sample('通知01.pdf', samples[0][1], 'application/pdf'), '学校政策与通知'],
    [sample('活动.txt', 'synthetic event'), '活动证明'],
    [sample('证书01.png', samples[1][1], 'image/png'), '获奖证书'],
  ]
  await saveFiles(tab, files.map(([file]) => file))
  await tab.getByText('已保存 5 份资料', { exact: true }).waitFor()
  for (const [file, section] of files) {
    await results(tab).filter({ hasText: file.name }).click()
    await editCurrent(tab, {
      section, displayName: section === '学校政策与通知' ? '奖学金评定办法' : undefined,
      tags: section === '获奖证书' ? '奖学金，模拟活动' : undefined,
    })
  }
  for (const [file, section] of files) {
    await sectionButton(tab, section).click()
    assert.equal(await sectionButton(tab, section).getAttribute('aria-pressed'), 'true')
    await checkResultNames(tab, [file.name])
    assert.ok((await results(tab).innerText()).includes(section))
  }
  const names = files.map(([file]) => file.name)
  await sectionButton(tab, '全部资料').click()
  await checkResultNames(tab, names)
  await search(tab).fill('奖学金')
  await checkResultNames(tab, ['通知01.pdf', '证书01.png'])
  await sectionButton(tab, '学校政策与通知').click()
  assert.equal(await search(tab).inputValue(), '奖学金')
  await checkResultNames(tab, ['奖学金评定办法'])
  await resetFilters(tab).click()
  await checkResultNames(tab, names)
  assert.equal(await sectionButton(tab, '全部资料').getAttribute('aria-pressed'), 'true')
  await search(tab).fill('通知01')
  await checkResultNames(tab, ['奖学金评定办法'])
  await results(tab).click()
  assert.ok((await details(tab).innerText()).includes('通知01.pdf'))
  await verifyDownload(tab, '通知01.pdf', samples[0][1])
  await details(tab).getByRole('button', { name: '关闭详情' }).click()
  await search(tab).fill('模拟活动')
  await checkResultNames(tab, ['证书01.png'])
})

test('自定义板块：从未分类移动同名样本，刷新后能按板块选中正确原件', async t => {
  const tab = await catalogTab(t)
  await enterLibrary(tab)
  const a = sample('证明.txt', 'A123'), b = sample('证明.txt', 'B456')
  await saveFiles(tab, a)
  await results(tab).filter({ hasText: a.name }).click()
  await editCurrent(tab, { section: '活动证明' })
  await saveFiles(tab, b)
  await results(tab).nth(1).waitFor()
  const before = await records(tab)
  assert.equal(before.ids.length, 2)
  assert.deepEqual(before.keys, before.ids)
  await tab.getByRole('button', { name: '新建板块' }).click()
  await tab.getByRole('textbox', { name: '板块名称' }).fill('实习材料')
  await tab.getByRole('button', { name: '创建板块' }).click()
  await sectionButton(tab, '实习材料').waitFor()
  const trigger = tab.getByRole('button', { name: '新建板块' })
  await trigger.and(tab.locator(':focus')).waitFor() // 表单收起后，焦点应回到发起按钮。
  await sectionButton(tab, '未分类').click()
  await checkResultNames(tab, [b.name])
  await results(tab).click()
  await editCurrent(tab, { section: '实习材料' })
  await checkResultNames(tab, [])
  await enterLibrary(tab)
  await sectionButton(tab, '全部资料').click()
  await results(tab).nth(1).waitFor()
  assert.equal(await results(tab).count(), 2)
  for (const [section, file] of [['活动证明', a], ['实习材料', b]]) {
    await sectionButton(tab, section).click()
    await checkResultNames(tab, [file.name])
    await results(tab).click()
    assert.ok((await details(tab).innerText()).includes(section))
    assert.ok((await details(tab).innerText()).includes(file.name))
    await verifyDownload(tab, file.name, file.buffer)
    await details(tab).getByRole('button', { name: '关闭详情' }).click()
  }
  assert.deepEqual(await records(tab), before, '调整归属或刷新不能增加、替换或删除原件')
})

for (const width of [1280, 320]) {
  test(width + 'px：无结果能清除，窄屏无需横向滚动即可打开搜索结果和详情', async t => {
    const tab = await catalogTab(t, width)
    await enterLibrary(tab)
    const file = sample('窄屏' + 'a'.repeat(75) + '.txt', 'narrow synthetic data')
    await saveFiles(tab, file)
    await sectionButton(tab, '未分类').click()
    await search(tab).fill('不存在的搜索词')
    await tab.getByRole('heading', { name: '没有匹配的资料' }).waitFor()
    await checkResultNames(tab, [])
    await resetFilters(tab).click()
    await checkResultNames(tab, [file.name])
    assert.equal(await search(tab).inputValue(), '')
    await search(tab).fill('窄屏')
    const row = results(tab)
    await row.waitFor()
    async function assertFits(element) {
      assert.ok(await element.evaluate(el => {
        const { left, right } = el.getBoundingClientRect()
        return left >= -1 && right <= window.innerWidth + 1 &&
          document.documentElement.scrollWidth <= window.innerWidth + 1
      }), '操作必须能在当前视口内完成')
    }
    await assertFits(row)
    await row.click()
    await details(tab).waitFor()
    // 共用 dialog 从屏幕左侧入场；测量实际可操作状态，而非过渡中的一帧。
    await details(tab).evaluate(dialog => Promise.all(dialog.getAnimations().map(animation => animation.finished)))
    await assertFits(details(tab).getByRole('button', { name: '下载原件' }))
    await verifyDownload(tab, file.name, file.buffer)
  })
}

test('V1 原位升级：旧索引和原件可检索、可整理，原始字节和记录 ID 不变', async t => {
  const tab = await catalogTab(t)
  const id = '0123456789abcdef0123456789abcdef'
  const name = '旧样本.pdf'
  const url = new URL('/test-v1-seed', server.resolvedUrls.local[0]).href
  await tab.route(url, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>V1 fixture</title>' }))
  await tab.goto(url)
  // Dexie V1 对应 IndexedDB native version 10；从真实旧表定义升级，而非伪造新版本记录。
  await tab.evaluate(({ id, name, bytes }) => new Promise((resolve, reject) => {
    const open = indexedDB.open('orbit.library', 10)
    open.onupgradeneeded = () => {
      const entries = open.result.createObjectStore('entries', { keyPath: 'id' })
      entries.createIndex('importedAt', 'importedAt')
      open.result.createObjectStore('originals', { keyPath: 'id' })
    }
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction(['entries', 'originals'], 'readwrite')
      tx.oncomplete = () => { db.close(); resolve() }
      tx.onabort = () => { db.close(); reject(tx.error) }
      const data = new Blob([Uint8Array.from(bytes)], { type: 'application/pdf' })
      tx.objectStore('entries').add({ id, name, type: data.type, size: data.size, importedAt: 1700000000000, sectionId: null })
      tx.objectStore('originals').add({ id, format: 'raw-v1', data })
    }
  }), { id, name, bytes: [...samples[0][1]] })
  await tab.addInitScript(() => {
    window.originalOperations = []
    for (const method of ['get', 'getAll', 'openCursor', 'add', 'put', 'delete', 'clear']) {
      const original = IDBObjectStore.prototype[method]
      IDBObjectStore.prototype[method] = function (...args) {
        if (this.name === 'originals') window.originalOperations.push(method)
        return original.apply(this, args)
      }
    }
  })
  await enterLibrary(tab)
  await sectionButton(tab, '未分类').click()
  await search(tab).fill('旧样本')
  await checkResultNames(tab, [name])
  await results(tab).click()
  assert.deepEqual(await tab.evaluate(() => window.originalOperations), [], '升级和检索不应读取或重写原件')
  await verifyDownload(tab, name, samples[0][1])
  await editCurrent(tab, { section: '学校政策与通知', displayName: '旧资料新标题', tags: '归档标签' })
  assert.deepEqual(await tab.evaluate(() => window.originalOperations), ['get'], '修改元数据不应访问原件')
  await enterLibrary(tab)
  await sectionButton(tab, '学校政策与通知').click()
  await search(tab).fill('归档标签')
  await checkResultNames(tab, ['旧资料新标题'])
  await results(tab).click()
  await verifyDownload(tab, name, samples[0][1])
  assert.deepEqual(await records(tab), { ids: [id], keys: [id], names: [name] })
})
