import assert from 'node:assert/strict'
import test from 'node:test'
import { appendSubtaskBatch, batchWasEdited, moveSubtaskById, previewSubtaskBatch, removeSubtaskBatch } from '../src/tasks/subtaskBatch.ts'
import { instantiateSubtasks, reconcileSubtasks, subtaskProgress } from '../src/tasks/subtaskModel.ts'

const row = (id, title = id) => ({ id, title })
const ids = rows => rows.map(item => item.id)
const serial = () => { let n = 0; return () => 'batch-' + ++n }

test('预览保留物理行号：混合换行、中文/emoji、Markdown，不写 ID 或导入完成状态', () => {
  const text = ' \t\r\n  - [x] 绘图  \r\n•　查资料\n\n1. 交稿\r2) 📘\r\n+ [ ] 收工'
  const preview = previewSubtaskBatch(text, true, [])
  const expected = ['绘图', '查资料', '交稿', '📘', '收工']
  assert.deepEqual(preview.entries, expected.map((title, i) =>
    ({ line: [2,3,5,6,7][i], title, duplicate: false })))
  assert.deepEqual([preview.valid, preview.remaining, preview.total], [true,100,5])
  const batch = appendSubtaskBatch([], preview, serial())
  assert.deepEqual(batch.rows.map(r => r.title), expected)
  assert.equal(new Set(ids(batch.rows)).size, 5)
  assert.deepEqual(instantiateSubtasks(batch.rows).map(r => r.completedAt), expected.map(() => null))
  assert.notEqual(batch.rows[0], batch.receipt[0])
})

test('只剥离明确分隔的行首前缀，关闭开关保留全文，空行不算项目', () => {
  const literals = ['3.14','2026-12-25','C++','-2 kg','1.2.3','标题 • 末尾','•正文','[x]正文','-标题','-']
  assert.deepEqual(previewSubtaskBatch(literals.join('\n'), true, []).entries.map(x => x.title), literals)
  const text = ' \t\n- [x] 图\n•　文\n1. 字\n   '
  assert.deepEqual(previewSubtaskBatch(text, false, []).entries.map(x => x.title), ['- [x] 图','•　文','1. 字'])
  for (const raw of ['', '  \t\r\n\r\n　']) {
    const preview = previewSubtaskBatch(raw, true, [])
    assert.deepEqual(preview.entries, []); assert.equal(preview.valid, false)
  }
  const empty = previewSubtaskBatch('- \n\n•　\r\n1. \n- [x] \n* [ ]', true, [])
  assert.equal(empty.valid, false)
  assert.deepEqual(empty.entries.map(x => [x.line, x.title, !!x.error]), [1,3,4,5,6].map(n => [n,'',true]))
})

test('共享 200 Unicode 码点校验：报告原行的原因、保留长标题；无效批次不生成任何 ID', () => {
  const max = '🪐'.repeat(200), over = max + '字'
  assert.equal(previewSubtaskBatch(max, true, []).valid, true)
  const preview = previewSubtaskBatch('短\n　\r\n' + over + '\n' + max, true, [])
  assert.deepEqual(preview.entries.map(x => x.line), [1,3,4])
  assert.equal(preview.entries[1].title, over); assert.match(preview.entries[1].error, /200/)
  assert.equal(preview.valid, false)
  assert.equal(appendSubtaskBatch([], preview, () => assert.fail('校验失败不得生成 ID')), null)
})

