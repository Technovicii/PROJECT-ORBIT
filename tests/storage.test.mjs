import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { Uint8ArrayReader, Uint8ArrayWriter, ZipReader } from '@zip.js/zip.js'
import { enter, profile } from './browserProfile.mjs'

const old = JSON.parse(await readFile(new URL('./legacyV2.fixture.json', import.meta.url), 'utf8'))
const high = Buffer.from('ORBIT_PRIVATE_FIXTURE synthetic repeated line\n'.repeat(700))
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const logicalKeys = ['id', 'name', 'displayName', 'type', 'size', 'importedAt', 'sectionId', 'tags']
const logical = (e) => Object.fromEntries(logicalKeys.map((key) => [key, e[key]]))
const records = (p) => p.evaluate(() => backupQA.rawRecords())
const rows = (p) => p.getByRole('list', { name: '已保存文件' }).locator('button.library-row')
const detail = (p) => p.getByRole('dialog', { name: '文件详情' })
const arr = (b) => [...b]
function noise(n) {
  // Deterministic high-entropy synthetic input; reproducible, no real documents.
  const data = Buffer.alloc(n)
  let state = 70217
  for (let i = 0; i < n; i++) {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    data[i] = state & 255
  }
  return data
}
async function put(p, bytes, name = 'ORBIT_PRIVATE_FIXTURE.txt', type = 'text/plain') {
  return p.evaluate(
    ([bytes, name, type]) => backupQA.service.importFile(new File([Uint8Array.from(bytes)], name, { type })),
    [arr(bytes), name, type],
  )
}
async function logicalRead(p, entry) {
  return p.evaluate(async (entry) => {
    const data = await backupQA.service.readOriginal(entry)
    return { type: data.type, bytes: [...new Uint8Array(await data.arrayBuffer())] }
  }, entry)
}

test('自动编码、收益双阈值、稳定摘要与身份：刷新后取回文件名、类型、标签、逐字节内容', async (t) => {
  const { page } = await profile(t)
  const entropy = noise(high.length)
  const almostRaw = noise(32768)
  almostRaw.fill(0, 0, 2048) // saves >1 KiB but <10%.
  const belowAbsolute = noise(4096)
  belowAbsolute.fill(0, 0, 800) // saves >10% but <1 KiB.
  const cases = [
    [high, 'gzip'],
    [entropy, 'raw'],
    [Buffer.concat([high, Buffer.from('second')]), 'gzip'],
    [Buffer.alloc(4095), 'raw'],
    [Buffer.alloc(4096), 'gzip'],
    [almostRaw, 'raw'],
    [belowAbsolute, 'raw'],
  ]
  const entries = []
  for (const [bytes] of cases) entries.push(await put(page, bytes))
  assert.equal(new Set(entries.map((e) => e.id)).size, cases.length)
  await page.evaluate(
    (id) =>
      backupQA.service.updateMetadata(id, {
        displayName: '离线测试资料',
        sectionId: 'transcripts',
        tags: ['完整性样本'],
      }),
    entries[0].id,
  )
  await enter(page)
  const state = await records(page)
  for (const [i, [bytes, codec]] of cases.entries()) {
    const e = state.entries.find((r) => r.id === entries[i].id),
      r = state.originals.find((r) => r.id === e.id)
    assert.equal(r.format, 'payload-v2')
    assert.deepEqual(
      [r.codec, r.logicalSize, r.storedSize, r.sha256],
      [codec, bytes.length, r.bytes.length, hash(bytes)],
    )
    assert.deepEqual([e.storage.codec, e.storage.storedSize, e.storage.sha256], [codec, r.storedSize, r.sha256])
    if (codec === 'gzip') assert.ok(bytes.length - r.storedSize >= Math.max(1024, Math.ceil(bytes.length * 0.1)))
    assert.deepEqual(await logicalRead(page, e), { type: 'text/plain', bytes: arr(bytes) })
  }
  const e = state.entries.find((e) => e.id === entries[0].id)
  assert.deepEqual(
    [e.name, e.displayName, e.sectionId, e.tags],
    ['ORBIT_PRIVATE_FIXTURE.txt', '离线测试资料', 'transcripts', ['完整性样本']],
  )
  await rows(page).filter({ hasText: e.displayName }).click()
  const dialog = detail(page)
  for (const label of ['原件大小', '载荷大小', '存储方式', '节省载荷', '完整性基准'])
    await dialog.getByText(label, { exact: true }).waitFor()
  assert.match(await dialog.innerText(), /gzip/iu)
  const pending = page.waitForEvent('download')
  await dialog.getByRole('button', { name: '下载原件' }).click()
  const d = await pending
  assert.equal(d.suggestedFilename(), e.name)
  assert.deepEqual(await readFile(await d.path()), high)
})

