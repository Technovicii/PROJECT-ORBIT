import assert from 'node:assert/strict'
import { mkdtempDisposable, readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { duplicatePath, fixture, fixtureId, fixturePath, inconsistentSize, manifest } from './backupFixtures.mjs'

const options = process.env.ORBIT_TEST_BROWSER_PATH
  ? { executablePath: process.env.ORBIT_TEST_BROWSER_PATH } : { channel: 'msedge' }
const origin = 'http://127.0.0.1:43217'
const assets = new Map([['/', 'dist/index.html'], ['/orbit.svg', 'dist/orbit.svg']])
const empty = { entries: [], sections: [], originals: [] }
let browser, helper
before(async () => {
  for (const file of await readdir('dist/assets')) assets.set('/assets/' + file, join('dist/assets', file))
  // Build only the test helper in memory. UI tests still run the production dist.
  const output = await build({ configFile: false, logLevel: 'error', build: {
    write: false, lib: { entry: resolve('tests/backupHarness.mjs'), name: 'orbitBackupTests', formats: ['iife'] },
  } })
  helper = (Array.isArray(output) ? output[0] : output).output.find(item => item.type === 'chunk').code
  browser = await chromium.launch(options)
})
after(async () => { await browser?.close() })

async function profile(t, width = 1100) {
  const context = await browser.newContext({ offline: true, serviceWorkers: 'block', viewport: { width, height: 800 } })
  const unexpected = []
  await context.route('**/*', route => {
    const r = route.request(), u = new URL(r.url())
    const path = u.origin === origin && !u.search && r.method() === 'GET' && assets.get(u.pathname)
    if (path) return route.fulfill({ path })
    unexpected.push(r.method() + ' ' + u.origin + ' ' + r.resourceType())
    return route.abort()
  })
  t.after(async () => { await context.close(); assert.deepEqual(unexpected, [], 'No unapproved network requests') })
  const tab = async () => {
    const page = await context.newPage()
    page.setDefaultTimeout(12000)
    page.on('console', msg => { if (msg.text().includes('虚构同名') || msg.text().includes('example A')) unexpected.push('logged sample') })
    await enter(page)
    return page
  }
  return { context, tab, page: await tab() }
}

async function enter(page) {
  await page.goto(origin)
  await page.locator('.module-card[data-module="knowledge"]').click()
  await page.getByRole('button', { name: '备份与恢复' }).waitFor()
  await page.addScriptTag({ content: helper })
  await page.evaluate(() => backupQA.service.backupSnapshot())
}
async function openDialog(page) {
  await page.getByRole('button', { name: '备份与恢复' }).click()
  return page.getByRole('dialog', { name: '备份与恢复' })
}
const records = page => page.evaluate(() => backupQA.rawRecords())
const button = (dialog, name) => dialog.getByRole('button', { name, exact: true })
const status = (dialog, text) => dialog.getByRole('status').filter({ hasText: text }).waitFor()
const zipInput = d => d.getByLabel('选择备份 ZIP')
const asFile = data => ({ name: 'synthetic.zip', mimeType: 'application/zip', buffer: data })

test('离线下载 → 清除源站数据 → 独立空配置预检、取消、恢复、刷新与逐字节取回', async t => {
  const temp = await mkdtempDisposable(join(tmpdir(), 'orbit-backup-'))
  t.after(() => temp.remove())
  const source = await profile(t), { page } = source
  await page.evaluate(async () => { window.showSaveFilePicker = undefined; await backupQA.seed() })
  const before = await records(page)
  assert.equal(before.entries.length, 3)
  assert.equal(before.sections.length, 2)
  const dialog = await openDialog(page)
  assert.match(await dialog.innerText(), /未加密/)
  assert.match(await dialog.innerText(), /独立物理磁盘/)
  await dialog.getByLabel('备份文件名').fill('虚构离线副本')
  const downloading = page.waitForEvent('download')
  await button(dialog, '导出备份').click()
  const download = await downloading, external = join(temp.path, 'outside-site.zip')
  assert.equal(download.suggestedFilename(), '虚构离线副本.zip')
  await download.saveAs(external)
  assert.equal((await readFile(external)).readUInt32LE(0), 0x04034b50)
  await status(dialog, /已发起下载.*无法确认/)
  // Clear actual origin storage while the external backup is retained by the test.
  // Release all live database connections before clearing browser-managed site storage.
  await page.goto('about:blank')
  const cdp = await source.context.newCDPSession(page)
  await cdp.send('Storage.clearDataForOrigin', { origin, storageTypes: 'all' })
  await source.context.close()
  const target = await profile(t, 375), dest = target.page
  assert.deepEqual(await records(dest), empty)
  await dest.evaluate(() => { navigator.storage.estimate = async () => ({ quota: 16, usage: 15 }) })
  const restore = await openDialog(dest)
  await zipInput(restore).setInputFiles(external)
  await status(restore, /预检通过/)
  assert.match(await restore.innerText(), /3 份/)
  assert.match(await restore.innerText(), /2 个/)
  assert.match(await restore.innerText(), /27 字节/)
  assert.match(await restore.innerText(), /空间估计/)
  assert.match(await restore.innerText(), /大于估算的站点可用空间/)
  await restore.getByRole('heading', { name: '恢复预检摘要' }).and(dest.locator(':focus')).waitFor()
  assert.deepEqual(await records(dest), empty)
  await button(restore, '取消操作').click()
  await status(restore, /已取消/)
  assert.deepEqual(await records(dest), empty)
  await zipInput(restore).setInputFiles(external)
  await button(restore, '确认恢复').click()
  await status(restore, /恢复成功/)
  assert.equal(await button(restore, '取消操作').count(), 0)
  await button(restore, '关闭').click()
  await dest.getByRole('button', { name: '备份与恢复' }).and(dest.locator(':focus')).waitFor()
  await enter(dest)
  assert.deepEqual(await records(dest), before)
  const rows = dest.getByRole('list', { name: '已保存文件' }).getByRole('button')
  await rows.filter({ hasText: '虚构显示名' }).click()
  const retrieved = dest.waitForEvent('download')
  await dest.getByRole('button', { name: '下载原件' }).click()
  const original = await retrieved
  assert.equal(original.suggestedFilename(), '虚构同名.txt')
  assert.deepEqual(await readFile(await original.path()), Buffer.from('example A'))
})

test('另存为：直接用户激活、选择的文件名、成功边界、取消不触发下载和出错清理', async t => {
  const { page } = await profile(t)
  let downloads = 0
  page.on('download', () => { downloads++ })
  await page.evaluate(() => {
    window.pickerCalls = []
    window.saved = {}
    window.showSaveFilePicker = async opts => {
      pickerCalls.push([opts.suggestedName, navigator.userActivation.isActive])
      if (window.mode === 'cancel') throw new DOMException('Cancelled', 'AbortError')
      return { name: '用户另选.zip', createWritable: async () => ({
        write: async blob => { if (window.mode === 'failure') throw new Error('injected I/O failure'); saved.data = blob },
        close: async () => { await new Promise(resolve => { window.finishClose = resolve }); saved.closed = true },
        abort: async () => { saved.aborted = true },
      }) }
    }
  })
  const dialog = await openDialog(page)
  await dialog.getByLabel('备份文件名').fill('suggested.zip')
  await button(dialog, '导出备份').click()
  await page.waitForFunction(() => typeof window.finishClose === 'function')
  assert.ok(await button(dialog, '取消操作').isDisabled())
  assert.doesNotMatch(await dialog.innerText(), /已写入/)
  await page.evaluate(() => finishClose())
  await status(dialog, /已写入.*用户另选.zip/)
  assert.deepEqual(await page.evaluate(async () => ({
    closed: saved.closed, magic: [...new Uint8Array(await saved.data.slice(0, 4).arrayBuffer())],
  })), { closed: true, magic: [80, 75, 3, 4] })
  await page.evaluate(() => { window.mode = 'cancel' })
  await button(dialog, '导出备份').click()
  await status(dialog, /已取消/)
  await page.evaluate(() => { window.mode = 'failure' })
  await button(dialog, '导出备份').click()
  await dialog.getByRole('alert').filter({ hasText: /导出失败/ }).waitFor()
  assert.ok(await page.evaluate(() => saved.aborted))
  assert.deepEqual(await page.evaluate(() => pickerCalls), Array(3).fill(['suggested.zip', true]))
  // The OS picker UI cannot be driven headlessly. Supply a real browser file handle
  // chosen by the test, in addition to the controlled failure/commit simulations above.
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory()
    const directory = await root.getDirectoryHandle('synthetic-directory', { create: true })
    window.selectedHandle = await directory.getFileHandle('chosen.zip', { create: true })
    window.showSaveFilePicker = async () => selectedHandle
  })
  await button(dialog, '导出备份').click()
  await status(dialog, /已写入.*chosen.zip/)
  assert.deepEqual(await page.evaluate(async () => {
    const archive = await selectedHandle.getFile()
    const { files, sections } = await backupQA.decodeBackup(archive)
    return [archive.name, files.length, sections.length]
  }), ['chosen.zip', 0, 0])
  assert.equal(downloads, 0)
})

