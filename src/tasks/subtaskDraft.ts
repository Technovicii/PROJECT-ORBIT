import type { SubtaskTemplate } from './subtaskModel'

/** An empty new input is a placeholder, not a deletion of a persisted item. */
export function submittedRows(rows: readonly SubtaskTemplate[] = [], saved: readonly SubtaskTemplate[] = []) {
  const old = new Set(saved.map(item => item.id))
  return rows.filter(item => item.title.trim() || old.has(item.id))
}