test('压缩器缺失、抛错及候选解码不一致只回退已验证的 raw，源读取、摘要失败与取消均不写入', async (t) => {
  const { page } = await profile(t)
  const result = await page.evaluate(async () => {
    const { service, rawRecords } = backupQA
    let generation = 0
    const file = () =>
      new File(['ORBIT_PRIVATE_FIXTURE'.repeat(1000) + String(generation)], 'ORBIT_PRIVATE_FIXTURE.txt', { type: 'text/plain' })
    const originalCS = window.CompressionStream,
      originalDS = window.DecompressionStream
    const fallbacks = []
    for (const mode of ['unsupported', 'throws', 'mismatch']) {
      generation++ // separate content; exercise all codec paths, not a prior duplicate
      let exercised = false
      if (mode === 'unsupported') window.CompressionStream = undefined
      if (mode === 'throws')
        window.CompressionStream = class {
          constructor() {
            exercised = true
            throw Error('synthetic')
          }
        }
      if (mode === 'mismatch')
        window.DecompressionStream = class {
          constructor() {
            exercised = true
            return new TransformStream({
              transform() {},
              flush(c) {
                c.enqueue(new Uint8Array(file().size))
              },
            })
          }
        }
      try {
        const e = await service.importFile(file())
        const r = await backupQA.row('originals', e.id)
        const data = await service.readOriginal(e)
        fallbacks.push([
          mode,
          mode === 'unsupported' || exercised,
          r.codec,
          r.sha256,
          (await data.text()) === (await file().text()),
        ])
      } finally {
        window.CompressionStream = originalCS
        window.DecompressionStream = originalDS
      }
    }
    const before = await rawRecords(),
      failures = []
    for (const mode of [
      'read',
      'short-read',
      'hash',
      'verification-hash',
      'cancel-first',
      'cancel-compress',
      'cancel-between-writes-and-commit',
    ]) {
      generation++
      const source = file(),
        controller = new AbortController()
      const digest = SubtleCrypto.prototype.digest
      let exercised = false,
        n = 0,
        rejected = false
      if (mode === 'read' || mode === 'short-read')
        source.arrayBuffer = async () => {
          exercised = true
          if (mode === 'read') throw new DOMException('synthetic', 'NotReadableError')
          return new ArrayBuffer(1)
        }
      if (mode === 'hash' || mode === 'verification-hash')
        SubtleCrypto.prototype.digest = function (...args) {
          if (++n === (mode === 'hash' ? 1 : 2)) {
            exercised = true
            return Promise.reject(Error('synthetic'))
          }
          return digest.apply(this, args)
        }
      if (mode === 'cancel-first') {
        controller.abort()
        exercised = true
      }
      try {
        await service.importFile(source, {
          signal: controller.signal,
          onProgress(phase, done) {
            if (
              (mode === 'cancel-compress' && phase === '无损压缩') ||
              (mode === 'cancel-between-writes-and-commit' && phase === '写入资料' && done === 1)
            ) {
              exercised = true
              controller.abort()
            }
          },
        })
      } catch {
        rejected = true
      } finally {
        SubtleCrypto.prototype.digest = digest
      }
      failures.push({
        mode,
        exercised,
        rejected,
        unchanged: JSON.stringify(await rawRecords()) === JSON.stringify(before),
      })
    }
    return { fallbacks, failures }
  })
  for (const [mode, used, codec, sha, ok] of result.fallbacks)
    assert.deepEqual(
      [used, codec, sha, ok],
      [true, 'raw', hash(Buffer.from('ORBIT_PRIVATE_FIXTURE'.repeat(1000) + String(['unsupported', 'throws', 'mismatch'].indexOf(mode) + 1))), true],
      mode,
    )
  for (const { mode, exercised, rejected, unchanged } of result.failures)
    assert.deepEqual([exercised, rejected, unchanged], [true, true, true], mode)
})

