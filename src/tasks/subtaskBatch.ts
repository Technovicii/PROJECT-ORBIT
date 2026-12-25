import { submittedRows } from './subtaskDraft.ts'
import { maxSubtasks, normalizeSubtaskTitle, type SubtaskTemplate } from './subtaskModel.ts'
import { TaskInputError } from './taskInputError.ts'

export type BatchEntry = { line: number; title: string; duplicate: boolean; error?: string }
export type SubtaskBatchPreview = {
  entries: BatchEntry[]
  remaining: number
  total: number
  valid: boolean
}

// Require a separator after the prefix: "3.14", "-标题", "[x]正文" are text.
// Don't trim the end first: "- " is a marker without a title, unlike literal "-".
const marker = /^(?:[-+*•](?:\s+\[[ xX]\])?|\[[ xX]\]|\d+[.)、])\s+/u
const emptyCheckboxBullet = /^[-+*•]\s+\[[ xX]\]$/u

/** Parse without minting IDs or changing the draft. line is the physical 1-based
 * source line, even after blank lines. Duplicates are advisory, never filtered. */
export function previewSubtaskBatch(text: string, stripMarkers: boolean,
  rows: readonly SubtaskTemplate[], saved: readonly SubtaskTemplate[] = []): SubtaskBatchPreview {
  const existing = submittedRows(rows, saved)
  const remaining = Math.max(0, maxSubtasks - existing.length)
  const counts = new Map<string, number>()
  const count = (title: string) => counts.set(title, (counts.get(title) ?? 0) + 1)
  for (const row of existing) count(row.title.trim())
  const entries: BatchEntry[] = []
  for (const [index, raw] of text.split(/\r\n|[\r\n]/u).entries()) {
    const start = raw.trimStart()
    if (!start) continue
    const title = (stripMarkers
      ? (emptyCheckboxBullet.test(start) ? '' : start.replace(marker, ''))
      : start).trim()
    const errors: string[] = []
    try { normalizeSubtaskTitle(title) } catch (error) {
      if (!(error instanceof TaskInputError)) throw error
      errors.push(title ? error.message : '该行只有列表标记，请补充子任务标题。')
    }
    if (entries.length >= remaining) errors.push(`超过每个任务 ${maxSubtasks} 项的上限，剩余名额 ${remaining} 项。`)
    entries.push({ line: index + 1, title, duplicate: false, ...(errors.length && { error: errors.join(' ') }) })
    if (title) count(title)
  }
  for (const entry of entries) entry.duplicate = !!entry.title && (counts.get(entry.title) ?? 0) > 1
  return { entries, remaining, total: existing.length + entries.length,
    valid: entries.length > 0 && entries.every(entry => !entry.error) }
}

/** Confirm a fresh preview as one draft operation; never add a valid prefix
 * of an invalid batch. Snapshots are separate from the live row objects. */
export function appendSubtaskBatch(rows: readonly SubtaskTemplate[], preview: SubtaskBatchPreview,
  newId: () => string): { rows: SubtaskTemplate[]; receipt: SubtaskTemplate[] } | null {
  if (!preview.valid || submittedRows(rows).length + preview.entries.length > maxSubtasks) return null
  const seen = new Set(rows.map(row => row.id))
  const additions: SubtaskTemplate[] = []
  for (const { title } of preview.entries) {
    const id = newId()
    if (!id || id !== id.trim() || id.length > 128 || seen.has(id)) return null
    seen.add(id)
    additions.push({ id, title })
  }
  return { rows: [...rows, ...additions], receipt: additions.map(item => ({ ...item })) }
}

type DraftRow = SubtaskTemplate & { completedAt?: number | null }

/** Reordering isn't editing. A renamed, removed, or newly checked batch member
 * is a real change; content outside the submitted batch never affects undo. */
export function batchWasEdited(rows: readonly DraftRow[], receipt: readonly DraftRow[]): boolean {
  const current = new Map(rows.map(item => [item.id, item]))
  return receipt.some(item => {
    const row = current.get(item.id)
    return !row || row.title !== item.title || (row.completedAt ?? null) !== (item.completedAt ?? null)
  })
}

export function removeSubtaskBatch<T extends SubtaskTemplate>(rows: readonly T[],
  receipt: readonly SubtaskTemplate[]): T[] {
  const ids = new Set(receipt.map(item => item.id))
  return rows.filter(item => !ids.has(item.id))
}

/** A single stable-ID insertion applies to pointer, keyboard and click paths.
 * Stale IDs or a drop back in place cannot overwrite any other row. */
export function moveSubtaskById<T extends { id: string }>(rows: readonly T[], movedId: string,
  anchorId: string, side: 'before' | 'after'): T[] {
  const result = [...rows]
  const from = result.findIndex(row => row.id === movedId)
  const anchor = result.findIndex(row => row.id === anchorId)
  if (from < 0 || anchor < 0 || from === anchor) return result
  const insertion = anchor + Number(side === 'after') - Number(from < anchor)
  if (insertion !== from) result.splice(insertion, 0, ...result.splice(from, 1))
  return result
}
