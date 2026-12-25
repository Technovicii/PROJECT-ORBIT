import assert from 'node:assert/strict'
import test from 'node:test'
import { nextOccurrence, previewOccurrences, recurrenceProblem, recurrenceRuleProblem, suggestFirstDate } from '../src/tasks/recurrenceDates.ts'
import { selectSeriesHistory } from '../src/tasks/recurrenceSelectors.ts'
import { selectTaskGroups } from '../src/tasks/taskSelectors.ts'
import { normalizeTaskDraft, normalizeRecurringTaskDraft, TaskInputError } from '../src/tasks/taskModel.ts'
import { deadlineWarning, dueGroup } from '../src/tasks/taskDates.ts'

const rule = (kind, fields = {}) => ({ kind, ...(kind === 'weekdays' ? {} : { interval: 1 }), endDate: null, ...fields })
const at = (day, time = '09:00') => new Date(day + 'T' + time + ':00')
const preview = (r, start, count = 3) => previewOccurrences(r, start, null, null, at(start), count)

test('从首日到结束日：单日、工作日、多星期、跨年每两周与自定义日', () => {
  assert.deepEqual(preview(rule('daily', { interval: 365, endDate: '2025-01-01' }), '2024-01-01'), ['2024-01-01', '2024-12-31'])
  assert.deepEqual(preview(rule('weekdays'), '2027-01-01'), ['2027-01-01', '2027-01-04', '2027-01-05'])
  assert.deepEqual(preview(rule('weekly', { weekdays: [5, 1, 3], interval: 2 }), '2026-12-30', 6),
    ['2026-12-30', '2027-01-01', '2027-01-11', '2027-01-13', '2027-01-15', '2027-01-25'])
})

test('固定月日及月末不漂移；每年闰日和每两月受 inclusive end 限制', () => {
  for (const day of [31, 'last']) assert.deepEqual(preview(rule('monthly', { day }), '2024-01-31'), ['2024-01-31', '2024-02-29', '2024-03-31'])
  assert.deepEqual(preview(rule('monthly', { day: 30, interval: 2, endDate: '2025-02-28' }), '2024-10-30'), ['2024-10-30', '2024-12-30', '2025-02-28'])
  assert.deepEqual(preview(rule('yearly', { month: 2, day: 29 }), '2024-02-29', 5), ['2024-02-29','2025-02-28','2026-02-28','2027-02-28','2028-02-29'])
  assert.deepEqual(preview(rule('yearly', { month: 2, day: 29, interval: 2 }), '2026-02-28'), ['2026-02-28','2028-02-29','2030-02-28'])
})

test('早做/晚做依计划日推进，跨过日期数准确；定时到分含等号，全天含今天', () => {
  const r = rule('daily'), start = '2026-12-01'
  for (const [cursor, clock, time, date, bypassed] of [
    ['2026-12-08','2026-12-06','04:00','2026-12-09',0],
    [start,'2026-12-04','09:01','2026-12-04',2],
    [start,'2026-12-04','09:00','2026-12-05',3],
    [start,'2026-12-04','00:00','2026-12-05',3],
    [start,'2026-12-04',null,'2026-12-04',2],
  ]) assert.deepEqual(nextOccurrence(r, start, cursor, time, at(clock)), { date, bypassed })
  const ended = { ...r, endDate: '2026-12-03' }
  assert.deepEqual(nextOccurrence(ended, start, start, null, at('2026-12-20')), { date:null, bypassed:2 })
  assert.deepEqual(nextOccurrence(rule('daily'), '0001-01-01','0001-01-01',null,at('9999-12-31')), {date:'9999-12-31',bypassed:3652057})
  assert.deepEqual(nextOccurrence(r,'9999-12-31','9999-12-31',null,at('9999-12-31')), {date:null,bypassed:0})
})

