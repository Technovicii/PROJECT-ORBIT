// 截止日期和时间都是浮动的本地日历值，不把“全天”换算成 UTC 午夜。
export const dueLabels = {
  overdue: '已逾期', today: '今天', tomorrow: '明天',
  next7: '未来 7 天', later: '更晚', undated: '无日期',
} as const
export type DueGroup = keyof typeof dueLabels
type Deadline = { dueDate: string | null; dueTime: string | null }

export function localDateKey(date: Date): string {
  const y = String(date.getFullYear()).padStart(4, '0')
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function addLocalDays(now: Date, days: number): string {
  const date = new Date(now)
  date.setHours(12, 0, 0, 0)
  date.setDate(date.getDate() + days)
  return localDateKey(date)
}

function isCalendarDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false
  const [y, m, d] = date.split('-').map(Number)
  const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  return y >= 1 && m >= 1 && m <= 12 && d >= 1 && d <= days[m - 1]
}

function localInstant(date: string, time: string): Date {
  // ISO date-time without a zone is local (unlike ISO date-only). ECMAScript
  // resolves a repeated wall time to the earlier instant and gaps forward.
  return new Date(`${date}T${time}:00`)
}

function localDayExists(day: string): boolean {
  // A dateline move may remove a whole local date; a midnight DST gap alone
  // does not (and in a partial-day transition the end of the day may survive).
  return localDateKey(localInstant(day, '00:00')) === day || localDateKey(localInstant(day, '23:59')) === day
}

function wallMatches(instant: Date, day: string, time: string): boolean {
  const wall = [instant.getHours(), instant.getMinutes()].map(n => String(n).padStart(2, '0')).join(':')
  return localDateKey(instant) === day && wall === time
}

// Previously valid saved deadlines can become unrepresentable after travel.
// Keep the original fields, make the exception visible, and never silently
// display or count it using a different clock hour.
export function deadlineWarning({ dueDate, dueTime }: Deadline): string | null {
  if (dueDate === null) return null
  if (!localDayExists(dueDate)) return '当前时区跳过了这个日期，到下一个当地日期即视为逾期。请重新选择日期。'
  if (dueTime !== null && !wallMatches(localInstant(dueDate, dueTime), dueDate, dueTime)) {
    return '此截止时刻在当前时区不存在，当天按全天处理。请重新选择时间。'
  }
  return null
}

/** 字段定位和原有文本接口共用同一套本地日历校验。 */
export function deadlineIssue({ dueDate, dueTime }: Deadline, allowMissingWallTime = false): { field: keyof Deadline; message: string } | null {
  if (dueDate === null && dueTime === null) return null
  if (dueDate === null) return { field: 'dueDate', message: '请先选择截止日期，再设置时间。' }
  if (typeof dueDate !== 'string' || !isCalendarDate(dueDate)) return { field: 'dueDate', message: '请选择有效的截止日期。' }
  if (!allowMissingWallTime && !localDayExists(dueDate)) return { field: 'dueDate', message: '设备所在时区没有这个日期，请重新选择。' }
  if (dueTime === null) return null
  if (typeof dueTime !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(dueTime)) {
    return { field: 'dueTime', message: '请选择有效的截止时间（00:00 至 23:59）。' }
  }
  if (!allowMissingWallTime && !wallMatches(localInstant(dueDate, dueTime), dueDate, dueTime)) {
    return { field: 'dueTime', message: '设备所在时区没有这个本地时刻，请重新选择。' }
  }
  return null
}

export function deadlineError(draft: Deadline): string | null {
  return deadlineIssue(draft)?.message ?? null
}

export function dueClassifier(now: Date): (d: Deadline) => DueGroup {
  const today = localDateKey(now)
  const tomorrow = addLocalDays(now, 1)
  const last = addLocalDays(now, 7)
  const at = now.getTime()
  return ({ dueDate, dueTime }) => {
    if (dueDate === null) return 'undated'
    if (dueDate < today) return 'overdue'
    if (dueDate === today) {
      if (dueTime === null) return 'today'
      const instant = localInstant(dueDate, dueTime)
      return wallMatches(instant, dueDate, dueTime) && instant.getTime() <= at ? 'overdue' : 'today'
    }
    if (dueDate <= tomorrow) return 'tomorrow'
    return dueDate <= last ? 'next7' : 'later'
  }
}

export function dueGroup(d: Deadline, now: Date): DueGroup {
  return dueClassifier(now)(d)
}
