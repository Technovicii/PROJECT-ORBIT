import type { CanvasView } from './model'
export type { CanvasView } from './model'

export type Point = { x: number; y: number }
export type Size = { width: number; height: number }
export const INITIAL_VIEW: Readonly<CanvasView> = Object.freeze({ cx: 0, cy: 0, scale: 1 })
export const MIN_SCALE = 0.1
export const MAX_SCALE = 4

const finite = Number.isFinite
const pointOK = (p: Point) => finite(p.x) && finite(p.y)
const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n))
export const usableSize = (s: Size) => finite(s.width) && finite(s.height) && s.width > 0 && s.height > 0
export const usableView = (v: CanvasView) => finite(v.cx) && finite(v.cy) && finite(v.scale)
  && finite(v.cx * v.scale) && finite(v.cy * v.scale) && v.scale >= MIN_SCALE && v.scale <= MAX_SCALE
export const sameView = (a: CanvasView, b: CanvasView) => a.cx === b.cx && a.cy === b.cy && a.scale === b.scale

export function localPoint(client: Point, rect: { left: number; top: number }): Point | null {
  const local = { x: client.x - rect.left, y: client.y - rect.top }
  return pointOK(local) ? local : null
}

export function worldToScreen(p: Point, v: CanvasView, s: Size): Point | null {
  if (!usableView(v) || !usableSize(s)) return null
  const pos = { x: (p.x - v.cx) * v.scale + s.width / 2, y: (p.y - v.cy) * v.scale + s.height / 2 }
  return pointOK(pos) ? pos : null
}

export function screenToWorld(p: Point, v: CanvasView, s: Size): Point | null {
  if (!usableView(v) || !usableSize(s)) return null
  const pos = { x: v.cx + (p.x - s.width / 2) / v.scale, y: v.cy + (p.y - s.height / 2) / v.scale }
  return pointOK(pos) ? pos : null
}

export function visibleBounds(v: CanvasView, s: Size) {
  const low = screenToWorld({ x: 0, y: 0 }, v, s)
  const high = screenToWorld({ x: s.width, y: s.height }, v, s)
  return low && high ? { left: low.x, top: low.y, right: high.x, bottom: high.y } : null
}

// A pan delta describes screen content motion, not a change of camera coordinates.
export function panBy(v: CanvasView, delta: Point): CanvasView {
  if (!usableView(v) || !pointOK(delta)) return v
  const next = { ...v, cx: v.cx - delta.x / v.scale, cy: v.cy - delta.y / v.scale }
  return usableView(next) ? next : v
}

// The world point under "from" is carried to "to"; the same formula handles moving pinch midpoints.
export function zoomAt(v: CanvasView, s: Size, from: Point, factor: number, to = from): CanvasView {
  if (!usableView(v) || !usableSize(s) || !pointOK(from) || !pointOK(to) || !finite(factor) || factor <= 0) return v
  const scale = clamp(v.scale * factor, MIN_SCALE, MAX_SCALE)
  if (scale === v.scale) return panBy(v, { x: to.x - from.x, y: to.y - from.y })
  // Compute the small change before adding to a distant camera coordinate.
  const next = {
    cx: v.cx + ((from.x - s.width / 2) / v.scale - (to.x - s.width / 2) / scale),
    cy: v.cy + ((from.y - s.height / 2) / v.scale - (to.y - s.height / 2) / scale),
    scale,
  }
  return usableView(next) ? next : v
}

export function worldTransform(v: CanvasView, s: Size): string {
  const origin = worldToScreen({ x: 0, y: 0 }, v, s)
  return origin ? `matrix(${v.scale},0,0,${v.scale},${origin.x},${origin.y})` : 'none'
}

const modulo = (n: number, step: number) => ((n % step) + step) % step
// Screen phase of the first grid intersection. Rendering offsets centered tiles by half a period.
// Only power-of-two subdivisions are used: every tier remains aligned to the world grid.
export function gridMetrics(v: CanvasView, s: Size) {
  const origin = worldToScreen({ x: 0, y: 0 }, v, s)
  if (!origin) return null
  const worldStep = 24 * 2 ** Math.ceil(Math.log2(16 / (24 * v.scale)))
  const spacing = worldStep * v.scale
  return { spacing, worldStep, x: modulo(origin.x, spacing), y: modulo(origin.y, spacing) }
}

export type WheelInput = { deltaMode: number; deltaX: number; deltaY: number; shiftKey: boolean; ctrlKey: boolean }
export function wheelMotion(e: WheelInput, size: Size): { pan: Point } | { factor: number } | null {
  if (!usableSize(size) || !finite(e.deltaX) || !finite(e.deltaY) || !(e.deltaX || e.deltaY)) return null
  const line = 16
  const dx = e.deltaX * (e.deltaMode === 1 ? line : e.deltaMode === 2 ? size.width : 1)
  const dy = e.deltaY * (e.deltaMode === 1 ? line : e.deltaMode === 2 ? size.height : 1)
  if (!finite(dx) || !finite(dy)) return null
  // WheelEvent never identifies the physical device. Shift is a pan override; Ctrl is a zoom override.
  const coarse = e.deltaMode !== 0 || (dx === 0 && Number.isInteger(dy) && Math.abs(dy) >= 48)
  if (dy !== 0 && (e.ctrlKey || (!e.shiftKey && coarse))) {
    return { factor: Math.exp(clamp(-dy * (e.ctrlKey ? 0.009 : 0.002), -1, 1)) }
  }
  return { pan: e.shiftKey && dx === 0 ? { x: -dy, y: 0 } : { x: -dx, y: -dy } }
}

export function pinchView(v: CanvasView, s: Size, oldA: Point, oldB: Point, a: Point, b: Point) {
  const mid = (p: Point, q: Point) => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 })
  const distance = (p: Point, q: Point) => Math.hypot(p.x - q.x, p.y - q.y)
  const before = distance(oldA, oldB), after = distance(a, b)
  // When contacts briefly coincide, treat the event as a translation, not a zero/infinite zoom.
  return zoomAt(v, s, mid(oldA, oldB), before >= 1 && after >= 1 ? after / before : 1, mid(a, b))
}