test('读取、实际下载按钮和备份一律拒绝损坏；不交付文件、不删除、也不修复基准', async (t) => {
  const { page } = await profile(t)
  let downloads = 0
  page.on('download', () => downloads++)
  for (const mode of [
    'same-length',
    'wrong-hash',
    'gzip',
    'unknown-codec',
    'unknown-format',
    'one-extra-byte',
    'no-payload',
    'downgrade',
  ]) {
    const e = await put(
      page,
      mode === 'same-length' || mode === 'downgrade' ? Buffer.from('ORBIT_PRIVATE_FIXTURE') : high,
      mode + '.txt',
    )
    await page.evaluate(
      async ({ id, mode }) => {
        const { row, mutateStore } = backupQA
        const r = await row('originals', id),
          e = await row('entries', id)
        switch (mode) {
          case 'same-length':
            r.data = new Blob([new Uint8Array(r.storedSize)])
            break
          case 'wrong-hash':
            r.sha256 = '0'.repeat(64)
            e.storage.sha256 = r.sha256
            break
          case 'gzip':
            r.data = new Blob([new Uint8Array(r.storedSize)])
            break
          case 'unknown-codec':
            r.codec = 'unrecognized'
            break
          case 'unknown-format':
            r.format = 'unrecognized'
            break
          case 'one-extra-byte':
            // Valid small gzip; only the declared logical size changes. No expansion-bomb fixture.
            r.logicalSize--
            e.size = r.logicalSize
            break
          case 'no-payload':
            await mutateStore('originals', 'delete', id)
            return
          case 'downgrade':
            await mutateStore('originals', 'put', { id, format: 'raw-v1', data: r.data })
            return
        }
        await mutateStore('entries', 'put', e)
        await mutateStore('originals', 'put', r)
      },
      { id: e.id, mode },
    )
    await enter(page)
    const before = await records(page),
      updated = before.entries.find((f) => f.id === e.id)
    await assert.rejects(logicalRead(page, updated), undefined, mode)
    await assert.rejects(
      page.evaluate(() => backupQA.service.backupSnapshot()),
      undefined,
      mode,
    )
    await rows(page).filter({ hasText: e.name }).click()
    const d = detail(page)
    await d.getByRole('button', { name: '下载原件' }).click()
    await d.getByRole('alert').waitFor()
    await d.getByRole('button', { name: '关闭详情' }).click()
    await page.getByRole('button', { name: '备份与恢复' }).click()
    const dialog = page.getByRole('dialog', { name: '备份与恢复' })
    await page.evaluate(() => {
      window.showSaveFilePicker = undefined
    })
    await dialog.getByRole('button', { name: '导出备份' }).click()
    await dialog.getByRole('alert').waitFor()
    await dialog.getByRole('button', { name: '关闭', exact: true }).click()
    assert.deepEqual(await records(page), before, mode)
    assert.equal(downloads, 0, mode)
    await page.evaluate(async id => { // raw cleanup of deliberately corrupt synthetic fixture, not application behavior
      await backupQA.mutateStore('entries', 'delete', id)
      await backupQA.mutateStore('originals', 'delete', id)
    }, e.id)
  }
})

