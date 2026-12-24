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

test('窄屏列表、详情、下载、取消和确认删除', async () => {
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
  await details.getByRole('button', { name: '删除' }).click()
  await page.getByRole('button', { name: '取消' }).click()
  await details.getByRole('button', { name: '删除' }).click()
  await page.getByRole('button', { name: '确认删除' }).click()
  await row.waitFor({ state: 'detached' })
  const result = await records(page)
  assert.ok(!result.names.includes(name))
  assert.deepEqual(result.keys, result.ids)
})

test('相同文件重复导入、同名不同内容均可独立取回', async () => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await enterLibrary(page)
  const name = '同名.txt'
  const files = ['AAA', 'BBB', 'AAA'].map(text => sample(name, text))
  await saveFiles(page, files)
  await page.getByText('已保存 3 份资料').waitFor()
  const rows = page.getByRole('list', { name: '已保存文件' }).getByRole('button').filter({ hasText: name })
  await rows.nth(2).waitFor()
  assert.equal(new Set(await rows.allTextContents()).size, 3)
  for (const [index, file] of files.reverse().entries()) {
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
    const remove = IDBObjectStore.prototype.delete
    IDBObjectStore.prototype.delete = function (...args) {
      if (this.name === 'originals') {
        IDBObjectStore.prototype.delete = remove
        throw new DOMException('', 'AbortError')
      }
      return remove.apply(this, args)
    }
  })
  await enterLibrary(tab)
  await tab.getByRole('list', { name: '已保存文件' }).getByText(name).click()
  assert.equal(await tab.evaluate(() => window.originalReads), 0)
  const confirm = tab.getByRole('button', { name: '确认删除' })
  await tab.getByRole('button', { name: '删除', exact: true }).click()
  await confirm.click()
  await tab.getByText(/未能删除/).waitFor()
  await tab.getByRole('button', { name: '取消' }).click()
  await verifyDownload(tab, name, bytes)
  assert.equal(await tab.evaluate(() => window.originalReads), 1)
  await tab.getByRole('button', { name: '删除', exact: true }).click()
  await confirm.click()
  await tab.getByText(/还没有文件/).waitFor()
  assert.deepEqual(await records(tab), { keys: [], ids: [], names: [] })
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
