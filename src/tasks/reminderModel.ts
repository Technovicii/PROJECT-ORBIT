import { deadlineIssue, deadlineWarning } from './taskDates.ts'

export type ReminderRule =
  | { kind: 'minutes'; minutes: number }
  | { kind: 'dayBefore' }
  | { kind: 'allDay'; daysBefore: 0 | 1; time: string }

export const maxReminderMinutes = 525600
type Deadline = { dueDate: string | null; dueTime: string | null }
const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/
export function validReminder(rule: unknown): rule is ReminderRule {
  if (!rule || typeof rule !== 'object' || !('kind' in rule)) return false
  if (rule.kind === 'dayBefore') return true
  if (rule.kind === 'minutes') return 'minutes' in rule && typeof rule.minutes === 'number' &&
    Number.isInteger(rule.minutes) && rule.minutes >= 0 && rule.minutes <= maxReminderMinutes
  return rule.kind === 'allDay' && 'daysBefore' in rule && (rule.daysBefore === 0 || rule.daysBefore === 1)
    && 'time' in rule && typeof rule.time === 'string' && timePattern.test(rule.time)
}

export function sameReminder(a?: ReminderRule | null, b?: ReminderRule | null): boolean {
  if (!a || !b) return !a && !b
  if (a.kind === 'minutes') return b.kind === a.kind && a.minutes === b.minutes
  if (a.kind === 'allDay') return b.kind === a.kind && a.daysBefore === b.daysBefore && a.time === b.time
  return a.kind === b.kind
}

// UTC here is only a Gregorian calendar coordinate. Resolve the resulting local
// wall time afterwards: a calendar day spans 23/25 hours across DST, not 1440 minutes.
function wall(day: string, time: string, delta = 0) {
  const civil = new Date(day + 'T12:00:00Z')
  civil.setUTCDate(civil.getUTCDate() + delta)
  const datePart = civil.toISOString().split('T')[0]
  return new Date(datePart + 'T' + time + ':00').getTime()
}

/** Pure shared preview/scheduler calculation, in the device's current time zone.
 * Repeated wall times use the first occurrence. A saved timed deadline that
 * disappears uses the existing all-day policy (overdue at next local midnight).
 * For an all-day reminder whose chosen local clock hour disappears, JS's
 * compatible disambiguation moves that reminder forward by the clock gap. */
export function reminderTrigger(deadline: Deadline, rule?: ReminderRule | null): number | null {
  const { dueDate, dueTime } = deadline
  if (!dueDate || !validReminder(rule) || deadlineIssue(deadline, true)) return null
  if (dueTime === null) return rule.kind === 'allDay' ? wall(dueDate, rule.time, -rule.daysBefore) : null
  if (rule.kind === 'allDay') return null
  const fallback = deadlineWarning(deadline) !== null
  if (rule.kind === 'dayBefore') return wall(dueDate, fallback ? '00:00' : dueTime, fallback ? 0 : -1)
  return wall(dueDate, fallback ? '00:00' : dueTime, fallback ? 1 : 0) - rule.minutes * 60_000
}

export type StoredReminderEvent = {
  taskId: string; planVersion: number; round: number; revision: number
  status: 'unread' | 'read' | 'snoozed' | 'spent'
  triggerAt: number; snoozeUntil: number | null; claimed: boolean; updatedAt: number
}