async function seedHistorical(page, version = 20) {
  // Loaded only before the app starts. Native versions 10/20 are Dexie schema 1/2.
  // The V2 rows and archive are a golden export of published code at commit 7aa23ae.
  const seed = 'http://127.0.0.1:43217/seed-legacy'
  await page.route(seed, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Old synthetic store</title>' }),
  )
  await page.goto(seed)
  await page.evaluate(
    ({ db: rows, version }) =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open('orbit.library', version)
        req.onupgradeneeded = () => {
          const db = req.result,
            entries = db.createObjectStore('entries', { keyPath: 'id' })
          entries.createIndex('importedAt', 'importedAt')
          db.createObjectStore('originals', { keyPath: 'id' })
          if (version === 20)
            db.createObjectStore('sections', { keyPath: 'id' }).createIndex('nameKey', 'nameKey', { unique: true })
        }
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result,
            tx = db.transaction([...db.objectStoreNames], 'readwrite')
          tx.oncomplete = () => {
            db.close()
            resolve()
          }
          tx.onabort = () => {
            db.close()
            reject(tx.error)
          }
          for (const e of rows.entries) {
            if (version === 10) {
              delete e.displayName
              delete e.tags
              e.sectionId = null
            }
            tx.objectStore('entries').add(e)
          }
          for (const { id, format, bytes, type } of rows.originals)
            tx.objectStore('originals').add({ id, format, data: new Blob([Uint8Array.from(bytes)], { type }) })
          if (version === 20) for (const sec of rows.sections) tx.objectStore('sections').add(sec)
        }
      }),
    { db: old.db, version },
  )
}
test('旧版 V2 原样打开无扫描；混合旧 raw-v1、新 raw/gzip 导出为严格 V1，恢复后字节/元数据/空板块一致', async (t) => {
  const { page } = await profile(t, 1100, false)
  await seedHistorical(page)
  await page.addInitScript(() => {
    window.touchedOriginals = []
    for (const key of ['get', 'getAll', 'openCursor', 'add', 'put', 'delete', 'clear']) {
      const fn = IDBObjectStore.prototype[key]
      IDBObjectStore.prototype[key] = function (...args) {
        if (this.name === 'originals') touchedOriginals.push(key)
        return fn.apply(this, args)
      }
    }
  })
  await enter(page)
  const legacy = old.db.entries[0]
  await rows(page).filter({ hasText: legacy.displayName }).click()
  await detail(page)
    .getByText(/无历史 SHA-256 基准/)
    .waitFor()
  assert.deepEqual(await page.evaluate(() => touchedOriginals), [])
  assert.deepEqual(await records(page), old.db)
  assert.deepEqual(await logicalRead(page, legacy), { type: legacy.type, bytes: old.db.originals[0].bytes })
  assert.deepEqual(await records(page), old.db, 'reading a legacy original must not rewrite it')
  const a = await put(page, high, 'new.txt'),
    b = await put(page, Buffer.from('synthetic raw'), 'small.txt')
  const originals = new Map([
    [legacy.id, Buffer.from(old.db.originals[0].bytes)],
    [a.id, high],
    [b.id, Buffer.from('synthetic raw')],
  ])
  const state = await records(page)
  const wire = Buffer.from(
    await page.evaluate(async () => {
      const snapshot = await backupQA.service.backupSnapshot()
      return [...new Uint8Array(await (await backupQA.encodeBackup(snapshot)).arrayBuffer())]
    }),
  )
  const reader = new ZipReader(new Uint8ArrayReader(wire), { useWebWorkers: false })
  try {
    // Independent ZIP reader and explicit V1 whitelist (not the new application's validator).
    const members = new Map((await reader.getEntries()).map((m) => [m.filename, m]))
    const m = JSON.parse(
      Buffer.from(await members.get('manifest.json').getData(new Uint8ArrayWriter())).toString('utf8'),
    )
    assert.deepEqual(
      Object.keys(m).sort(),
      ['formatVersion', 'appVersion', 'exportedAt', 'sections', 'files'].sort(),
    )
    assert.equal(m.formatVersion, 1)
    assert.deepEqual(
      m.sections,
      old.db.sections.map(({ id, name }) => ({ id, name })),
    )
    assert.deepEqual(
      [...members.keys()].sort(),
      ['manifest.json', ...[...originals.keys()].map((id) => 'files/' + id)].sort(),
    )
    for (const file of m.files) {
      const bytes = originals.get(file.id)
      assert.deepEqual(Object.keys(file).sort(), [...logicalKeys, 'sha256', 'path'].sort())
      assert.deepEqual(logical(file), logical(state.entries.find((e) => e.id === file.id)))
      assert.deepEqual([file.path, file.sha256, file.size], ['files/' + file.id, hash(bytes), bytes.length])
      assert.deepEqual(Buffer.from(await members.get(file.path).getData(new Uint8ArrayWriter())), bytes)
    }
  } finally {
    await reader.close()
  }
  for (const [label, input, wanted] of [
    ['old', Buffer.from(old.archive, 'base64'), old.db],
    ['mixed', wire, state],
  ]) {
    const dest = (await profile(t)).page
    await dest.evaluate(
      async (bytes) =>
        backupQA.service.restoreBackup(await backupQA.decodeBackup(new Blob([Uint8Array.from(bytes)]))),
      arr(input),
    )
    await enter(dest)
    const after = await records(dest)
    assert.deepEqual(after.entries.map(logical), wanted.entries.map(logical), label)
    assert.deepEqual(after.sections, wanted.sections, label)
    for (const e of after.entries) {
      const bytes = originals.get(e.id),
        r = after.originals.find((r) => r.id === e.id)
      assert.deepEqual(
        [r.format, r.sha256, r.codec],
        ['payload-v2', hash(bytes), e.id === a.id ? 'gzip' : 'raw'],
        label,
      )
      assert.deepEqual(await logicalRead(dest, e), { type: e.type, bytes: arr(bytes) }, label)
    }
  }
})

