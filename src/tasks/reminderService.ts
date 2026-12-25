import { reminderTrigger, type StoredReminderEvent as Ledger } from './reminderModel'
import { bump, readReminderTables, reminderEvents, seriesTable, TaskConflictError, tasks, watchData, writeReminderTables } from './taskWorkspace'
import type { Task } from './taskModel'
import type { RecurrenceSeries } from './recurrenceModel'

export type ReminderEvent = {
  id: string; taskId: string; title: string; dueDate: string; dueTime: string | null
  triggerAt: number; status: 'unread' | 'read' | 'snoozed'; snoozeUntil: number | null
  round: number; revision: number
}
export type ReminderSnapshot = { events: ReminderEvent[]; nextAt: number | null; needsSync: boolean; hasUnclaimed: boolean }

const retention = 30 * 24 * 60 * 60_000
type Data = Awaited<ReturnType<typeof load>>
async function load() {
  // The sparse v4 index keeps all legacy/off-by-default task payloads out of this scan.
  const [planned, ledger] = await Promise.all([tasks.where('reminderVersion').above(0).toArray(), reminderEvents.toArray()])
  const ids = [...new Set(planned.flatMap(t => t.seriesId && t.reminder ? [t.seriesId] : []))]
  const series = await seriesTable.bulkGet(ids)
  return { planned, ledger, series: new Map(series.filter((s): s is RecurrenceSeries => !!s).map(s => [s.id, s])) }
}

function eligible(task: Task, series?: RecurrenceSeries) {
  if (!task.reminder || !task.dueDate || task.completedAt !== null || task.deletedAt !== null || task.skippedAt != null) return false
  return !task.seriesId || (!!series && series.status === 'active' && series.activeTaskId === task.id &&
    series.cursorDate === task.scheduledDate && series.ruleRevision === task.ruleRevision &&
    task.occurrenceKey === [series.id, series.ruleRevision, series.cursorDate].join(':') &&
    (!series.consumedThrough || series.consumedThrough < series.cursorDate))
}

function project(task: Task, e: Ledger): ReminderEvent {
  if (e.status === 'spent' || !task.dueDate) throw new TaskConflictError()
  return { id: [e.taskId, e.planVersion, e.round].join(':'), taskId: task.id, title: task.title,
    dueDate: task.dueDate, dueTime: task.dueTime, triggerAt: e.triggerAt, status: e.status,
    snoozeUntil: e.snoozeUntil, revision: e.revision, round: e.round }
}

