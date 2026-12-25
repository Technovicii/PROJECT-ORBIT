// Browser-only test entry, bundled in memory; never imported by the application.
import { libraryService as service } from '../src/library/libraryService'
import { encodeBackup, decodeBackup } from '../src/library/backupArchive'
import { readStreamBackup, writeStreamBackup } from '../src/library/streamBackup'

async function seed() {
  const section = await service.createSection('虚构档案组')
  await service.createSection('虚构空板块')
  for (const [name, content, displayName, sectionId, tags] of [
    ['虚构同名.txt', 'example A', '虚构显示名', section.id, ['标签一', '标签二']],
    ['虚构同名.txt', 'example B', '内置板块样本', 'transcripts', ['虚构成绩']],
    ['无归属.md', 'example C', '无归属.md', null, []],
  ]) {
    const entry = await service.importFile(new File([content], name, { type: name.endsWith('.md') ? 'text/markdown' : 'text/plain' }))
    await service.updateMetadata(entry.id, { displayName, sectionId, tags })
  }
}

// Inspect all 3 actual object stores; unlike a successful list query this also reveals orphan rows.
async function rawRecords() {
  const read = req => new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  const db = await read(indexedDB.open('orbit.library'))
  try {
    const tx = db.transaction(['sections', 'entries', 'originals'])
    const [sections, entries, originals] = await Promise.all(
      ['sections', 'entries', 'originals'].map(table => read(tx.objectStore(table).getAll())))
    return { sections, entries, originals: await Promise.all(originals.map(async ({ data, ...meta }) => ({
      ...meta, type: data?.type, bytes: data ? Array.from(new Uint8Array(await data.arrayBuffer())) : null,
    }))) }
  } finally { db.close() }
}

async function mutateStore(store, method, arg) {
  await new Promise((resolve, reject) => {
    const open = indexedDB.open('orbit.library')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction(store, 'readwrite')
      tx.oncomplete = () => { db.close(); resolve() }
      tx.onabort = () => { db.close(); reject(tx.error) }
      tx.objectStore(store)[method](arg)
    }
  })
}

// Read a single physical row, including its immutable Blob, for test-only corruption and baseline inspection.
async function row(store, id) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('orbit.library')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const req = db.transaction(store).objectStore(store).get(id)
      req.onsuccess = () => { db.close(); resolve(req.result) }
      req.onerror = () => { db.close(); reject(req.error) }
    }
  })
}

window.backupQA = { row, service, encodeBackup, decodeBackup, readStreamBackup, writeStreamBackup, seed, rawRecords, mutateStore }
