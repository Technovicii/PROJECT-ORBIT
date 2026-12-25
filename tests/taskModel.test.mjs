import assert from 'node:assert/strict'
import test from 'node:test'
import { addLocalDays, deadlineWarning, dueGroup, localDateKey } from '../src/tasks/taskDates.ts'
import { emptyTaskDraft, normalizeTaskDraft, TaskInputError } from '../src/tasks/taskModel.ts'
import { selectTaskGroups } from '../src/tasks/taskSelectors.ts'

const deadline = (dueDate, dueTime = null) => ({ dueDate, dueTime })
const draft = (extras = {}) => ({ ...emptyTaskDraft(), title: '测试任务', ...extras })
const row = (id, extra = {}) => ({
  ...draft(), id, projectId: null, createdAt: 1, updatedAt: 1,
  completedAt: null, deletedAt: null, revision: 1, ...extra,
})
function inZone(zone, run) {
  const previous = process.env.TZ
  try {
    process.env.TZ = zone
    return run()
  } finally {
    if (previous === undefined) delete process.env.TZ
    else process.env.TZ = previous
  }
}

test('独立任务草稿：默认值、去除标题边空白、正文原样保留、Unicode 长度上限不截断', () => {
  assert.deepEqual(emptyTaskDraft(), { title: '', notes: '', priority: 'medium', dueDate: null, dueTime: null })
  const raw = draft({ title: '  标题　 ', notes: '\n  <b>原文</b>  \n' })
  assert.deepEqual(normalizeTaskDraft(raw), { ...raw, title: '标题' })
  assert.equal(raw.title, '  标题　 ')
  for (const item of [
    draft({ title: '\t　\n' }), draft({ title: '🌙'.repeat(201) }),
    draft({ notes: '字'.repeat(5001) }), draft({ priority: 'urgent' }),
  ]) assert.throws(() => normalizeTaskDraft(item), TaskInputError)
  const limit = draft({ title: '🌙'.repeat(200), notes: '🌙'.repeat(5000) })
  assert.deepEqual(normalizeTaskDraft(limit), limit)
})

test('拒绝不存在的日历日期、非标准格式及时刻；允许闰日和 00:00', () => {
  for (const d of ['1900-02-29', '2023-02-29', '2024-02-30', '2025-04-31',
    '0000-01-01', '2025-00-10', '2025-13-10', '2025-01-00', '2025-1-02', '01/01/2024']) {
    assert.throws(() => normalizeTaskDraft(draft(deadline(d))), TaskInputError)
  }
  for (const t of ['9:00', '19:60', '24:00', '09:00Z', '09:00:00', '']) {
    assert.throws(() => normalizeTaskDraft(draft(deadline('2024-05-10', t))), TaskInputError)
  }
  assert.throws(() => normalizeTaskDraft(draft(deadline(null, '00:00'))), TaskInputError)
  inZone('Asia/Shanghai', () => {
    for (const d of ['2000-02-29', '2024-02-29', '0099-05-10']) {
      assert.equal(normalizeTaskDraft(draft(deadline(d, '00:00'))).dueTime, '00:00')
    }
  })
})

test('本地全天、到分截止含等号、午夜和未来七天边界', () => inZone('Asia/Shanghai', () => {
  const at = s => new Date(`2026-05-10T${s}+08:00`)
  const group = (d, t = null, now = at('12:00')) => dueGroup(deadline(d, t), now)
  assert.equal(group(null), 'undated')
  assert.equal(group('2026-05-09'), 'overdue')
  assert.equal(group('2026-05-10', null, at('23:59:59.999')), 'today')
  assert.equal(group('2026-05-10', null, new Date('2026-05-11T00:00:00+08:00')), 'overdue')
  assert.equal(group('2026-05-10', '00:00', at('00:00')), 'overdue')
  assert.equal(group('2026-05-10', '18:00', at('17:59:59.999')), 'today')
  assert.equal(group('2026-05-10', '18:00', at('18:00')), 'overdue')
  for (const [day, expected] of [['11', 'tomorrow'], ['12', 'next7'], ['17', 'next7'], ['18', 'later']]) {
    assert.equal(group('2026-05-' + day), expected)
  }
}))

test('本地日历加天穿过跨月、跨年、闰日及 23/25 小时夏令时切换', () => {
  inZone('Asia/Shanghai', () => {
    for (const [date, next] of [['2026-12-31', '2027-01-01'], ['2024-02-28', '2024-02-29'],
      ['2024-02-29', '2024-03-01'], ['2025-02-28', '2025-03-01']]) {
      const now = new Date(date + 'T23:55:00+08:00')
      assert.equal(addLocalDays(now, 1), next)
      assert.equal(dueGroup(deadline(next), now), 'tomorrow')
    }
  })
  inZone('America/New_York', () => {
    assert.equal(addLocalDays(new Date('2026-03-07T23:30:00-05:00'), 1), '2026-03-08')
    assert.equal(addLocalDays(new Date('2026-11-01T00:15:00-04:00'), 1), '2026-11-02')
  })
})

