import { localPoint, panBy, pinchView, usableSize, wheelMotion, zoomAt } from './viewport'
import type { CanvasView, Point, Size } from './viewport'

const controls = 'input,textarea,select,button,a[href],summary,[contenteditable]:not([contenteditable="false"]),[data-canvas-interactive]'
const modal = () => !!document.querySelector('dialog:modal,[aria-modal="true"]:not([hidden])')
type InputHost = {
  view(): CanvasView
  change(next: CanvasView): void
  measure(size: Size): void
  indicate(dragging: boolean, spaceHeld: boolean): void
  commit(): void
  zoomBy(factor: number): void
  resetScale(): void
  resetOrigin(): void
}

// Native listeners are limited to the focused/pointed surface. No window wheel, touch or keyboard hijacking.
export function attachCanvasInput(surface: HTMLElement, host: InputHost) {
  const scope = new AbortController()
  const opts = { signal: scope.signal }
  const points = new Map<number, Point>()
  let activeType = '', mouseMask = 0, space = false, wheelEnd: number | undefined
  const indicate = () => host.indicate(points.size > 0, space)
  const getRect = () => {
    const rect = surface.getBoundingClientRect()
    host.measure(rect)
    return rect
  }
  const client = (e: PointerEvent | WheelEvent) => ({ x: e.clientX, y: e.clientY })
  const fromControl = (e: Event) => e.target instanceof Element && !!e.target.closest(controls)
  function finishPointer(id: number) {
    if (!points.delete(id)) return
    if (surface.hasPointerCapture(id)) surface.releasePointerCapture(id)
    // The remaining fingers retain their latest client positions as the next event's baseline.
    if (!points.size) { activeType = ''; mouseMask = 0; host.commit() }
    indicate()
  }
  function reset(commit = true) {
    const ids = Array.from(points.keys())
    points.clear()
    for (const id of ids) if (surface.hasPointerCapture(id)) surface.releasePointerCapture(id)
    activeType = ''; mouseMask = 0; space = false
    window.clearTimeout(wheelEnd)
    indicate()
    if (commit) host.commit()
  }

  surface.addEventListener('pointerdown', e => {
    if (fromControl(e) || e.defaultPrevented || modal() || (points.size && e.pointerType !== activeType)) return
    if (e.pointerType !== 'touch' && (points.size > 0 || (e.button !== 0 && e.button !== 1))) return
    if (!usableSize(getRect())) return
    // A capture failure for a live pointer must not leave an untracked drag active.
    try { surface.setPointerCapture(e.pointerId) } catch { return }
    surface.focus({ preventScroll: true })
    points.set(e.pointerId, client(e)); activeType = e.pointerType; mouseMask = e.button === 1 ? 4 : 1
    e.preventDefault()
    indicate()
  }, opts)
  function motion(e: PointerEvent) {
    const prior = points.get(e.pointerId)
    if (!prior) return
    if (activeType !== 'touch' && !(e.buttons & mouseMask) && e.type === 'pointermove') { finishPointer(e.pointerId); return }
    const next = client(e)
    if (next.x === prior.x && next.y === prior.y) return
    const rect = getRect()
    if (!usableSize(rect)) { reset(); return }
    const oldPair = Array.from(points.values()).slice(0, 2)
    points.set(e.pointerId, next)
    if (points.size === 1) {
      host.change(panBy(host.view(), { x: next.x - prior.x, y: next.y - prior.y }))
    } else {
      const pair = Array.from(points.values()).slice(0, 2)
      const [oldA, oldB, a, b] = [...oldPair, ...pair].map(p => localPoint(p, rect))
      if (oldA && oldB && a && b) host.change(pinchView(host.view(), rect, oldA, oldB, a, b))
    }
  }
  surface.addEventListener('pointermove', motion, opts)
  surface.addEventListener('pointerup', e => { motion(e); finishPointer(e.pointerId) }, opts)
  surface.addEventListener('pointercancel', e => finishPointer(e.pointerId), opts)
  surface.addEventListener('lostpointercapture', e => finishPointer(e.pointerId), opts)
  surface.addEventListener('auxclick', e => { if (e.button === 1 && !fromControl(e)) e.preventDefault() }, opts)
  surface.addEventListener('wheel', e => {
    if (e.defaultPrevented || fromControl(e) || modal() || e.metaKey || e.altKey) return
    const rect = getRect(), anchor = localPoint(client(e), rect), action = wheelMotion(e, rect)
    if (!anchor || !action) return
    e.preventDefault()
    host.change('pan' in action ? panBy(host.view(), action.pan) : zoomAt(host.view(), rect, anchor, action.factor))
    window.clearTimeout(wheelEnd)
    wheelEnd = window.setTimeout(() => host.commit(), 180)
  }, { ...opts, passive: false })
  surface.addEventListener('keydown', e => {
    if (e.target !== surface || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.keyCode === 229 || modal()) return
    if (e.key === 'Escape') { reset(); return }
    if (e.code === 'Space' || e.key === ' ') { space = true; indicate(); e.preventDefault(); return }
    const step = e.shiftKey ? 192 : 64
    const shifts: Record<string, Point> = {
      ArrowLeft: { x: step, y: 0 }, ArrowRight: { x: -step, y: 0 },
      ArrowUp: { x: 0, y: step }, ArrowDown: { x: 0, y: -step },
    }
    if (Object.hasOwn(shifts, e.key)) host.change(panBy(host.view(), shifts[e.key]))
    else if (e.key === '+' || e.key === '=') host.zoomBy(1.25)
    else if (e.key === '-') host.zoomBy(0.8)
    else if (e.key === '0') host.resetScale()
    else if (e.key === 'Home') host.resetOrigin()
    else return
    e.preventDefault()
  }, opts)
  surface.addEventListener('keyup', e => {
    if (e.code === 'Space' || e.key === ' ') { space = false; indicate() }
    if (e.key.startsWith('Arrow')) host.commit()
  }, opts)
  surface.addEventListener('blur', () => reset(), opts)
  window.addEventListener('blur', () => reset(), opts)
  document.addEventListener('visibilitychange', () => { if (document.hidden) reset() }, opts)
  const observer = new ResizeObserver(() => { getRect() })
  observer.observe(surface)
  getRect()
  return () => { scope.abort(); observer.disconnect(); reset(false) }
}
