import assert from 'node:assert/strict'
import test from 'node:test'
import { inspectFile, maxFileMiB, formatSize } from '../src/library/filePolicy.ts'

test('读取名称、大小、类型，兼容大写扩展名及系统缺失的 MIME', () => {
  const file = new File(['abc'], '示例.PDF')
  assert.deepEqual(inspectFile(file), { name: '示例.PDF', size: 3, type: 'application/pdf', error: '' })
  assert.equal(inspectFile(new File(['abc'], 'a.docx')).error, '')
  assert.equal(inspectFile(new File(['abc'], 'a.png', { type: 'image/png' })).error, '')
  assert.equal(formatSize(1024), '1.0 KiB')
})

test('校验空文件、未知类型、伪装扩展名和大小边界', () => {
  for (const file of [
    new File([], 'empty.txt'), new File(['x'], 'a.exe'), new File(['x'], 'a.constructor'),
    new File(['x'], 'a.png', { type: 'application/pdf' }),
  ]) assert.ok(inspectFile(file).error)
  const limit = maxFileMiB * 1024 ** 2
  const sample = { name: 'test.zip', type: 'application/zip', size: limit }
  assert.equal(inspectFile(sample).error, '')
  assert.ok(inspectFile({ ...sample, size: limit + 1 }).error)
})