test('提交前再次检查：另一标签页创建空板块，拒绝覆盖；孤立原件、仅索引及已有完整文件也不算空库', async t => {
  const tabs = await profile(t), page = tabs.page, writer = await tabs.tab()
  const data = await fixture(), dialog = await openDialog(page)
  await zipInput(dialog).setInputFiles(asFile(data))
  await status(dialog, /预检通过/)
  await writer.evaluate(() => backupQA.service.createSection('另一窗口的虚构板块'))
  const before = await records(writer)
  await button(dialog, '确认恢复').click()
  await dialog.getByRole('alert').filter({ hasText: /空资料库/ }).waitFor()
  assert.deepEqual(await records(page), before)
  await zipInput(dialog).setInputFiles(asFile(data))
  await dialog.getByRole('alert').filter({ hasText: /无法恢复.*空资料库/ }).waitFor()
  assert.deepEqual(await records(page), before)
  for (const type of ['originals', 'entries', 'both']) {
    const { page: target } = await profile(t)
    await target.evaluate(async type => {
      const entry = await backupQA.service.importFile(new File(['existing'], 'kept.txt', { type: 'text/plain' }))
      if (type !== 'both') await backupQA.mutateStore(type === 'entries' ? 'originals' : 'entries', 'delete', entry.id)
    }, type)
    const kept = await records(target)
    const targetDialog = await openDialog(target)
    await zipInput(targetDialog).setInputFiles(asFile(data))
    await targetDialog.getByRole('alert').filter({ hasText: /空资料库/ }).waitFor()
    assert.deepEqual(await records(target), kept)
    if (type !== 'both') await assert.rejects(target.evaluate(() => backupQA.service.backupSnapshot()), /不完整/)
  }
})