test('首日不符建议必须显式采纳；拒绝非法输入、闰月假日期和越界', () => {
  for (const [r, first, suggestion] of [
    [rule('weekly', {weekdays:[1,3]}),'2026-12-25','2026-12-28'],
    [rule('monthly',{day:'last'}),'2026-12-25','2026-12-31'],
    [rule('yearly',{month:2,day:29}),'2026-03-01','2027-02-28'],
    [rule('weekdays'), '2026-12-26', '2026-12-28'],
  ]) {
    assert.ok(recurrenceProblem(r, first))
    assert.equal(suggestFirstDate(r, first), suggestion)
    assert.equal(recurrenceProblem(r, suggestion), null)
  }
  for (const invalid of [null, {}, rule('daily',{interval:0}), rule('daily',{interval:365.1}),rule('daily',{interval:366}),rule('daily',{interval:NaN}),
    rule('weekly',{weekdays:[]}),rule('weekly',{weekdays:[1,1]}),rule('weekly',{weekdays:[8]}),rule('monthly',{day:32}),
    rule('yearly',{month:4,day:31}),rule('yearly',{month:13,day:1}),rule('weekdays',{endDate:'2026-02-29'})])
    assert.ok(recurrenceRuleProblem(invalid))
  assert.ok(recurrenceProblem(rule('daily'),null))
  assert.ok(recurrenceProblem(rule('daily'),'0000-01-01'))
  assert.ok(recurrenceProblem(rule('daily',{endDate:'2026-12-01'}),'2026-12-02'))
  assert.equal(suggestFirstDate(rule('monthly',{day:31,endDate:'2026-12-29'}),'2026-12-25'),null)
})

test('夏令时缺口按全天、重复时取早；跨日期线不静默挪动计划日', () => {
  const prev = process.env.TZ, r = rule('daily')
  try {
    process.env.TZ = 'America/New_York'
    assert.deepEqual(nextOccurrence(r,'2026-03-07','2026-03-07','02:30',at('2026-03-08','23:30')), { date:'2026-03-08',bypassed:0 })
    assert.deepEqual(nextOccurrence(r,'2026-10-31','2026-10-31','01:30',new Date('2026-11-01T01:10-05:00')), {date:'2026-11-02',bypassed:1})
    process.env.TZ = 'Pacific/Apia'
    assert.deepEqual(previewOccurrences(r,'2011-12-29','2011-12-29','10:00',at('2011-12-29')), ['2011-12-30','2011-12-31','2012-01-01'])
    assert.deepEqual(nextOccurrence(r,'2011-12-29','2011-12-29',null,at('2011-12-31')), {date:'2011-12-31',bypassed:1})
  } finally { if (prev === undefined) delete process.env.TZ; else process.env.TZ=prev }
})

test('真实历史、筛选组合和待办计数不包含暂停、结束、虚拟或跳过实例', () => {
  const task = (id, changes={}) => ({id, title:'日语听力', notes:'A2', priority:'high', dueDate:null,dueTime:null,
    createdAt:1,updatedAt:1,completedAt:null,deletedAt:null,revision:1, ...changes})
  const rows = [task('ordinary'),task('active',{seriesId:'s'}),task('wrong',{seriesId:'s'}),task('paused',{seriesId:'p'}),
    task('ended',{seriesId:'e'}),task('done',{seriesId:'s',completedAt:1}),task('skip',{seriesId:'s',skippedAt:2}),task('trash',{seriesId:'s',skippedAt:3,deletedAt:4})]
  const series = [{id:'s',activeTaskId:'active',status:'active'},{id:'p',activeTaskId:'paused',status:'paused'},{id:'e',activeTaskId:null,status:'ended'}]
  const ids = (view, type='all') => selectTaskGroups(rows,view,'a2','high',at('2026-01-01'),series,type).flatMap(g=>g.tasks.map(t=>t.id))
  assert.deepEqual(ids('pending'),['active','ordinary'])
  assert.deepEqual(ids('pending','recurring'),['active'])
  assert.deepEqual(ids('pending','ordinary'),['ordinary'])
  assert.deepEqual(ids('completed'),['done'])
  assert.deepEqual(ids('trash'),['trash'])
  assert.deepEqual(selectSeriesHistory(rows,'s').map(t=>t.id),['skip','done'])
})

