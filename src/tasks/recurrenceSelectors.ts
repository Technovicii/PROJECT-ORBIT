import type { RecurrenceSeries } from './recurrenceModel.ts'
import type { Task } from './taskModel.ts'

/** All real, visible completed/skipped instances, newest action first. No generated preview rows. */
export function selectSeriesHistory(tasks: readonly Task[], seriesId: string): Task[] {
  const stamp = (t: Task) => t.completedAt ?? t.skippedAt ?? -Infinity
  return tasks.filter(t => t.seriesId === seriesId && t.deletedAt === null && (t.completedAt !== null || t.skippedAt != null))
    .sort((a,b) => stamp(b)-stamp(a) || a.id.localeCompare(b.id))
}

export function selectSeries(series: readonly RecurrenceSeries[], term: string, status: RecurrenceSeries['status']|'all') {
  const q = term.trim().toLowerCase()
  return series.filter(s => (status === 'all' || s.status === status)
    && (!q || s.template.title.toLowerCase().includes(q) || s.template.notes.toLowerCase().includes(q)))
    .sort((a,b) => b.updatedAt-a.updatedAt || a.id.localeCompare(b.id))
}
