/** Canvas records belong only to orbit.canvas, never to the task or file databases. */
export interface Board {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  revision: string
  /** Absent on active legacy boards. No migration rewrites old rows. */
  deletedAt?: number
  /** Rotates on trash/restore; unlike revision, scene edits leave this unchanged. */
  lifecycle?: string
  /** Geometry/asset snapshot token. Legacy boards fall back to revision. */
  contentRevision?: string
}
export interface CanvasView { cx: number; cy: number; scale: number }
export const defaultView = (): CanvasView => ({ cx: 0, cy: 0, scale: 1 })

export class CanvasError extends Error {}
export class CanvasUnavailableError extends CanvasError {}
export class CanvasConflictError extends CanvasError {
  constructor() { super('画布已在其他页面修改，本次没有覆盖。请重新加载，或将名称另存为新画布。') }
}
export function normalizedTitle(value: string): string {
  if (typeof value !== 'string') throw new CanvasError('请输入画布名称。')
  const title = value.trim()
  if (!title || [...title].length > 120) throw new CanvasError('画布名称须为 1 至 120 个字符。')
  return title
}
export function validView(value: unknown): value is CanvasView {
  if (typeof value !== 'object' || !value) return false
  const v = value as Partial<CanvasView>
  return Number.isFinite(v.cx) && Number.isFinite(v.cy) &&
    typeof v.scale === 'number' && Number.isFinite(v.scale) && v.scale >= 0.1 && v.scale <= 4
}
export function checkedBoard(row: Board | undefined): Board {
  if (row === undefined) throw new CanvasUnavailableError('找不到这张画布，请返回列表并重试。')
  const validDate = (v: number) => Number.isSafeInteger(v) && v >= 0 && v <= 8.64e15
  if (!row || typeof row.id !== 'string' || !row.id || typeof row.revision !== 'string' || !row.revision ||
    typeof row.title !== 'string' || !row.title.trim() || [...row.title].length > 120 ||
    (row.deletedAt !== undefined && !validDate(row.deletedAt)) ||
    (row.lifecycle !== undefined && (typeof row.lifecycle !== 'string' || !row.lifecycle)) ||
    (row.contentRevision !== undefined && (typeof row.contentRevision !== 'string' || !row.contentRevision)) ||
    !validDate(row.createdAt) || !validDate(row.updatedAt) || row.updatedAt < row.createdAt) {
    throw new CanvasError('画布记录异常，原数据未改动。请重试，不要清除站点数据。')
  }
  return row
}

export function uniqueKey(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')
}
