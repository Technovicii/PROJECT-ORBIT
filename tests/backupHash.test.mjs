import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { build } from 'vite'
import { profile } from './browserProfile.mjs'

test('归档增量 SHA-256：标准向量、分片边界、实际长度与取消', async t => {
  // Build the real implementation; do not duplicate the algorithm in the tests.
  const output = await build({ configFile: false, logLevel: 'error',
    build: { write: false, lib: { entry: resolve('src/library/backupHash.ts'), name: 'archiveHashQA', formats: ['iife'] } } })
  const code = (Array.isArray(output) ? output[0] : output).output.find(item => item.type === 'chunk').code
  const { page } = await profile(t)
  await page.addScriptTag({ content: code })
  const cases = [
    { length: 0, kind: 'sequence' },
    { length: 3, kind: 'abc' },
    ...[55, 56, 63, 64, 65, 65537, 131073, 262145, 1048577, 1000000].map(length => ({ length, kind: 'sequence' })),
    { length: 1000000, kind: 'million-a' },
  ]
  const result = await page.evaluate(async cases => {
    const { BackupHash } = archiveHashQA
    const results = []
    const hex = value => Array.from(new Uint8Array(value), b => b.toString(16).padStart(2, '0')).join('')
    for (const { length, kind } of cases) {
      const bytes = kind === 'abc' ? new Uint8Array([97, 98, 99]) : kind === 'million-a'
        ? new Uint8Array(length).fill(97) : Uint8Array.from({ length }, (_, i) => i % 251)
      const state = new BackupHash(length)
      const sizes = [1, 63, 64, 65536, 131073]
      for (let offset = 0, i = 0; offset < length;) {
        const end = Math.min(length, offset + sizes[i++ % sizes.length])
        await state.update(bytes.subarray(offset, end))
        offset = end
      }
      results.push({ hash: state.finish(), native: hex(await crypto.subtle.digest('SHA-256', bytes)), actual: state.bytes })
    }
    const controller = new AbortController()
    const partiallyRead = new BackupHash(262145, controller.signal)
    await partiallyRead.update(new Uint8Array(65537))
    controller.abort()
    let cancelled = false, short = false, excess = false
    try { await partiallyRead.update(new Uint8Array(196608)) } catch (error) { cancelled = error.name === 'AbortError' }
    try { new BackupHash(1).finish() } catch { short = true }
    try { await new BackupHash(1).update(new Uint8Array(2)) } catch { excess = true }
    return { results, cancelled, short, excess, consumed: partiallyRead.bytes }
  }, cases)
  const known = new Map([
    [0, 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
    [1, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
    [cases.length - 1, 'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0'],
  ])
  for (const [i, { length, kind }] of cases.entries()) {
    const bytes = kind === 'abc' ? Buffer.from('abc') : kind === 'million-a'
      ? Buffer.alloc(length, 97) : Buffer.from(Uint8Array.from({ length }, (_, j) => j % 251))
    const reference = createHash('sha256').update(bytes).digest('hex')
    assert.deepEqual(result.results[i], { hash: reference, native: reference, actual: length })
    if (known.has(i)) assert.equal(reference, known.get(i))
  }
  assert.deepEqual({ cancelled: result.cancelled, short: result.short, excess: result.excess, consumed: result.consumed },
    { cancelled: true, short: true, excess: true, consumed: 65537 })
})