test('恢复事务中途容量错误、IDB 中断或主动取消：三表全部回滚，可重试，提交后取消不撤销', async t => {
  const { page } = await profile(t)
  const result = await page.evaluate(async () => {
    const { seed, service, encodeBackup, decodeBackup, rawRecords, mutateStore } = backupQA
    await seed()
    const before = await rawRecords()
    const data = await decodeBackup(await encodeBackup(await service.backupSnapshot()))
    for (const file of data.files) await service.remove(file.entry.id)
    for (const section of data.sections) await mutateStore('sections', 'delete', section.id)
    const failures = []
    for (const mode of ['quota', 'idb-abort', 'cancel']) {
      const controller = new AbortController()
      let exercised = false, rejected = false, written = 0
      const add = IDBObjectStore.prototype.add
      IDBObjectStore.prototype.add = function (...args) {
        if (this.name === 'originals' && ++written === 2 && mode !== 'cancel') {
          exercised = true
          if (mode === 'idb-abort') this.transaction.abort()
          else throw new DOMException('synthetic quota failure', 'QuotaExceededError')
        }
        return add.apply(this, args)
      }
      try {
        await service.restoreBackup(data, { signal: controller.signal, onProgress(phase, done) {
          if (mode === 'cancel' && phase === '写入资料' && done === 1) {
            exercised = true; controller.abort()
          }
        } })
      } catch { rejected = true } finally { IDBObjectStore.prototype.add = add }
      failures.push({ exercised, rejected, state: await rawRecords() })
    }
    const late = new AbortController()
    await service.restoreBackup(data, { signal: late.signal })
    late.abort()
    return { before, failures, after: await rawRecords() }
  })
  assert.deepEqual(result.failures, Array(3).fill({ exercised: true, rejected: true, state: empty }))
  assert.deepEqual(result.after, result.before)
})

