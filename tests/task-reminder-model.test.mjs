import test from 'node:test'
import assert from 'node:assert/strict'
import { reminderTrigger, sameReminder, maxReminderMinutes } from '../src/tasks/reminderModel.ts'
import { normalizeTaskDraft, emptyTaskDraft } from '../src/tasks/taskModel.ts'

function zone(tz, run) {
  const old = process.env.TZ
  try { process.env.TZ = tz; run() }
  finally { if (old === undefined) delete process.env.TZ; else process.env.TZ = old }
}
const timed = (dueDate, dueTime) => ({dueDate, dueTime})
const mins = minutes => ({kind:'minutes', minutes})
const day = {kind:'dayBefore'}
const daily = (time, daysBefore = 0) => ({kind:'allDay', daysBefore, time})
const draft = fields => ({...emptyTaskDraft(), title:'功能验证', ...fields})

test('提醒默认关闭，无日期不触发；精确、全天规则不混用', () => {
  assert.equal(reminderTrigger(timed(null,null),daily('09:00')),null)
  assert.equal(reminderTrigger(timed('2030-12-31','22:00')),null)
  assert.equal(reminderTrigger(timed('2030-12-31','22:00'),daily('09:00')),null)
  assert.equal(reminderTrigger(timed('2030-12-31',null),mins(0)),null)
  assert.equal(normalizeTaskDraft(draft({reminder:mins(10)})).reminder,null)
  assert.equal(normalizeTaskDraft(draft({...timed('2030-12-31',null),reminder:mins(10)})).reminder,null)
  assert.equal('reminder' in normalizeTaskDraft(draft({})),false)
})

test('提前分钟按真实时长；过去的触发点保留；相对一天跨年/闰月', () => zone('Asia/Shanghai', () => {
  const d = timed('2030-01-01','00:05')
  for (const n of [0,10,60,99,maxReminderMinutes]) {
    assert.equal(reminderTrigger(d,mins(n)),Date.parse('2030-01-01T00:05:00+08:00')-n*60000)
  }
  assert.equal(reminderTrigger(d, day),Date.parse('2029-12-31T00:05:00+08:00'))
  assert.equal(reminderTrigger(timed('2024-03-01',null),daily('09:00',1)),Date.parse('2024-02-29T09:00:00+08:00'))
  assert.equal(reminderTrigger(timed('2024-03-01',null),daily('15:34')),Date.parse('2024-03-01T15:34:00+08:00'))
}))

test('夏令时按日/实际分钟区分 23 和 25 小时；重复时刻选较早', () => zone('America/New_York', () => {
  for (const [date,hours] of [['2030-03-10',23],['2030-11-03',25]]) {
    const d=timed(date,'13:00'), finish=reminderTrigger(d,mins(0))
    assert.equal(finish-reminderTrigger(d,day),hours*3600000)
    assert.equal(finish-reminderTrigger(d,mins(1440)),24*3600000)
  }
  assert.equal(reminderTrigger(timed('2030-11-03','01:30'),mins(0)),Date.parse('2030-11-03T01:30:00-04:00'))
}))

test('缺失小时与整日跳过仍遵循既有截止语义；换区重算', () => {
  const missing=timed('2030-03-10','02:30')
  zone('America/New_York', () => {
    assert.equal(reminderTrigger(missing,mins(0)),Date.parse('2030-03-11T00:00:00-04:00'))
    assert.equal(reminderTrigger(missing,day),Date.parse('2030-03-10T00:00:00-05:00'))
    assert.equal(reminderTrigger(timed(missing.dueDate,null),daily('02:30')),Date.parse('2030-03-10T03:30:00-04:00'))
  })
  zone('Asia/Shanghai', () => assert.equal(reminderTrigger(missing,mins(0)), Date.parse('2030-03-10T02:30:00+08:00')))
  zone('Pacific/Apia', () => assert.equal(reminderTrigger(timed('2011-12-30','11:00'),mins(0)),
    Date.parse('2011-12-31T00:00:00+14:00')))
})

test('非法/不相容规则不会触发；已归一化的规则无引用和额外字段', () => {
  const deadline=timed('2030-01-01','18:20')
  for (const rule of [mins(-1),mins(1.3),mins(Infinity),mins(maxReminderMinutes+1),daily('00:65'),daily('09:00',2),{},'no']) {
    assert.equal(reminderTrigger(deadline,rule),null)
    assert.throws(()=>normalizeTaskDraft(draft({...deadline,reminder:rule})))
  }
  const extra={kind:'minutes',minutes:20,other:true}, normalized=normalizeTaskDraft(draft({...deadline,reminder:extra}))
  extra.minutes=50
  assert.deepEqual(normalized.reminder,mins(20))
  assert.equal(sameReminder(mins(20),normalized.reminder),true)
  assert.equal(sameReminder(daily('12:00'),daily('12:00',1)),false)
  assert.equal(sameReminder(day,mins(1440)),false)
  assert.equal(sameReminder(undefined,null),true)
})
