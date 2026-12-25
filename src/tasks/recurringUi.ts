import type { RecurrenceSeries } from './recurrenceModel'
import type { Task } from './taskModel'

export type SeriesAction = 'pause' | 'resume' | 'end'
export function planned(date: string | null | undefined, time?: string | null) {
  return date ? `${date} · ${time ?? '全天'}` : '无'
}
export function stamp(value: number | null | undefined) {
  return value == null ? '暂无' : new Date(value).toLocaleString('zh-CN', { hour12: false })
}
export function lastEvent(tasks: readonly Task[], series: RecurrenceSeries, key: 'completedAt' | 'skippedAt') {
  let last: number | undefined
  for (const row of tasks) {
    const value = row[key]
    if (row.seriesId === series.id && row.deletedAt === null && value != null && (last === undefined || value > last)) last = value
  }
  return last
}
