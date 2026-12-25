import { dueClassifier, localDateKey } from './taskDates.ts'
import { maxRecurrenceInterval, type RecurrenceRule } from './recurrenceModel.ts'

type Civil = { y: number; m: number; d: number }
const leap = (y: number) => y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)
const monthLength = (y: number, m: number) => [31, leap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]
const int = (v: unknown, a: number, b: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= a && v <= b
function civil(s: unknown): Civil | null {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null
  const [y, m, d] = s.split('-').map(Number)
  return y >= 1 && int(m, 1, 12) && int(d, 1, monthLength(y,m)) ? { y, m, d } : null
}

// Gregorian calendar coordinate, NOT an instant or a local 24-hour duration.
// March-based years group leap days at the end; a 400-year era has 146097 days.
function ordinal(y: number, m: number, d: number): number {
  const year = m <= 2 ? y - 1 : y
  const era = Math.floor(year / 400), k = year - era * 400
  return era * 146097 + k * 365 + Math.floor(k / 4) - Math.floor(k / 100)
    + Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1
}
function dayKey(n: number): string {
  const era = Math.floor(n / 146097), e = n % 146097
  const k = Math.floor((e - Math.floor(e / 1460) + Math.floor(e / 36524) - Math.floor(e / 146096)) / 365)
  const j = e - (365*k + Math.floor(k/4) - Math.floor(k/100))
  const mp = Math.floor((5*j+2)/153), d = j - Math.floor((153*mp+2)/5) + 1
  const m = mp + (mp < 10 ? 3 : -9), y = era*400 + k + Number(m <= 2)
  return [String(y).padStart(4,'0'),String(m).padStart(2,'0'),String(d).padStart(2,'0')].join('-')
}
const maxDay = ordinal(9999,12,31)
const horizon = maxDay - ordinal(1,1,1) + 1 // more occurrences than any schedule can contain
export function weekdayOf(s: string): number {
  const t = civil(s)
  if (!t) throw new RangeError('日期无效。')
  return ((ordinal(t.y,t.m,t.d) - ordinal(1,1,1)) % 7) + 1
}

export function recurrenceRuleProblem(r: unknown): string | null {
  if (!r || typeof r !== 'object' || !('kind' in r)) return '请选择有效的周期规则。'
  if (!('endDate' in r) || (r.endDate !== null && !civil(r.endDate))) return '请选择有效的结束日期。'
  if (r.kind === 'weekdays') return null
  if (!('interval' in r) || !int(r.interval,1,maxRecurrenceInterval)) return `间隔必须是 1 至 ${maxRecurrenceInterval} 的整数。`
  switch (r.kind) {
    case 'daily': return null
    case 'weekly': {
      if (!('weekdays' in r) || !Array.isArray(r.weekdays) || !r.weekdays.length
        || r.weekdays.length > 7 || !Array.from(r.weekdays).every(d => int(d,1,7))
        || new Set(r.weekdays).size !== r.weekdays.length) return '每周至少选择一个星期，且不能重复。'
      return null
    }
    case 'monthly': return 'day' in r && (r.day === 'last' || int(r.day,1,31)) ? null : '请选择 1 至 31 日或最后一天。'
    case 'yearly': return 'month' in r && int(r.month,1,12) && 'day' in r && int(r.day,1,monthLength(2000,r.month))
      ? null : '请选择有效的月日（可选 2 月 29 日）。'
    default: return '请选择有效的周期规则。'
  }
}

// Zero-based sequence over civil dates >= supplied anchor. Weekly first cycle can be partial.
// All dates are computed FROM the rule, never from the clamped previous occurrence.
function sequence(r: RecurrenceRule, a: Civil): (i: number) => number {
  const start = ordinal(a.y,a.m,a.d)
  if (r.kind === 'daily') return i => start + i*r.interval
  if (r.kind === 'weekly' || r.kind === 'weekdays') {
    const picks = r.kind === 'weekdays' ? [1,2,3,4,5] : [...r.weekdays].sort((a,b) => a-b)
    const weekday = (start-ordinal(1,1,1)) % 7 + 1, weekStart = start-weekday+1
    const first = picks.filter(d => d >= weekday), span = 7*(r.kind === 'weekdays' ? 1 : r.interval)
    return i => i < first.length ? weekStart+first[i]-1 : weekStart + (Math.floor((i-first.length)/picks.length)+1)*span + picks[(i-first.length)%picks.length]-1
  }
  const dayOf = (y: number,m: number) => ordinal(y,m,r.day === 'last' ? monthLength(y,m) : Math.min(r.day,monthLength(y,m)))
  const firstMonth = r.kind === 'yearly' ? r.month : a.m
  const shift = Number(dayOf(a.y,firstMonth) < start)
  return i => {
    if (r.kind === 'yearly') return dayOf(a.y+(i+shift)*r.interval,r.month)
    const month = a.m-1+(i+shift)*r.interval
    return dayOf(a.y+Math.floor(month/12),month%12+1)
  }
}

export function suggestFirstDate(rule: RecurrenceRule, firstDate: string | null): string | null {
  const a = civil(firstDate)
  if (!a || recurrenceRuleProblem(rule)) return null
  const o = sequence(rule,a)(0)
  if (o > maxDay) return null
  const key = dayKey(o)
  return (!rule.endDate || key <= rule.endDate) ? key : null
}
export function recurrenceProblem(rule: RecurrenceRule, firstDate: string | null): string | null {
  const issue = recurrenceRuleProblem(rule)
  if (issue) return issue
  if (!civil(firstDate) || !firstDate) return '重复任务需要有效的首个截止日期。'
  if (rule.endDate && rule.endDate < firstDate) return '结束日期不能早于首个截止日期。'
  return suggestFirstDate(rule,firstDate) === firstDate ? null : '首个截止日期不符合重复规则，请选择符合规则的日期。'
}

const shortDay = ['一','二','三','四','五','六','日']
export function describeRule(r: RecurrenceRule): string {
  if (recurrenceRuleProblem(r)) return '重复规则未填写完整'
  const every = (n: number, unit: string) => n === 1 ? '每'+unit : `每 ${n} ${unit}`
  switch (r.kind) {
    case 'daily': return every(r.interval,'天')
    case 'weekdays': return '工作日（周一至周五）'
    case 'weekly': return every(r.interval,'周')+'的'+[...r.weekdays].sort((a,b)=>a-b).map(d=>'周'+shortDay[d-1]).join('、')
    case 'monthly': return every(r.interval,'月')+(r.day === 'last' ? '最后一天' : `的 ${r.day} 日`)
    case 'yearly': return every(r.interval,'年')+`的 ${r.month} 月 ${r.day} 日`
  }
}

/** First occurrence rank on/after target. Bisection takes <=22 steps for years 0001–9999,
 * independent of interval, backlog age and DST. Rank subtraction counts gaps without materialization. */
function lowerBound(at: (i: number)=>number, target: number): number {
  let lo = 0, hi = horizon
  while (lo < hi) {
    const mid = lo + Math.floor((hi-lo)/2)
    if (at(mid) < target) lo = mid+1
    else hi = mid
  }
  return lo
}
export function nextOccurrence(rule: RecurrenceRule, anchorDate: string, afterDate: string | null,
  time: string | null, now: Date): {date: string | null; bypassed: number} {
  const validation = recurrenceProblem(rule,anchorDate)
  if (validation) throw new RangeError(validation)
  const after = civil(afterDate), todayKey = localDateKey(now), today = civil(todayKey)
  if (!today || !Number.isFinite(now.getTime()) || (afterDate !== null && !after)
    || (time !== null && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time))) throw new RangeError('无效的周期日期、时间或操作时点。')
  const anchor = civil(anchorDate)!, at = sequence(rule,anchor)
  const start = after ? ordinal(after.y,after.m,after.d)+1 : ordinal(anchor.y,anchor.m,anchor.d)
  const todayOrd = ordinal(today.y,today.m,today.d)
  // Reuse the deadline policy: folds select the earlier instant, nonexistent hours are all-day.
  const cutoff = todayOrd + Number(time !== null && dueClassifier(now)({dueDate:todayKey,dueTime:time}) === 'overdue')
  const end = civil(rule.endDate), stop = end ? ordinal(end.y,end.m,end.d) : maxDay
  const base = lowerBound(at,Math.min(start,stop+1))
  const eligible = lowerBound(at,Math.min(Math.max(start,cutoff),stop+1))
  const candidate = at(eligible)
  return {date: candidate <= stop && candidate >= start && candidate >= cutoff ? dayKey(candidate) : null, bypassed: eligible-base}
}
export function previewOccurrences(rule: RecurrenceRule, anchorDate: string, afterDate: string|null,
  time: string|null, now: Date, count = 3): string[] {
  if (!int(count,0,32)) throw new RangeError('每次预览最多 32 个日期。')
  const dates: string[] = []
  for (let i=0; i<count; i++) {
    const {date} = nextOccurrence(rule,anchorDate,dates.at(-1) ?? afterDate,time,now)
    if (!date) break
    dates.push(date)
  }
  return dates
}
