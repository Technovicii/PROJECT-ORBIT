import { deadlineWarning, dueClassifier } from '../tasks/taskDates'
import type { ReminderEvent } from '../tasks/reminderService'

export function deadlineText(e: ReminderEvent) {
  return `${e.dueDate} ${e.dueTime || '全天'}`
}
export function stamp(at: number) {
  return new Date(at).toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false })
}
export function overdue(e: ReminderEvent, now: number) {
  return dueClassifier(new Date(now))(e) === 'overdue'
}
function duration(ms: number) {
  const minutes = Math.max(1, Math.ceil(Math.abs(ms) / 60_000))
  if (minutes % 1440 === 0) return `${minutes / 1440} 天`
  if (minutes % 60 === 0) return `${minutes / 60} 小时`
  return `${minutes} 分钟`
}
export function relativeDeadline(e: ReminderEvent, now: number) {
  const late = overdue(e, now)
  if (deadlineWarning(e)) return late ? '已逾期 · 当地时刻已变化' : '当地时刻已变化，按全天处理'
  if (!e.dueTime) return late ? '已逾期 · 全天任务' : '全天任务提醒'
  const at = new Date(e.dueDate+'T'+e.dueTime+':00').valueOf()
  if (at <= now && now-at < 60_000) return '已到截止时刻'
  return late ? '已逾期 '+duration(now-at) : '还有 '+duration(at-now)
}
