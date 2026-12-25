import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { before, test } from 'node:test'
import { build } from 'vite'

let stats
before(async () => {
  const buildResult = await build({ configFile: false, logLevel: 'error', build: {
    write: false, lib: { entry: resolve('src/library/storageStats.ts'), formats: ['es'] },
    rollupOptions: { output: { minifyInternalExports: false } },
  } })
  const chunk = (Array.isArray(buildResult) ? buildResult[0] : buildResult).output.find(x => x.type === 'chunk')
  stats = await import('data:text/javascript;base64,' + Buffer.from(chunk.code).toString('base64'))
})

const M = 1024 ** 2, hash = 'a'.repeat(64)
const entry = (id, size, storage) => ({
  id, name: 'example.txt', displayName: 'example.txt', size, type: 'text/plain',
  tags: [], sectionId: null, importedAt: 1, ...(storage === undefined ? {} : { storage }),
})
const raw = (n, sha256 = hash) => ({ codec: 'raw', storedSize: n, sha256 })

test('容量口径随跳过、回收、恢复、永久删除：分母加权，未知与零值分开', () => {
  const a = entry('a', 10 * M, { codec: 'gzip', storedSize: 4 * M, sha256: hash })
  const b = entry('b', 6 * M, raw(6 * M))
  function totals(rows) {
    const s = stats.summarizeStorage(rows)
    return [s.activeOriginalBytes/M, s.activeStoredBytes/M, s.savedBytes/M, s.savedPercent, s.trashStoredBytes/M, s.totalStoredBytes/M]
  }
  assert.deepEqual(totals([a,b]), [16,10,6,37.5,0,10])
  assert.deepEqual(totals([a,b]), [16,10,6,37.5,0,10]) // skipped import creates no new catalog row
  assert.deepEqual(totals([a,{...b, deletedAt: 2}]), [10,4,6,60,6,10])
  assert.deepEqual(totals([a,b]), [16,10,6,37.5,0,10])
  assert.deepEqual(totals([a]), [10,4,6,60,0,4])
  assert.deepEqual(totals([]), [0,0,0,null,0,0])
  assert.deepEqual(totals([entry('zero',0,raw(0))]), [0,0,0,null,0,0])
  assert.deepEqual(totals([b]), [6,6,0,0,0,6])
})

test('统计仅凭元数据：旧版估算、损坏排除、历史重复分别计费、互斥分布与载荷排序', () => {
  const old = entry('old', 7), oldWithFingerprint = { ...entry('known-old', 6), fingerprint: hash }
  const active = entry('active', 6, raw(6)), inactive = { ...entry('bin', 6, raw(6)), deletedAt: 9 }
  const unknown = { ...entry('unknown', 5, raw(5)), name: 'extra.qqq', type: 'unknown' }
  const bad = [
    entry('negative', -1), entry('nan', NaN), entry('infinite', Infinity),
    entry('unknown-codec', 9, { ...raw(9), codec: 'mystery' }),
    entry('missing-hash', 3, { codec: 'raw', storedSize: 3 }), entry('raw-mismatch', 7, raw(6)),
    entry('zero-stored', 8, { codec: 'gzip', storedSize: 0, sha256: hash }),
    entry('bad-stored', 8, raw(-1)), entry('fraction', 2.8), entry('too-large', 3, raw(4)),
    { ...entry('damaged-legacy', 5), fingerprint: 'bad' },
    { ...entry('missing-modern-summary', 6), payloadRevision: 'current' },
    entry('beyond-import-limit', 101 * M),
  ]
  const s = stats.summarizeStorage([old,oldWithFingerprint,active,inactive,unknown,...bad])
  assert.equal(s.unverifiedCount, bad.length)
  assert.equal(s.activeCount, 4 + bad.length)
  assert.equal(s.trashCount, 1)
  assert.equal(s.estimatedCount, 2)
  assert.equal(s.unfingerprintedCount, 1)
  assert.equal(s.activeOriginalBytes, 24)
  assert.equal(s.activeStoredBytes, 24)
  assert.equal(s.trashStoredBytes, 6)
  assert.equal(s.totalStoredBytes, 30)
  assert.deepEqual(s.duplicateGroups.map(g => g.map(e => e.id)), [['known-old','active','bin']])
  assert.equal(stats.measureEntry({ ...old, deletedAt: 8_640_000_000_000_001 }), null)
  assert.deepEqual(s.types, [{label:'文本与代码',bytes:19},{label:'其他',bytes:5}])
  assert.deepEqual(s.largest.map(x => x.storedBytes), [7,6,6,5])
  assert.deepEqual([0,1024,M,1024*M,-1].map(stats.formatStorageBytes), ['0 B','1.0 KiB','1.0 MiB','1.0 GiB','—'])
})

test('站点配额来自同一采样；失败、超配、阈值及时间，不混入资料库记录', async () => {
  const read = (usage, quota) => stats.sampleQuota(async () => ({ usage, quota }), () => 42)
  assert.deepEqual(await read(20*M,100*M), {
    usage:20*M, quota:100*M, remaining:80*M, percent:20, sampledAt:42, level:'normal',
  })
  for (const [usage, quota] of [[undefined,50],[20,undefined],[1,0],[-1,100],[10,NaN]]) {
    assert.equal(await read(usage,quota), null)
  }
  assert.equal(await stats.sampleQuota(async () => { throw Error('estimate unavailable') }), null)
  assert.equal((await read(80,100)).level, 'warning')
  assert.equal((await read(95,100)).level, 'critical')
  assert.equal((await read(110,100)).remaining, 0)
})
