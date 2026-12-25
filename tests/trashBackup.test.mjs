// Synthetic local profiles only. These cases protect upgrade, snapshot and historical-ID boundaries.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { enter, profile } from './browserProfile.mjs'

async function openProfile(t) {
  const { page, tab } = await profile(t, 1100, false)
  // Independent profiles can share a CPU-constrained Chromium host with the full acceptance run.
  const open = async page => { page.setDefaultTimeout(45000); await enter(page); return page }
  await open(page)
  return { page, tab: async () => open(await tab({ enterApp: false })) }
}

test('整库一一对应，导出上限只按在库计；超千份回收站不挤占备份名额', async t => {
  const { page } = await openProfile(t)
  const result = await page.evaluate(async () => {
    const { service, row, mutateStore } = backupQA
    const active = await service.importFile(new File(['live'], '合成样本.txt', { type: 'text/plain' }))
    const excluded = 1001, tiny = new Blob(['T'], { type: 'text/plain' })
    await new Promise((resolve, reject) => {
      const open = indexedDB.open('orbit.library')
      open.onerror = () => reject(open.error)
      open.onsuccess = () => {
        const db = open.result, tx = db.transaction(['entries', 'originals'], 'readwrite')
        tx.oncomplete = () => { db.close(); resolve() }
        tx.onabort = () => { db.close(); reject(tx.error) }
        for (let i = 0; i < excluded; i++) {
          const id = i.toString(16).padStart(32, '0')
          tx.objectStore('entries').add({ id, name: '归档.txt', displayName: '归档', type: tiny.type,
            size: 1, importedAt: 0, sectionId: null, tags: [], deletedAt: 1, trashRevision: 'synthetic' })
          tx.objectStore('originals').add({ id, format: 'raw-v1', data: tiny })
        }
      }
    })
    const v1 = await service.backupSnapshot(), v2 = await service.streamingBackupSnapshot()
    const target = '0'.repeat(32), prev = await row('originals', target)
    await mutateStore('originals', 'delete', target)
    await mutateStore('originals', 'add', { ...prev, id: 'f'.repeat(32) })
    // Same total count, but a missing *trashed* original and a different orphan.
    let v1Blocked = false, v2Blocked = false
    try { await service.backupSnapshot() } catch (e) { v1Blocked = /不完整/.test(e.message) }
    try { await service.streamingBackupSnapshot() } catch (e) { v2Blocked = /不完整/.test(e.message) }
    return [v1.files.length, v1.files[0].entry.id === active.id, v2.files.length, v2.logicalBytes, v2.storedBytes,
      v2.excludedTrash, v1Blocked, v2Blocked]
  })
  assert.deepEqual(result, [1, true, 1, 4, 4, { count: 1001, storedBytes: 1001 }, true, true])
})