test('V1 升级中止后原数据库仍可读，关闭另一标签页的旧连接后重试成功', async (t) => {
  const { page, tab } = await profile(t, 1100, false)
  await seedHistorical(page, 10)
  // Hold an actual native V1 connection without automatically closing on versionchange.
  await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const r = indexedDB.open('orbit.library', 10)
        r.onsuccess = () => {
          window.oldConnection = r.result
          oldConnection.onversionchange = () => {
            window.upgradeRequested = true
          }
          resolve()
        }
        r.onerror = () => reject(r.error)
      }),
  )
  const next = await tab({ enterApp: false })
  await next.addInitScript(() => {
    const fn = IDBDatabase.prototype.createObjectStore
    IDBDatabase.prototype.createObjectStore = function (...args) {
      const store = fn.apply(this, args)
      if (this.name === 'orbit.library' && args[0] === 'sections') {
        window.abortedUpgrade = true
        IDBDatabase.prototype.createObjectStore = fn // one interrupted upgrade; allow an explicit retry
        store.transaction.abort()
      }
      return store
    }
  })
  await next.goto('http://127.0.0.1:43217/')
  await next.locator('.module-card[data-module="knowledge"]').click()
  await page.waitForFunction(() => window.upgradeRequested === true, null, { polling: 50 })
  await page.evaluate(() => oldConnection.close())
  await next
    .getByRole('alert')
    .filter({ hasText: /无法加载资料库/ })
    .waitFor()
  assert.ok(await next.evaluate(() => window.abortedUpgrade))
  const before = await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const r = indexedDB.open('orbit.library', 10)
        r.onerror = () => reject(r.error)
        r.onsuccess = () => {
          const db = r.result,
            tx = db.transaction(['entries', 'originals']),
            e = tx.objectStore('entries').getAll(),
            o = tx.objectStore('originals').getAll()
          tx.oncomplete = async () => {
            db.close()
            resolve({
              version: db.version,
              stores: [...db.objectStoreNames],
              entries: e.result.map((x) => x.id),
              bytes: [...new Uint8Array(await o.result[0].data.arrayBuffer())],
              format: o.result[0].format,
            })
          }
        }
      }),
  )
  const e = old.db.entries[0],
    bytes = old.db.originals[0].bytes
  assert.deepEqual(before, {
    version: 10,
    stores: ['entries', 'originals'],
    entries: [e.id],
    bytes,
    format: 'raw-v1',
  })
  await next.getByRole('button', { name: '重新加载' }).click()
  await rows(next).filter({ hasText: e.name }).waitFor()
  await next.close()
  await enter(page)
  const state = await records(page)
  assert.deepEqual([state.entries[0].id, state.entries[0].displayName, state.entries[0].tags], [e.id, e.name, []])
  assert.deepEqual(state.originals, old.db.originals)
  assert.deepEqual(await logicalRead(page, state.entries[0]), { type: e.type, bytes })
})

