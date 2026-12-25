import { TaskInputError } from './taskInputError.ts'

export type SubtaskTemplate = { id: string; title: string }
export type Subtask = SubtaskTemplate & { completedAt: number | null }

export const maxSubtasks = 100
export const maxSubtaskTitle = 200

function invalid(message: string): never { throw new TaskInputError('subtasks', message) }

function list(raw: unknown): unknown[] {
  if (raw === undefined) return [] // v1/v2 records have no checklist field.
  if (!Array.isArray(raw)) invalid('子任务清单格式异常，未修改原数据。')
  if (raw.length > maxSubtasks) invalid(`每个任务最多添加 ${maxSubtasks} 个子任务。`)
  return raw
}

function validTimestamp(x: unknown): x is number | null {
  return x === null || (typeof x === 'number' && Number.isSafeInteger(x) && x >= 0 && x <= 8.64e15)
}

/** Shared rule for persisted rows, drafts and the ID-free bulk preview. */
export function normalizeSubtaskTitle(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) invalid('子任务标题不能为空。')
  const title = raw.trim()
  if (title.length > maxSubtaskTitle && (title.length > maxSubtaskTitle * 2 || Array.from(title).length > maxSubtaskTitle)) {
    invalid(`每个子任务标题最多 ${maxSubtaskTitle} 个字符。`)
  }
  return title
}

function entry(value: unknown, ids: Set<string>, stored: boolean) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) invalid('子任务数据格式异常。')
  const o = value as Record<string, unknown>
  if (typeof o.id !== 'string' || !o.id.length || o.id !== o.id.trim() || o.id.length > 128 || ids.has(o.id)) {
    invalid('子任务标识缺失、重复或无效，未修改原数据。')
  }
  ids.add(o.id)
  const title = normalizeSubtaskTitle(o.title)
  if (stored && o.title !== title) invalid('已保存的子任务标题格式异常，未修改原数据。')
  return { o, id: o.id, title }
}

/** Verify DB templates, without accepting instance execution state. */
export function normalizeSubtaskTemplates(raw: unknown): SubtaskTemplate[] {
  const seen = new Set<string>()
  return Array.from(list(raw), value => {
    const { o, id, title } = entry(value, seen, true)
    if (Object.keys(o).some(key => key !== 'id' && key !== 'title')) invalid('子任务模板含有不应保存的字段。')
    return { id, title }
  })
}

/** Deep copy and validate the whole snapshot, never filter malformed or sparse entries. */
export function normalizeSubtasks(raw: unknown): Subtask[] {
  const seen = new Set<string>()
  return Array.from(list(raw), value => {
    const { o, id, title } = entry(value, seen, true)
    if (!validTimestamp(o.completedAt) || Object.keys(o).some(key => key !== 'id' && key !== 'title' && key !== 'completedAt')) {
      invalid('子任务完成状态或数据字段异常，未修改原数据。')
    }
    return { id, title, completedAt: o.completedAt }
  })
}

/** Editable draft or existing instance -> normalized title-only template. A caller can
 * submit a Task as its draft; execution stamps must never enter a series template. */
export function subtaskTemplates(items?: readonly SubtaskTemplate[]): SubtaskTemplate[] {
  const seen = new Set<string>()
  return Array.from(list(items), value => {
    const { o, id, title } = entry(value, seen, false)
    if ('completedAt' in o && !validTimestamp(o.completedAt)) invalid('子任务完成状态无效。')
    if (Object.keys(o).some(k => k !== 'id' && k !== 'title' && k !== 'completedAt')) invalid('子任务包含无效字段。')
    return { id, title }
  })
}

export function instantiateSubtasks(items?: readonly SubtaskTemplate[]): Subtask[] {
  return subtaskTemplates(items).map(item => ({ ...item, completedAt: null }))
}

/** Draft comparison: raw text (including pending whitespace), stable identity and
 * order count; a missing legacy array and an empty draft both mean no entries. */
export function sameSubtaskTemplates(a?: readonly SubtaskTemplate[], b?: readonly SubtaskTemplate[]): boolean {
  return (a?.length ?? 0) === (b?.length ?? 0) && (a ?? []).every((v, i) => v.id === b![i].id && v.title === b![i].title)
}

export function subtaskProgress(items?: readonly Subtask[]) {
  const rows = items ?? []
  return { completed: rows.reduce((sum, s) => sum + Number(s.completedAt !== null), 0), total: rows.length }
}

export function reconcileSubtasks(current: readonly Subtask[] | undefined, desired: readonly SubtaskTemplate[] | undefined): Subtask[] {
  const rows = normalizeSubtasks(current)
  if (desired === undefined) return rows
  const byId = new Map(rows.map(s => [s.id, s.completedAt]))
  return subtaskTemplates(desired).map(s => ({ ...s, completedAt: byId.get(s.id) ?? null }))
}

/** A field-only edit keeps instance-only overrides verbatim. An explicit template
 * change applies its full order/titles to this and future instances. Preview and
 * persistence use the same plan; the view can list exactly what is being lost. */
export function previewTemplateChange(current: readonly Subtask[] | undefined,
  oldTemplate: readonly SubtaskTemplate[] | undefined, nextTemplate: readonly SubtaskTemplate[] | undefined) {
  const rows = normalizeSubtasks(current), old = normalizeSubtaskTemplates(oldTemplate)
  const next = nextTemplate === undefined ? old : subtaskTemplates(nextTemplate)
  const changed = !sameSubtaskTemplates(old, next)
  const items = changed ? reconcileSubtasks(rows, next) : rows
  const after = new Map(items.map(item => [item.id, item]))
  const before = new Map(rows.map(item => [item.id, item]))
  const retainedOrder = rows.filter(item => after.has(item.id)).map(item => item.id)
  return {
    changed, items,
    removed: rows.filter(item => !after.has(item.id)),
    added: items.filter(item => !before.has(item.id)).map(({id, title}) => ({id, title})),
    renamed: items.flatMap(item => {
      const previous = before.get(item.id)
      return previous && previous.title !== item.title ? [{ id: item.id, from: previous.title, to: item.title }] : []
    }),
    reordered: items.filter(item => before.has(item.id)).some((item, i) => item.id !== retainedOrder[i]),
  }
}