test('历史同内容不同身份以及与新视图重名的旧板块，经 V1/V2 备份后保真恢复', async t => {
  const source = (await openProfile(t)).page
  const v1 = await source.evaluate(async () => {
    const { service, encodeBackup } = backupQA
    const sections = [{ id: 'a'.repeat(32), name: '回收站' }, { id: 'b'.repeat(32), name: '存储管理' }]
    const data = new Blob(['identical'], { type: 'text/plain' })
    const files = ['1', '2', '3'].map((n, i) => ({ entry: { id: n.repeat(32), name: '合成.txt',
      displayName: '历史 ' + n, size: data.size, type: data.type, importedAt: i, sectionId: sections[i % 2].id, tags: [n] }, data }))
    await service.restoreBackup({ files, sections })
    await service.moveToTrash(files[2].entry.id)
    const snapshot = await service.backupSnapshot()
    return Array.from(new Uint8Array(await (await encodeBackup(snapshot)).arrayBuffer()))
  })
  // Exercise the product's ordinary V2 export button, not a fixture writer.
  await source.evaluate(() => { window.showSaveFilePicker = undefined })
  await source.getByRole('button', { name: '备份与恢复' }).click()
  const download = source.waitForEvent('download')
  await source.getByRole('button', { name: '导出备份', exact: true }).click()
  const stream = await (await download).createReadStream()
  const chunks = []
  for await (const chunk of stream) chunks.push(chunk)
  const v2 = [...Buffer.concat(chunks)]
  for (const [version, wire] of [[1, v1], [2, v2]]) {
    const dest = (await openProfile(t)).page
    const state = await dest.evaluate(async ({ version, wire }) => {
      const { service, readStreamBackup, decodeBackup, rawRecords } = backupQA, data = new Blob([Uint8Array.from(wire)])
      if (version === 1) await service.restoreBackup(await decodeBackup(data))
      else {
        const stage = await service.beginStagedRestore()
        try {
          const info = await readStreamBackup(data, file => stage.add(file))
          if (info.formatVersion !== 2) throw Error('wrong backup version')
          await stage.commit(info)
        } finally { await stage.dispose() }
      }
      const state = await rawRecords()
      return { names: state.sections.map(s => s.name), items: await Promise.all(state.entries.map(async e => ({
        id: e.id, name: e.displayName, section: e.sectionId, tags: e.tags, importedAt: e.importedAt,
        live: e.deletedAt === undefined, text: await (await service.readOriginal(e)).text(),
      }))), payloads: state.originals.length }
    }, { version, wire })
    assert.deepEqual(state, { names: ['回收站', '存储管理'], items: ['1', '2'].map((n, i) => ({
      id: n.repeat(32), name: '历史 ' + n, section: ['a', 'b'][i].repeat(32), tags: [n],
      importedAt: i, live: true, text: 'identical',
    })), payloads: 2 })
  }
})

test('同毫秒恢复并重新移入后，旧删除令牌无效；清空范围变化或事务中断不删除任何一份', async t => {
  const { page, tab } = await openProfile(t), peer = await tab()
  const first = await page.evaluate(async () => {
    const { service } = backupQA
    const a = await service.importFile(new File(['a'], 'A.txt'))
    const originalNow = Date.now
    Date.now = () => 42
    try { return await service.moveToTrash(a.id) } finally { Date.now = originalNow }
  })
  const fresh = await peer.evaluate(async first => {
    const { service } = backupQA
    await service.restoreFromTrash([first])
    const originalNow = Date.now
    Date.now = () => 42
    try { return await service.moveToTrash(first.id) } finally { Date.now = originalNow }
  }, first)
  assert.equal(fresh.deletedAt, first.deletedAt)
  assert.notEqual(fresh.trashRevision, first.trashRevision)
  await assert.rejects(page.evaluate(t => backupQA.service.purgeTrash([t], 'selected'), first), /状态已变化/)
  const second = await peer.evaluate(async () => {
    const { service } = backupQA
    return service.moveToTrash((await service.importFile(new File(['b'], 'B.txt'))).id)
  })
  const before = await page.evaluate(() => backupQA.rawRecords())
  await assert.rejects(page.evaluate(t => backupQA.service.purgeTrash([t], 'all'), fresh), /集合已变化/)
  const aborted = await page.evaluate(async tokens => {
    const orig = IDBObjectStore.prototype.delete
    let injected = false
    IDBObjectStore.prototype.delete = function (...args) {
      if (this.name === 'originals' && !injected) { injected = true; this.transaction.abort() }
      return orig.apply(this, args)
    }
    let failed = false
    try { await backupQA.service.purgeTrash(tokens, 'all') } catch { failed = true }
    finally { IDBObjectStore.prototype.delete = orig }
    return { injected, failed }
  }, [fresh, second])
  assert.deepEqual(aborted, { injected: true, failed: true })
  assert.deepEqual(await page.evaluate(() => backupQA.rawRecords()), before)
  assert.equal(await page.evaluate(tokens => backupQA.service.purgeTrash(tokens, 'all'), [fresh, second]), 2)
  assert.deepEqual(await page.evaluate(() => backupQA.rawRecords()), { entries: [], originals: [], sections: [] })
})