test('批量处理中取消：真实阶段可见，禁止重复触发，已提交项保留、其余可重试', async (t) => {
  const { page } = await profile(t, 375)
  await page.evaluate(() => {
    const f = File.prototype.arrayBuffer
    File.prototype.arrayBuffer = async function () {
      if (this.name === 'pause.txt') {
        File.prototype.arrayBuffer = f
        await new Promise((resolve) => {
          window.unpause = resolve
        })
      }
      return f.call(this)
    }
  })
  const files = ['first.txt', 'pause.txt', 'next.txt'].map((name, i) => ({
    name,
    mimeType: 'text/plain',
    buffer: i === 1 ? high : Buffer.from(name),
  }))
  await page.locator('input[type=file]').setInputFiles(files)
  await page.getByRole('button', { name: /确认导入/ }).click()
  await page.waitForFunction(() => typeof window.unpause === 'function')
  await page
    .getByRole('status')
    .filter({ hasText: /2 \/ 3.*读取原件/ })
    .waitFor()
  assert.ok(await page.getByRole('button', { name: /确认导入/ }).isDisabled())
  const cancel = page.getByRole('button', { name: '取消导入' })
  await cancel.click()
  assert.ok(await cancel.isDisabled())
  await page.evaluate(() => unpause())
  await page
    .getByRole('status')
    .filter({ hasText: /已取消导入.*已保存 1 份资料，2 份未保存.*1 份尚未开始/ })
    .waitFor()
  const interim = await records(page)
  assert.deepEqual(
    interim.entries.map((e) => e.name),
    ['first.txt'],
  )
  assert.deepEqual(
    interim.originals.map((r) => r.id),
    interim.entries.map((e) => e.id),
  )
  assert.equal(await page.getByRole('list', { name: '待导入文件' }).getByRole('listitem').count(), 2)
  // Keep just this real IDB transaction alive briefly so its otherwise very short
  // non-cancellable commit state is observable from the UI. No production hook.
  await page.evaluate(() => {
    const add = IDBObjectStore.prototype.add
    IDBObjectStore.prototype.add = function (...args) {
      const request = add.apply(this, args)
      if (this.name === 'originals') {
        IDBObjectStore.prototype.add = add
        const end = performance.now() + 20000
        const hold = () => {
          if (!window.releaseCommit && performance.now() < end) this.getKey(args[0].id).onsuccess = hold
        }
        hold()
      }
      return request
    }
  })
  await page.getByRole('button', { name: /确认导入|重试导入/ }).click()
  await page
    .getByRole('status')
    .filter({ hasText: /本份提交期间不能取消/ })
    .waitFor()
  assert.ok(await cancel.isDisabled())
  await page.evaluate(() => {
    window.releaseCommit = true
  })
  await page.getByRole('status').filter({ hasText: '已保存 2 份资料' }).waitFor()
  const final = await records(page)
  assert.deepEqual(final.entries.map((e) => e.name).sort(), files.map((x) => x.name).sort())
  assert.ok(final.entries.some((e) => e.id === interim.entries[0].id))
})