test('另一窗口在导出过程中移除资料：ZIP 内是完整一致的快照', async t => {
  const tabs = await profile(t), page = tabs.page, writer = await tabs.tab()
  await page.evaluate(() => backupQA.seed())
  const original = await records(page)
  // First file captured inside the actual read transaction; signal the writer without awaiting it
  // inside the transaction, where that would otherwise deadlock the requesting tab.
  const channel = 'orbit-backup-concurrent-test'
  await writer.evaluate(({ channel, entry }) => {
    const pipe = new BroadcastChannel(channel)
    window.writerDone = new Promise((resolve, reject) => {
      pipe.onmessage = () => { pipe.close(); backupQA.service.remove(entry).then(resolve, reject) }
    })
  }, { channel, entry: original.entries[1].id })
  const extracted = await page.evaluate(async channel => {
    const { service, encodeBackup, decodeBackup } = backupQA, pipe = new BroadcastChannel(channel)
    const snapshot = await service.backupSnapshot({ onProgress(phase, done) {
      if (phase === '读取原件' && done === 1) pipe.postMessage('remove')
    } })
    pipe.close()
    const data = await decodeBackup(await encodeBackup(snapshot))
    return { sections: data.sections, entries: data.files.map(f => f.entry),
      bytes: await Promise.all(data.files.map(async f => [...new Uint8Array(await f.data.arrayBuffer())])) }
  }, channel)
  await writer.evaluate(() => writerDone)
  assert.equal((await records(writer)).entries.length, 2)
  assert.deepEqual(extracted.entries, original.entries)
  assert.deepEqual(extracted.bytes, original.originals.map(f => f.bytes))
  assert.deepEqual(extracted.sections, original.sections.map(({ id, name }) => ({ id, name })))
})

