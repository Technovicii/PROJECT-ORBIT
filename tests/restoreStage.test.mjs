import assert from 'node:assert/strict'
import { test } from 'node:test'
import { profile } from './browserProfile.mjs'

const raw = page => page.evaluate(() => backupQA.rawRecords())
const empty = { sections: [], entries: [], originals: [] }
async function install(page) {
  await page.evaluate(() => {
    window.fixture = async (id, text, tags = []) => {
      const data = new Blob([text], { type: 'text/plain' })
      const hash = await crypto.subtle.digest('SHA-256', await data.arrayBuffer())
      const sha256 = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('')
      return { entry: { id: id.repeat(32), name: 's.txt', displayName: 's.txt', type: data.type,
        size: data.size, importedAt: 0, sectionId: null, tags }, data, sha256 }
    }
    window.stageCount = async () => {
      const req = indexedDB.open('orbit.library.restore-stage')
      const db = await new Promise((ok, no) => { req.onsuccess = () => ok(req.result); req.onerror = () => no(req.error) })
      try {
        const count = db.transaction('files').objectStore('files').count()
        return await new Promise((ok, no) => { count.onsuccess = () => ok(count.result); count.onerror = () => no(count.error) })
      } finally { db.close() }
    }
  })
}

test('只固定同一事务的载荷句柄：撤销主库记录后旧快照的元数据和原件仍逐件可取', async t => {
  const { page } = await profile(t)
  const result = await page.evaluate(async () => {
    const { service } = backupQA
    const first = await service.importFile(new File(['abc'.repeat(4096)], 's.txt', { type: 'text/plain' }))
    const second = await service.importFile(new File(['b'], 's.txt', { type: 'text/plain' }))
    await service.updateMetadata(first.id, { displayName: '快照名称', sectionId: 'awards', tags: ['原标签'] })
    const readBlob = Blob.prototype.arrayBuffer
    let byteReads = 0, snap
    Blob.prototype.arrayBuffer = function () { byteReads++; throw Error('capture must not read expanded bytes') }
    try { snap = await service.streamingBackupSnapshot() } finally { Blob.prototype.arrayBuffer = readBlob }
    await service.updateMetadata(first.id, { displayName: '并发更新', sectionId: null, tags: [] })
    await service.purgeTrash([await service.moveToTrash(first.id), await service.moveToTrash(second.id)], 'selected')
    const files = []
    for (const f of snap.files) files.push([f.entry, await (await f.read()).text()])
    const gzip = files.find(([e]) => e.id === first.id), raw = files.find(([e]) => e.id === second.id)
    return { byteReads, logical: snap.logicalBytes, stored: snap.storedBytes, sum: snap.files.reduce((n,f) => n+f.storedSize, 0),
      exact: gzip[1] === 'abc'.repeat(4096) && raw[1] === 'b', name: gzip[0].displayName, tags: gzip[0].tags }
  })
  assert.deepEqual(result, { byteReads: 0, logical: 12289, stored: result.sum, sum: result.sum,
    exact: true, name: '快照名称', tags: ['原标签'] })
  assert.ok(result.stored < result.logical)
  assert.deepEqual(await raw(page), empty)
})