test('真实压缩载荷远小于备份限额，仍按 128 MiB 逻辑大小拒绝导出', async (t) => {
  const { page } = await profile(t)
  const info = await page.evaluate(async () => {
    const { service } = backupQA
    const block = new Uint8Array(1024 ** 2)
    const large = (n) => new File(Array(n).fill(block), 'logical-limit.txt', { type: 'text/plain' })
    const a = await service.importFile(large(100)),
      b = await service.importFile(large(29))
    return {
      codecs: [a.storage.codec, b.storage.codec],
      stored: a.storage.storedSize + b.storage.storedSize,
      logical: a.size + b.size,
    }
  })
  assert.deepEqual(info.codecs, ['gzip', 'gzip'])
  assert.equal(info.logical, 129 * 1024 ** 2)
  assert.ok(info.stored < 1024 ** 2)
  await assert.rejects(
    page.evaluate(() => backupQA.service.backupSnapshot()),
    /上限/,
  )
})

test('同页排队的导入可单独取消，另一标签页仍能并行保存；不覆盖同名项', async (t) => {
  const { page, tab } = await profile(t),
    other = await tab()
  await page.evaluate(() => {
    const { service } = backupQA
    const make = () => new File(['ORBIT_PRIVATE_FIXTURE'.repeat(300)], 'same.txt', { type: 'text/plain' })
    const first = make(),
      read = first.arrayBuffer.bind(first)
    first.arrayBuffer = async () => {
      await new Promise((resolve) => {
        window.continueImport = resolve
      })
      return read()
    }
    window.first = service.importFile(first)
    const ctrl = new AbortController()
    window.second = service
      .importFile(make(), {
        signal: ctrl.signal,
        onProgress(phase) {
          if (phase.includes('等待')) {
            window.observedWait = true
            ctrl.abort()
          }
        },
      })
      .then(
        () => false,
        (e) => e.name === 'AbortError',
      )
  })
  await page.waitForFunction(() => window.observedWait && typeof window.continueImport === 'function')
  assert.ok(await page.evaluate(() => window.second))
  const x = await put(other, high, 'same.txt')
  await page.evaluate(() => continueImport())
  const y = await page.evaluate(() => window.first)
  assert.notEqual(x.id, y.id)
  const after = await records(page)
  assert.deepEqual(after.entries.map((e) => e.id).sort(), [x.id, y.id].sort())
  assert.deepEqual(after.originals.map((r) => r.id).sort(), [x.id, y.id].sort())
  assert.deepEqual(await logicalRead(page, x), { type: 'text/plain', bytes: arr(high) })
})

test('预检后的同长度变更及准备中取消均拒绝；另一标签页在准备期间写入后拒绝整库恢复', async (t) => {
  const { page, tab } = await profile(t),
    other = await tab()
  await page.evaluate(async (base64) => {
    window.restoreModel = await backupQA.decodeBackup(
      new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))]),
    )
  }, old.archive)
  const before = await records(page)
  await assert.rejects(
    page.evaluate(() => {
      const { sections, files } = window.restoreModel
      return backupQA.service.restoreBackup({
        sections,
        files: files.map((f) => ({ ...f, data: new Blob([new Uint8Array(f.entry.size)]) })),
      })
    }),
  )
  assert.deepEqual(await records(page), before)
  await assert.rejects(
    page.evaluate(() => {
      const ctrl = new AbortController()
      return backupQA.service.restoreBackup(window.restoreModel, {
        signal: ctrl.signal,
        onProgress(phase) {
          if (phase.includes('准备原件')) {
            window.cancelledPreparation = true
            ctrl.abort()
          }
        },
      })
    }),
  )
  assert.ok(await page.evaluate(() => window.cancelledPreparation))
  assert.deepEqual(await records(page), before)
  await page.evaluate(() => {
    const original = SubtleCrypto.prototype.digest
    SubtleCrypto.prototype.digest = async function (...args) {
      SubtleCrypto.prototype.digest = original
      await new Promise((resolve) => {
        window.continuePrepare = resolve
      })
      return original.apply(this, args)
    }
    window.restoreFinish = backupQA.service.restoreBackup(window.restoreModel).then(
      () => false,
      (e) => e.message,
    )
  })
  await page.waitForFunction(() => typeof window.continuePrepare === 'function')
  await put(other, Buffer.from('keep'), 'keep.txt')
  const kept = await records(other)
  await page.evaluate(() => continuePrepare())
  assert.match(await page.evaluate(() => window.restoreFinish), /空资料库/)
  assert.deepEqual(await records(page), kept)
})

