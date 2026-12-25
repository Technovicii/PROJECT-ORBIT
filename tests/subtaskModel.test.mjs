import assert from 'node:assert/strict'
import test from 'node:test'
import { emptyTaskDraft, normalizeRecurringTaskDraft, normalizeTaskDraft, TaskInputError } from '../src/tasks/taskModel.ts'
import { instantiateSubtasks, maxSubtasks, maxSubtaskTitle, normalizeSubtasks, normalizeSubtaskTemplates,
  previewTemplateChange, reconcileSubtasks, sameSubtaskTemplates, subtaskProgress, subtaskTemplates } from '../src/tasks/subtaskModel.ts'

const t = (id, title = '同名') => ({ id, title })
const s = (id, stamp = null, title = '同名') => ({ id, title, completedAt: stamp })
const invalid = fn => assert.throws(fn, err => err instanceof TaskInputError && err.field === 'subtasks')

test('草稿与旧任务：省略字段不变，空清单可显式提交；模板只保存标题与身份', () => {
  const base = { ...emptyTaskDraft(), title: '合成任务', dueDate: '2030-04-05' }
  for (const fn of [normalizeTaskDraft, normalizeRecurringTaskDraft]) {
    assert.deepEqual(fn(base), base)
    assert.deepEqual(fn({ ...base, subtasks: [] }).subtasks, [])
    const rows = [s('a', 12, '　领取材料 '), s('b', null, '领取材料')]
    assert.deepEqual(fn({ ...base, subtasks: rows }).subtasks, [t('a','领取材料'),t('b','领取材料')])
    assert.equal(rows[0].completedAt, 12)
    assert.notEqual(rows[0].title, '领取材料')
  }
  assert.deepEqual(normalizeSubtasks(undefined), [])
  assert.deepEqual(normalizeSubtaskTemplates(undefined), [])
})

test('有界校验：使用 Unicode 码点计数，保留重名、顺序与原输入，不静默截断', () => {
  const input = Array.from({ length: maxSubtasks }, (_, i) => t(String(i), '🌕'.repeat(maxSubtaskTitle)))
  assert.deepEqual(normalizeSubtaskTemplates(input), input)
  assert.equal(subtaskTemplates([t('a', ' x ' + ' '.repeat(9))])[0].title, 'x')
  for (const raw of [null, false, {}, new Array(1), [...input,t('another')], [t('a', '🌕'.repeat(201))],
    [t('a', ' ' )], [t('', '名')], [t(' a ', '名')], [t('a'),t('a')], [t('a', false)], [null], [Object.create(null)], [23]]) {
    invalid(() => subtaskTemplates(raw))
  }
  assert.equal(input[0].title, '🌕'.repeat(200))
  assert.equal(sameSubtaskTemplates(undefined, []), true)
  assert.equal(sameSubtaskTemplates([t('a')],[t('b')]),false)
  assert.equal(sameSubtaskTemplates([t('a'),t('b')],[t('b'),t('a')]),false)
  assert.equal(sameSubtaskTemplates([t('a','字')],[t('a','字 ')]),false)
})

test('持久化模板和执行状态分离：显式拒绝畸形、重复和非法时间；深拷贝互不影响', () => {
  for (const val of [undefined, '', false, -1, Infinity, NaN, 2.2, 8.64e15+1]) {
    invalid(() => normalizeSubtasks([s('a', val === undefined ? null : val), { id:'b', title:'时间', completedAt: val }]))
  }
  for (const raw of [[t('a')], [s('a'),s('a')], [s('a',null,' 未规范 ')], [{ ...s('a'), children: [] }], null]) {
    invalid(() => normalizeSubtasks(raw))
  }
  for (const bad of [[s('a')], [{ ...t('a'), extra: true }], [t('a',' 原始 ')], null]) invalid(() => normalizeSubtaskTemplates(bad))
  const old = [s('a',0),s('b',1234)]
  const tpl = subtaskTemplates(old), next = instantiateSubtasks(tpl), next2 = instantiateSubtasks(tpl)
  assert.deepEqual(next,[s('a'),s('b')]); assert.deepEqual(subtaskProgress(old),{completed:2,total:2})
  assert.deepEqual(subtaskProgress(), {completed:0,total:0})
  next[0].title = '仅此实例'; next2[0].completedAt = 9
  assert.deepEqual(tpl,[t('a'),t('b')]); assert.equal(old[0].title,'同名');assert.equal(next[0].completedAt,null)
})

test('按稳定身份处理本次清单：调序、同名、改名不会错配；新增不完成，省略永不清空', () => {
  const before = [s('a',100),s('b'),s('c',0,'旧名')]
  const desired = [t('b'),t('c','新名'),t('d'),t('a')]
  const result = reconcileSubtasks(before,desired)
  assert.deepEqual(result, [s('b'),s('c',0,'新名'),s('d'),s('a',100)])
  const kept = reconcileSubtasks(before,undefined)
  kept[0].title = '隔离'
  assert.deepEqual(before,[s('a',100),s('b'),s('c',0,'旧名')])
  assert.deepEqual(reconcileSubtasks(before,[]),[])
})

test('本次及以后：仅其他字段/相同模板不丢本次临时项；实际变更准确报告影响并保留对应完成时刻', () => {
  const old = [t('a'), t('b'), t('gone')], current = [s('b'),s('a',33,'临时改名'),s('local',0,'仅本次')]
  for (const proposed of [undefined, old.map(x=>({...x}))]) {
    assert.deepEqual(previewTemplateChange(current,old,proposed),
      { changed:false, items:current, removed:[], added:[], renamed:[], reordered:false })
  }
  const changed = previewTemplateChange(current,old,[t('a','新名'),t('b'),t('new')])
  assert.deepEqual(changed,{changed:true,items:[s('a',33,'新名'),s('b'),s('new')], removed:[s('local',0,'仅本次')],
    added:[t('new')],renamed:[{id:'a',from:'临时改名',to:'新名'}],reordered:true})
  assert.deepEqual(previewTemplateChange(current,old,[]).removed, current)
  invalid(()=>previewTemplateChange(current,[t('a'),t('a')],undefined))
})
