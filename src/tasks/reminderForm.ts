import { maxReminderMinutes, reminderTrigger, sameReminder, type ReminderRule } from './reminderModel'
import type { TaskDraft } from './taskModel'
import { localDateKey } from './taskDates'

type Rule = ReminderRule | null | undefined
export function reminderProblem(rule: Rule) {
  if (rule?.kind === 'minutes' && (!Number.isInteger(rule.minutes) || rule.minutes < 0 || rule.minutes > maxReminderMinutes))
    return '提前量须为 0 至 ' + maxReminderMinutes + ' 的整数分钟。'
  if (rule?.kind === 'allDay' && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(rule.time))
    return '请填写完整的全天提醒时刻。'
  return null
}

export function reminderStamp(ms: number) {
  const d = new Date(ms)
  return localDateKey(d) + ' ' + String(d.getHours()).padStart(2,'0') + ':' + String(d.getMinutes()).padStart(2,'0')
}

/** Only a *new* or rescheduled past trigger requires acknowledgement. */
export function confirmNewPastReminder(draft: TaskDraft, saved?: TaskDraft) {
  if (!draft.reminder || (saved && draft.dueDate === saved.dueDate && draft.dueTime === saved.dueTime &&
      sameReminder(draft.reminder, saved.reminder))) return true
  const time = reminderTrigger(draft, draft.reminder)
  return time === null || time > Date.now() ||
    window.confirm('提醒时间 ' + reminderStamp(time) + ' 已过。确认保存并立即提醒？取消可返回修改。')
}