test('跨页暂存不对资料库可见；另一页不可清理或接管；异常关页后可清理并重新恢复', async t => {
  const one = await profile(t)
  await install(one.page)
  await one.page.evaluate(async () => {
    window.active = await backupQA.service.beginStagedRestore()
    await active.add(await fixture('1', 'abandoned'))
  })
  const other = await one.tab()
  await install(other)
  await other.evaluate(() => backupQA.service.cleanupRestoreStage())
  assert.equal(await other.evaluate(() => stageCount()), 1)
  assert.deepEqual(await raw(other), empty)
  await assert.rejects(other.evaluate(() => backupQA.service.beginStagedRestore()), /另一个页面/)
  await one.page.close() // leave stage without any app cleanup. Browser releases its Web Lock.
  // Chromium can retain the old renderer's lock briefly after close() resolves. The background
  // startup sweep already waiting on that lock must clear abandoned data without a new restore.
  // An async waitForFunction predicate returns a truthy Promise even when its
  // eventual value is false; an empty 'held' list can also have queued sweeps.
  // Join the FIFO behind existing work. This probe only observes, never clears
  // records. A stuck renderer, a leaked lock or an uncleared row must fail.
  const settled = await other.evaluate(() => {
    const name = 'orbit.library.restore-stage'
    return navigator.locks.request(name, { mode: 'exclusive', signal: AbortSignal.timeout(15_000) }, async lock => {
      const [rows, locks] = await Promise.all([stageCount(), navigator.locks.query()])
      return { rows, mode: lock.mode, held: locks.held.filter(l => l.name === name).length,
        queued: locks.pending.filter(l => l.name === name).length }
    })
  })
  assert.deepEqual(settled, { rows: 0, mode: 'exclusive', held: 1, queued: 0 })
  const real = await other.evaluate(async () => {
    const { service } = backupQA, s = await service.beginStagedRestore()
    const f = await fixture('2', 'restored logical data '.repeat(500), ['恢复字节'])
    await s.add(f)
    const sizes = [f.entry.size, s.storedBytes]
    await s.commit({ sections: [], count: 1, logicalBytes: f.entry.size })
    await s.dispose()
    await s.dispose() // idempotent even after the final commit
    await service.cleanupRestoreStage()
    return { sizes, exact: await (await service.readOriginal(f.entry)).text() === await f.data.text(), stages: await stageCount() }
  })
  assert.ok(real.sizes[1] < real.sizes[0])
  assert.deepEqual([real.exact, real.stages], [true, 0])
  await other.getByRole('list', { name: '已保存文件' }).locator('button.library-row').filter({ hasText: 's.txt' }).waitFor()
})

test('后续原件摘要错误使整个已暂存前缀不可发布；取消和并发写入都不产生部分主库', async t => {
  const { page, tab } = await profile(t)
  await install(page)
  const other = await tab()
  const results = await page.evaluate(async () => {
    const { service } = backupQA, s = await service.beginStagedRestore()
    const a = await fixture('3', 'prefix'), b = await fixture('4', 'bad-checksum')
    await s.add(a)
    let rejected, prefixRejected
    try { await s.add({ ...b, sha256: '0'.repeat(64) }) } catch { rejected = true }
    try { await s.commit({ sections: [], count: 1, logicalBytes: a.entry.size }) } catch { prefixRejected = true }
    await s.dispose()
    const cancelled = await service.beginStagedRestore()
    await cancelled.add(a)
    const cc = new AbortController()
    let abortName
    try { await cancelled.commit({ sections: [], count: 1, logicalBytes: a.entry.size }, { signal: cc.signal,
      onProgress(phase, n) { if (phase === '写入资料' && n === 1) cc.abort() } }) } catch (e) { abortName = e.name }
    await cancelled.dispose()
    return { rejected, prefixRejected, abortName, stages: await stageCount() }
  })
  assert.deepEqual(results, { rejected: true, prefixRejected: true, abortName: 'AbortError', stages: 0 })
  assert.deepEqual(await raw(page), empty)
  await page.evaluate(async () => { window.race = await backupQA.service.beginStagedRestore(); await race.add(await fixture('5', 'race')) })
  await other.evaluate(() => backupQA.service.createSection('另一页的板块'))
  const before = await raw(other)
  await assert.rejects(page.evaluate(() => race.commit({ sections: [], count: 1, logicalBytes: 4 })), /仅支持恢复到空资料库/)
  await page.evaluate(() => race.dispose())
  assert.deepEqual(await raw(page), before)
  assert.equal(await page.evaluate(() => stageCount()), 0)
})