test('预览与逐次推进对照独立逐日历日参考实现：跨世纪、终止、首个部分周和短月', () => {
  const prev = process.env.TZ
  try {
    process.env.TZ = 'Asia/Shanghai'
    const cases = [
      [rule('daily',{interval:19}), '1997-12-30'],
      [rule('weekly',{interval:3,weekdays:[7,3,4]}), '1997-12-31'],
      [rule('weekdays'), '1997-12-30'],
      [rule('monthly',{day:'last',interval:3}),'1997-12-31'],
      [rule('monthly',{day:29,interval:2}),'1997-12-29'],
      [rule('yearly',{month:2,day:29,interval:2}),'1998-02-28'],
    ]
    for (const [r,start] of cases) {
      const a = new Date(start+'T12:00:00Z'), dates=[]
      const anchorWeekOffset = (a.getUTCDay()+6)%7
      for (let d = new Date(a), i=0; d.getUTCFullYear()<=2004; d.setUTCDate(d.getUTCDate()+1),i++) {
        const m = d.getUTCMonth(), y = d.getUTCFullYear(), day = d.getUTCDate(), weekday=(d.getUTCDay()+6)%7+1
        const end = new Date(Date.UTC(y,m+1,0)).getUTCDate(), months = (y-a.getUTCFullYear())*12 + m-a.getUTCMonth()
        const match = r.kind==='daily' ? i%r.interval===0 : r.kind==='weekdays' ? weekday<=5 :
          r.kind==='weekly' ? Math.floor((i+anchorWeekOffset)/7)%r.interval===0 && r.weekdays.includes(weekday) :
          r.kind==='monthly' ? months%r.interval===0 && day===(r.day==='last'?end:Math.min(r.day,end)) :
          (y-a.getUTCFullYear())%r.interval===0 && m===r.month-1 && day===Math.min(r.day,end)
        if (match) dates.push(d.toISOString().slice(0,10))
      }
      const clock = at('2000-03-01'), schedule = {...r,endDate:'2004-12-31'}
      const expected = dates.filter(d=>d>= '2000-03-01' && d>start)
      assert.deepEqual(previewOccurrences(schedule,start,start,null,clock,32),expected.slice(0,32))
      let cursor=start
      for (const date of expected.slice(0,32)) {
        const next = nextOccurrence(schedule,start,cursor,null,clock)
        assert.deepEqual(next,{date,bypassed:dates.filter(d=>d>cursor && d<date).length})
        cursor=date
      }
    }
  } finally { if (prev === undefined) delete process.env.TZ; else process.env.TZ=prev }
})

test('重复首日及后续计划保留不存在的当地时刻或整日，普通任务仍拒绝且不放宽格式', () => {
  const previous = process.env.TZ, daily = rule('daily')
  const draft = (dueDate,dueTime=null) => ({title:' 测试周期 ',notes:'原文',priority:'medium',dueDate,dueTime})
  try {
    process.env.TZ = 'America/New_York'
    const gap = draft('2026-03-08','02:30')
    assert.throws(()=>normalizeTaskDraft(gap),TaskInputError)
    assert.deepEqual(normalizeRecurringTaskDraft(gap),{...gap,title:'测试周期'})
    assert.equal(recurrenceProblem(daily,gap.dueDate),null)
    const dates=previewOccurrences(daily,gap.dueDate,null,gap.dueTime,at('2026-03-08','23:30'))
    assert.equal(dates[0],gap.dueDate)
    assert.match(deadlineWarning({...gap,dueDate:dates[0]}),/全天/)
    assert.equal(dueGroup(gap,at('2026-03-08','23:59')),'today')
    assert.equal(dueGroup(gap,at('2026-03-09','00:00')),'overdue')
    process.env.TZ = 'Pacific/Apia'
    const missing = draft('2011-12-30','14:30')
    assert.throws(()=>normalizeTaskDraft(missing),TaskInputError)
    assert.deepEqual(normalizeRecurringTaskDraft(missing),{...missing,title:'测试周期'})
    assert.match(deadlineWarning(missing),/跳过了这个日期/)
    assert.equal(dueGroup(missing,at('2011-12-31')),'overdue')
    assert.equal(previewOccurrences(daily,missing.dueDate,null,missing.dueTime,at('2011-12-29'))[0],missing.dueDate)
    for (const input of [draft(null),draft(null,'09:00'),draft('0000-01-01'),draft('2026-02-29'),draft('2011-12-30','14:60'),
      draft('2011-12-30','2:30'),draft('2011-12-30','02:30:00'),draft('2011-12-30',1),{...missing,title:' '},{...missing,priority:'x'}]) {
      assert.throws(()=>normalizeRecurringTaskDraft(input),TaskInputError)
    }
  } finally { if (previous === undefined) delete process.env.TZ; else process.env.TZ=previous }
})