test('容量包含未保存的标题和清空待修正的旧条目，排除新空占位；98+2 可加入、98+3 整批拒绝', () => {
  const saved = Array.from({ length: 97 }, (_, i) => row(String(i)))
  const rows = [...saved.slice(0,-1), row('96',''), row('空','　'), row('尚未保存','草稿')]
  const within = previewSubtaskBatch('A\nB', true, rows, saved)
  assert.deepEqual([within.valid,within.remaining,within.total], [true,2,100])
  const batch = appendSubtaskBatch(rows, within, serial())
  assert.deepEqual(batch.rows.slice(-2).map(r => r.title), ['A','B'])
  assert.deepEqual(batch.rows.slice(0, rows.length), rows)
  const above = previewSubtaskBatch('A\r\n\r\nB\rC', true, rows, saved)
  assert.deepEqual([above.valid,above.remaining,above.total], [false,2,101])
  assert.equal(above.entries[2].line, 4); assert.match(above.entries[2].error, /剩余名额 2/)
  assert.equal(appendSubtaskBatch(rows, above, () => assert.fail('超额不得部分加入')), null)
})

test('同名在当前草稿或批次内均提示、不去重；ID 冲突原子拒绝', () => {
  const rows = [row('keep',' 同名 ')]
  const preview = previewSubtaskBatch('同名\n同批\n唯一\n同批', true, rows)
  assert.deepEqual(preview.entries.map(x => x.duplicate), [true,true,false,true])
  const added = appendSubtaskBatch(rows, preview, serial())
  assert.equal(added.rows.length, 5)
  assert.equal(added.rows[0], rows[0])
  for (const id of ['', ' 错误', 'keep', '同一个', 'x'.repeat(129)]) {
    assert.equal(appendSubtaskBatch(rows, preview, () => id), null)
    assert.deepEqual(rows, [row('keep',' 同名 ')])
  }
})

test('纯 ID 移动保留对象身份与完成状态；首尾、远近、相邻原地和失效锚点均安全', () => {
  const original = Object.freeze(['a','b','c','d'].map((id, i) =>
    Object.freeze({ id, title: '同名', completedAt: i === 1 ? 1234 : null })))
  for (const from of ids(original)) for (const anchor of ids(original)) for (const side of ['before','after']) {
    const reordered = moveSubtaskById(original, from, anchor, side)
    const expected = original.filter(r => r.id !== from)
    const anchorIndex = expected.findIndex(r => r.id === anchor)
    if (anchorIndex >= 0) expected.splice(anchorIndex + Number(side === 'after'), 0, original.find(r => r.id === from))
    assert.deepEqual(ids(reordered), ids(from === anchor ? original : expected))
    assert.ok(reordered.every(r => original.includes(r)))
    assert.deepEqual(subtaskProgress(reordered), { completed: 1, total: 4 })
  }
  for (const [from,to] of [['b','gone'], ['gone','b']]) {
    assert.deepEqual(moveSubtaskById(original, from, to, 'before'), original)
  }
  const reordered = moveSubtaskById(original, 'b','a','before')
  const saved = reconcileSubtasks(original,reordered)
  assert.deepEqual(saved[0], original[1])
  assert.deepEqual(ids(original), ['a','b','c','d'])
})

test('撤销只按新 ID 移除，调序不提示，改标题/勾选/移除需确认，不动其他行或其变更', () => {
  const initial = [row('prior','同名'),row('old','原计划')]
  const { rows, receipt } = appendSubtaskBatch(initial, previewSubtaskBatch('同名\n同名',true,initial), serial())
  rows.push(row('later','另加'))
  const moved = moveSubtaskById(rows, 'batch-2', 'prior', 'before')
  const changed = moved.map(x => x.id === 'old' ? {...x, title:'新计划'} : x)
  assert.equal(batchWasEdited(changed,receipt), false)
  const edited = changed.map(x => x.id === 'batch-1' ? {...x, title:'后来改了'} : x)
  assert.equal(batchWasEdited(edited,receipt), true)
  assert.equal(batchWasEdited(changed.filter(r => r.id !== 'batch-2'),receipt), true)
  assert.equal(batchWasEdited(changed.map(x => x.id === 'batch-2' ? {...x, completedAt:0} : x),receipt), true)
  const after = removeSubtaskBatch(edited, receipt)
  assert.deepEqual(after,[initial[0],row('old','新计划'),row('later','另加')])
  assert.ok(after.every(r => edited.includes(r)))
})