test('兼容标准 STORE/DEFLATE；损坏或不合规范的清单与 ZIP 均在写入前被拒绝', async t => {
  const { page } = await profile(t)
  const readZip = (data, commit = false) => page.evaluate(async ([base64, commit]) => {
    const zip = new Blob([Uint8Array.from(atob(base64), c => c.charCodeAt(0))])
    const model = await backupQA.decodeBackup(zip)
    if (commit) await backupQA.service.restoreBackup(model)
    return model.files.map(f => ({ id: f.entry.id, size: f.data.size }))
  }, [data.toString('base64'), commit])
  for (const level of [0, 6]) assert.deepEqual(await readZip(await fixture({ level })), [{ id: fixtureId, size: 17 }])
  const cases = [
    ['unknown-version', m => { m.formatVersion = 2 }],
    ['bad-field-type', m => { m.files[0].tags = 'bad' }],
    ['missing-name', m => { delete m.files[0].name }],
    ['negative-size', m => { m.files[0].size = -1 }],
    ['amount', m => { m.files[0].size++ }],
    ['sha256', m => { m.files[0].sha256 = '0'.repeat(64) }],
    ['duplicate-ID', m => { m.files.push({ ...m.files[0] }) }],
    ['unknown-section', m => { m.files[0].sectionId = 'f'.repeat(32) }],
    ['duplicate-section', m => { m.sections = [{ id: '1'.repeat(32), name: 'a' }, { id: '1'.repeat(32), name: 'b' }] }],
    ['noncanonical-location', m => { m.files[0].path = 'files/fixture.txt' }],
    ['reserved-section', m => { m.sections = [{ id: '1'.repeat(32), name: '未分类' }] }],
    ['oversized-file', m => { m.files[0].size = 100 * 1024 ** 2 + 1 }],
    ['too-many-sections', m => { m.sections = Array.from({ length: 1001 }, (_, i) => ({ id: (4096+i).toString(16).padStart(32,'0'), name: 's'+i })) }],
  ]
  async function reject(data, label) {
    await assert.rejects(readZip(data, true), undefined, label)
    assert.deepEqual(await records(page), empty, label)
  }
  for (const [label, change] of cases) {
    const m = manifest(); change(m); await reject(await fixture({ data: m }), label)
  }
  for (const [label, opts] of [
    ['invalid-json', { manifestText: '{' }],
    ['missing-file', { files: [] }],
    ['altered-same-size', { files: [[fixturePath, Buffer.alloc(17, 42)]] }],
    ['declared-size-vs-output', { level: 6, files: [[fixturePath, Buffer.alloc(1024, 32)]] }],
    ['unexpected-entry', { files: [[fixturePath, 'synthetic fixture'], ['extra.txt', 'x']] }],
    ['relative-path', { files: [['../fixture.txt', 'x']] }],
    ['absolute-path', { files: [['/fixture.txt', 'x']] }],
    ['manifest-cap', { manifestText: JSON.stringify(manifest()) + ' '.repeat(2 * 1024 ** 2), level: 6 }],
  ]) await reject(await fixture(opts), label)
  const alias = 'files/' + 'f'.repeat(32)
  await reject(duplicatePath(await fixture({ files: [[fixturePath, 'synthetic fixture'], [alias, 'unused']] }), alias, fixturePath), 'duplicate ZIP path')
  await reject(await inconsistentSize(), 'actual stream exceeds both declared lengths')
  const valid = await fixture()
  await reject(valid.subarray(0, valid.length - 12), 'truncated ZIP')
})

test('容量边界：100 MiB 单文件、128 MiB 多文件备份真实往返；单文件、总量和归档超限拒绝', async t => {
  const { page } = await profile(t)
  const result = await page.evaluate(async () => {
    const MiB = 1024 ** 2, block = new Uint8Array(MiB), progress = new Set()
    const file = (n, count, extra = false) => {
      const parts = Array(count).fill(block)
      if (extra) parts.push(new Uint8Array(1))
      const data = new Blob(parts, { type: 'text/plain' })
      return { entry: { id: n.toString(16).padStart(32,'0'), name: 'synthetic.txt', displayName: '大小边界',
        size: data.size, type: data.type, importedAt: 1700000000000, sectionId: null, tags: [] }, data }
    }
    const empty = { sections: [], files: [] }
    const snapshot = { sections: [], files: [file(1, 100), file(2, 28)] }
    const opts = { onProgress: (phase, done, total) => { if (done >= 0 && done <= total) progress.add(phase) } }
    const { encodeBackup, decodeBackup } = backupQA
    const result = await decodeBackup(await encodeBackup(snapshot, opts), opts)
    const sizes = result.files.map(f => f.data.size)
    const reject = async action => { try { await action(); return false } catch { return true } }
    const failures = [
      await reject(() => encodeBackup({ ...empty, files: [file(1, 100, true)] })),
      await reject(() => encodeBackup({ ...empty, files: [file(1, 100), file(2, 28, true)] })),
      await reject(() => decodeBackup(new Blob([file(1, 135, true).data]))),
      await reject(() => encodeBackup({ ...empty, files: Array.from({ length: 1001 }, (_, i) => file(i, 0, true)) })),
    ]
    return { sizes, failures, progress: [...progress] }
  })
  assert.deepEqual(result.sizes, [100 * 2 ** 20, 28 * 2 ** 20])
  assert.deepEqual(result.failures, [true, true, true, true])
  assert.ok(result.progress.length >= 2)
})