test('8 MiB 离线本地线程：真实进度后可终止且无写入；无法启动时在本机完成同样的校验', async (t) => {
  const { page } = await profile(t)
  const result = await page.evaluate(async () => {
    const { service, rawRecords } = backupQA
    const Native = window.Worker,
      controller = new AbortController()
    const data = new File([new Uint8Array(8 * 1024 ** 2)], 'synthetic-worker.txt', { type: 'text/plain' })
    let starts = 0,
      stops = 0,
      progress = false,
      rejected = false,
      startupAttempts = 0
    const before = await rawRecords()
    try {
      window.Worker = class extends Native {
        constructor(...args) {
          super(...args)
          starts++
        }
        terminate() {
          stops++
          return super.terminate()
        }
      }
      try {
        await service.importFile(data, {
          signal: controller.signal,
          onProgress(phase) {
            if (phase === '读取原件') {
              progress = true
              controller.abort()
            }
          },
        })
      } catch (err) {
        rejected = err.name === 'AbortError'
      }
      const unchanged = JSON.stringify(await rawRecords()) === JSON.stringify(before)
      window.Worker = class {
        constructor() {
          startupAttempts++
          throw new DOMException('Synthetic startup failure')
        }
      }
      const entry = await service.importFile(data)
      const original = await service.readOriginal(entry)
      const bytes = new Uint8Array(await original.arrayBuffer())
      return {
        starts,
        stops,
        progress,
        rejected,
        unchanged,
        startupAttempts,
        codec: entry.storage.codec,
        sha: entry.storage.sha256,
        size: bytes.length,
        intact: bytes.every((b) => b === 0),
      }
    } finally {
      window.Worker = Native
    }
  })
  assert.ok(result.starts > 0 && result.stops === result.starts)
  assert.ok(result.progress && result.rejected && result.unchanged && result.startupAttempts > 0)
  assert.deepEqual(
    [result.codec, result.sha, result.size, result.intact],
    ['gzip', hash(Buffer.alloc(8 * 1024 ** 2)), 8 * 1024 ** 2, true],
  )
})

test('目录校验逐项有效：一条非法板块或资料引用也必须拒绝整份导出，不能返回缺行快照', async (t) => {
  const { page } = await profile(t)
  await page.evaluate(() => backupQA.seed())
  const valid = await records(page)
  for (const [store, row, changes] of [
    ['sections', valid.sections[0], { nameKey: 'not-the-original-key' }],
    ['entries', valid.entries[1], { sectionId: 'f'.repeat(32) }],
    ['entries', valid.entries[1], { tags: [null] }],
  ]) {
    await page.evaluate(
      ([store, row, changes]) => backupQA.mutateStore(store, 'put', { ...row, ...changes }),
      [store, row, changes],
    )
    const before = await records(page)
    await assert.rejects(
      page.evaluate(() => backupQA.service.backupSnapshot()),
      /不完整/,
    )
    assert.deepEqual(await records(page), before)
    await page.evaluate(([store, row]) => backupQA.mutateStore(store, 'put', row), [store, row])
  }
  assert.deepEqual(await records(page), valid)
})