test('夏令时跳过的分钟不能保存；重复时刻取较早一次，回拨后不逆转截止状态', () => inZone('America/New_York', () => {
  assert.throws(() => normalizeTaskDraft(draft(deadline('2026-03-08', '02:30'))), TaskInputError)
  const fold = deadline('2026-11-01', '01:30')
  assert.deepEqual(normalizeTaskDraft(draft(fold)), draft(fold))
  for (const [at, expected] of [['01:29-04:00', 'today'], ['01:30-04:00', 'overdue'], ['01:01-05:00', 'overdue']]) {
    assert.equal(dueGroup(fold, new Date('2026-11-01T' + at)), expected)
  }
}))

test('同一瞬间切换设备时区：待办仍以当前当地的 18:00 为准，不改存储值', () => {
  const now = new Date('2026-05-10T12:30:00Z')
  const d = deadline('2026-05-10', '18:00')
  assert.equal(inZone('Asia/Shanghai', () => dueGroup(d, now)), 'overdue')
  assert.equal(inZone('America/New_York', () => dueGroup(d, now)), 'today')
  assert.equal(inZone('Pacific/Honolulu', () => localDateKey(new Date('2026-01-01T02:00:00Z'))), '2025-12-31')
  assert.deepEqual(d, deadline('2026-05-10', '18:00'))
})

test('待办派生分组稳定排序；同名不合并，已完成/回收站不混计，过滤后省略空组且不改原数组', () => {
  const now = new Date(2026, 4, 10, 12)
  const rows = [
    row('low', { priority: 'low' }), row('old', deadline('2026-05-01')),
    row('b', { priority: 'high', createdAt: 2 }), row('a', { priority: 'high', createdAt: 2, notes: ' 实验ABC ' }),
    row('earlier', { priority: 'high', createdAt: 1 }), row('full', deadline('2026-05-10')),
    row('late', deadline('2026-05-10', '14:00')), row('early', deadline('2026-05-10', '13:00')),
    row('midnight', deadline('2026-05-10', '00:00')), row('tomorrow', deadline('2026-05-11')),
    row('hidden', { completedAt: 0 }), row('trash', { deletedAt: 0 }),
  ]
  const previous = structuredClone(rows)
  const groups = selectTaskGroups(rows, 'pending', '', 'all', now)
  assert.deepEqual(groups.map(g => [g.key, g.tasks.map(t => t.id)]), [
    ['overdue', ['old', 'midnight']], ['today', ['early', 'late', 'full']],
    ['tomorrow', ['tomorrow']], ['undated', ['earlier', 'a', 'b', 'low']],
  ])
  assert.deepEqual(rows, previous)
  assert.deepEqual(selectTaskGroups(rows, 'pending', '  abc  ', 'high', now).map(g => g.tasks.map(t => t.id)), [['a']])
  assert.deepEqual(selectTaskGroups(rows, 'pending', 'abc', 'medium', now), [])
})

test('完成/回收站分别按其时间倒序，删除优先；恢复或重开后按当前 now 重算', () => {
  const now = new Date(2026, 4, 10, 12)
  const rows = [
    row('a', { completedAt: 0 }), row('b', { completedAt: 5 }),
    row('c', { completedAt: 8, deletedAt: 1, dueDate: '2026-05-09' }),
    row('d', { deletedAt: 7 }), row('e', { deletedAt: 7 }),
  ]
  const ids = (view, data) => selectTaskGroups(data, view, '', 'all', now).flatMap(g => g.tasks.map(t => t.id))
  assert.deepEqual(ids('completed', rows), ['b', 'a'])
  assert.deepEqual(ids('trash', rows), ['d', 'e', 'c'])
  const restored = { ...rows[2], deletedAt: null }
  assert.deepEqual(ids('completed', [restored]), ['c'])
  assert.equal(selectTaskGroups([{ ...restored, completedAt: null }], 'pending', '', 'all', now)[0].key, 'overdue')
})

test('旅行后遇到不存在的时刻：不写回或折算小时，明确提醒并临时按全天计算', () => {
  const d = deadline('2026-03-08', '02:30')
  inZone('Asia/Shanghai', () => {
    assert.deepEqual(normalizeTaskDraft(draft(d)), draft(d))
    assert.equal(deadlineWarning(d), null)
  })
  inZone('America/New_York', () => {
    assert.match(deadlineWarning(d), /当天按全天/)
    assert.equal(dueGroup(d, new Date('2026-03-08T23:59:59-04:00')), 'today')
    assert.equal(dueGroup(d, new Date('2026-03-09T00:00:00-04:00')), 'overdue')
    assert.throws(() => normalizeTaskDraft(draft(d)), TaskInputError)
  })
  assert.deepEqual(d, deadline('2026-03-08', '02:30'))
})

test('跨日期变更线导致当地整日跳过：拒绝新输入、保留既有记录、按下一有效日判断', () => inZone('Pacific/Apia', () => {
  const skipped = deadline('2011-12-30')
  const before = new Date('2011-12-29T23:59:59-10:00')
  const after = new Date('2011-12-31T00:00:00+14:00')
  assert.equal(addLocalDays(before, 1), '2011-12-31')
  assert.throws(() => normalizeTaskDraft(draft(skipped)), TaskInputError)
  assert.match(deadlineWarning(skipped), /跳过了这个日期/)
  assert.equal(dueGroup(skipped, before), 'tomorrow')
  assert.equal(dueGroup(skipped, after), 'overdue')
  assert.equal(dueGroup(deadline('2011-12-31'), before), 'tomorrow')
}))