function inspect({ planned, series, ledger }: Data, now: number) {
  if (!Number.isFinite(now)) throw new RangeError('无效时钟')
  const old = new Map(ledger.map(e => [e.taskId,e]))
  const changes = new Map<string, Ledger>(), deletes: string[] = []
  const visible: { task: Task; event: Ledger }[] = []
  let nearest = Infinity
  const later = (time: number) => { if (time > now) nearest = Math.min(nearest, time) }
  const update = (e: Ledger) => { changes.set(e.taskId, e); return e }
  for (const task of planned) {
    const prev = old.get(task.id)
    old.delete(task.id)
    const version = task.reminderVersion!
    const matching = prev?.planVersion === version ? prev : undefined
    const at = eligible(task, series.get(task.seriesId ?? '')) ? reminderTrigger(task, task.reminder) : null
    if (at === null) {
      if (matching && task.reminder) {
        // Keep a tiny receipt even if restored later, so undo/reopen cannot re-notify.
        if (matching.status !== 'spent') update({ ...matching, status: 'spent', claimed: true, snoozeUntil: null, updatedAt: now })
      } else if (prev) deletes.push(task.id)
      continue
    }
    let e = matching
    if (!e && at <= now) {
      e = update({ taskId: task.id, planVersion: version, revision: 1, round: 0, status: 'unread',
        triggerAt: at, snoozeUntil: null, claimed: false, updatedAt: now })
    }
    if (!e) { later(at); if (prev) deletes.push(task.id); continue }
    if (e.status === 'spent') continue
    if (e.status === 'snoozed' && e.snoozeUntil !== null) {
      if (e.snoozeUntil <= now) e = update({ ...e, status: 'unread', revision: bump(e.revision), round: e.round === 0 ? 1 : bump(e.round),
        triggerAt: e.snoozeUntil, snoozeUntil: null, claimed: false, updatedAt: now })
      else later(e.snoozeUntil)
    } else if (e.round === 0 && e.status === 'unread' && !e.claimed) {
      // Recalculate an undelivered first alert after a time-zone change; a
      // claimed/read round stays consumed. Snooze times are elapsed durations.
      if (at > now) { later(at); continue }
      if (at !== e.triggerAt) e = update({ ...e, triggerAt: at })
    }
    visible.push({ task, event: e })
  }
  // Never retain deleted tasks or old generations once their owner is gone.
  for (const id of old.keys()) deletes.push(id)
  const history = visible.filter(({event:e}) => e.status === 'read').sort((a,b) =>
    b.event.updatedAt - a.event.updatedAt || a.task.id.localeCompare(b.task.id))
  for (let i = 0; i < history.length; i++) {
    const row = history[i], e = row.event
    if (i >= 200 || e.updatedAt + retention <= now) {
      row.event = update({ ...e, status: 'spent', claimed: true, snoozeUntil: null, updatedAt: now })
    } else later(e.updatedAt + retention)
  }
  const rows = visible.filter(({event}) => event.status !== 'spent').sort((a,b) =>
    b.event.updatedAt - a.event.updatedAt || a.task.id.localeCompare(b.task.id))
  return { rows, changes, deletes, nextAt: Number.isFinite(nearest) ? nearest : null }
}
async function apply(plan: ReturnType<typeof inspect>) {
  if (plan.deletes.length) await reminderEvents.bulkDelete(plan.deletes)
  if (plan.changes.size) await reminderEvents.bulkPut([...plan.changes.values()])
}
export function watchReminders(next: (snapshot: ReminderSnapshot) => void, error: (reason: unknown) => void) {
  return watchData(() => readReminderTables(async () => {
    const p = inspect(await load(), Date.now())
    // Do not make a virtual event visible until its durable write succeeds.
    return { events: p.rows.filter(({event}) => !p.changes.has(event.taskId)).map(({task,event}) => project(task,event)),
      nextAt: p.nextAt, needsSync: !!(p.changes.size || p.deletes.length),
      hasUnclaimed: p.rows.some(({event}) => event.status === 'unread' && !event.claimed && !p.changes.has(event.taskId)) }
  }), next, error)
}
export function reconcileReminders(now?: number) {
  return writeReminderTables(async () => { const data = await load(); await apply(inspect(data, now ?? Date.now())) })
}

export function claimReminders(now?: number): Promise<ReminderEvent[]> {
  return writeReminderTables(async () => {
    const p = inspect(await load(), now ?? Date.now())
    const claimed: ReminderEvent[] = []
    for (const { task, event } of p.rows) if (event.status === 'unread' && !event.claimed) {
      p.changes.set(task.id, { ...event, claimed: true })
      claimed.push(project(task,event))
    }
    await apply(p)
    return claimed
  })
}
type Action = 'read' | 'snooze' | 'cancel' | 'all'
function act(action: Action, selected?: ReminderEvent, now?: number) {
  return writeReminderTables(async () => {
    const data = await load(), at = now ?? Date.now(), p = inspect(data, at)
    let found = false
    for (const { task, event } of p.rows) {
      if (action !== 'all' && (selected?.id !== project(task,event).id || selected.revision !== event.revision)) continue
      if (action === 'cancel' ? event.status !== 'snoozed' : event.status !== 'unread') continue
      found = true
      p.changes.set(task.id, { ...event, revision: bump(event.revision), claimed: true, updatedAt: at,
        snoozeUntil: action === 'snooze' ? at + 10 * 60_000 : null,
        status: action === 'snooze' ? 'snoozed' : action === 'cancel' ? 'unread' : 'read' })
    }
    if (action !== 'all' && !found) throw new TaskConflictError('提醒状态已变化，请在通知中心查看最新记录。')
    await apply(p)
  })
}
export const readReminder = (e: ReminderEvent) => act('read', e)
export const readAllReminders = (now?: number) => act('all', undefined, now)
export const snoozeReminder = (e: ReminderEvent, now?: number) => act('snooze', e, now)
export const cancelSnooze = (e: ReminderEvent, now?: number) => act('cancel', e, now)
