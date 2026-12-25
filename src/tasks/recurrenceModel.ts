import type { TaskDraft } from './taskModel.ts'

import type { Subtask } from './subtaskModel.ts'

export const maxRecurrenceInterval = 365
export type RecurrenceRule = { endDate: string | null } & (
  | { kind: 'daily'; interval: number }
  | { kind: 'weekdays' }
  | { kind: 'weekly'; interval: number; weekdays: number[] } // Monday=1 … Sunday=7
  | { kind: 'monthly'; interval: number; day: number | 'last' }
  | { kind: 'yearly'; interval: number; month: number; day: number }
)
export type SeriesStatus = 'active' | 'paused' | 'ended'
export type AdvanceReceipt = {
  /** Present when completing the parent also checked its unfinished items. */
  previousSubtasks?: Subtask[]
  seriesId: string
  seriesRevision: number
  previousTaskId: string
  previousRevision: number
  nextTaskId: string | null
  nextRevision: number | null
  previousCursor: string
  previousConsumedThrough?: string | null
  previousStatus: 'active' | 'paused'
}
export type RecurrenceSeries = {
  id: string
  template: TaskDraft
  projectId?: string | null
  rule: RecurrenceRule
  anchorDate: string
  cursorDate: string
  /** Monotonic consumed calendar date across rule edits, restored by a verified undo only. */
  consumedThrough?: string | null
  activeTaskId: string | null
  status: SeriesStatus
  revision: number
  ruleRevision: number
  createdAt: number
  updatedAt: number
  undo?: AdvanceReceipt
}
