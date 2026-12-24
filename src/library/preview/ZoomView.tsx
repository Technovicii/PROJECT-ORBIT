import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Minus, Plus, Scan } from 'lucide-react'

type Size = { width: number, height: number }
type Props = {
  kind: '图片' | 'PDF'
  size?: Size
  page?: number
  navigation?: ReactNode
  children: (scale: number) => ReactNode
}

type Drag = { pointer: number, x: number, y: number, left: number, top: number }

export function ZoomView({ kind, size, page, navigation, children }: Props) {
  const frame = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const center = useRef({ x: .5, y: .5 })
  const layout = useRef({ width: 0, height: 0 })
  const previousPage = useRef(page)
  const [viewport, setViewport] = useState({ width: 0, height: 0 })
  const [zoom, setZoom] = useState<number>()
  const fit = size && viewport.width && viewport.height
    ? Math.min(1, viewport.width / size.width, viewport.height / size.height) : 1
  const scale = zoom === undefined ? fit : zoom / 100
  const width = Math.max(1, Math.floor((size?.width ?? 1) * scale))
  const height = Math.max(1, Math.floor((size?.height ?? 1) * scale))
  const movable = width > viewport.width || height > viewport.height

  useLayoutEffect(() => {
    const el = frame.current!
    const measure = () => setViewport({ width: el.offsetWidth, height: el.offsetHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  function endDrag() {
    const el = frame.current, current = drag.current
    drag.current = null
    if (!el || !current) return
    delete el.dataset.dragging
    if (el.hasPointerCapture(current.pointer)) el.releasePointerCapture(current.pointer)
  }

  useLayoutEffect(() => {
    window.addEventListener('blur', endDrag)
    return () => {
      window.removeEventListener('blur', endDrag)
      endDrag()
    }
  }, [])

  // The browser clamps each scroll axis. Remember the focal point in document
  // coordinates, independent of raster resolution and scrollbar thickness.
  useLayoutEffect(() => {
    const el = frame.current!
    endDrag()
    if (!size || !viewport.width || !viewport.height) return
    if (previousPage.current !== page) {
      previousPage.current = page
      center.current = { x: .5, y: 0 }
    }
    el.scrollLeft = center.current.x * width - el.clientWidth / 2
    el.scrollTop = center.current.y * height - el.clientHeight / 2
    layout.current = { width: el.clientWidth, height: el.clientHeight }
    rememberCenter(el)
  }, [page, width, height, viewport, size])

  function rememberCenter(el: HTMLElement) {
    center.current = {
      x: (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth,
      y: (el.scrollTop + el.clientHeight / 2) / el.scrollHeight,
    }
  }

  const percent = zoom ?? fit * 100
  return (
    <div className="zoom-view">
      <div className="orb-preview-controls">
        {navigation}
        <div className="zoom-buttons">
          <button type="button" aria-label="适应窗口" title="适应窗口" aria-pressed={zoom === undefined}
            onClick={() => setZoom(undefined)}><Scan />适应</button>
          <button type="button" aria-label="100% 原始比例" title="100% 原始比例" onClick={() => setZoom(100)}>1:1</button>
          <button type="button" aria-label={'缩小' + (kind === 'PDF' ? ' PDF' : kind)}
            disabled={percent <= 25} onClick={() => setZoom((Math.ceil(percent / 25) - 1) * 25)}><Minus /></button>
          <span aria-live="polite">{Math.round(percent)}%</span>
          <button type="button" aria-label={'放大' + (kind === 'PDF' ? ' PDF' : kind)}
            disabled={percent >= 400} onClick={() => setZoom((Math.floor(percent / 25) + 1) * 25)}><Plus /></button>
        </div>
      </div>
      <div ref={frame} className="zoom-frame" tabIndex={0} role="region" aria-label={kind + '画面'}
        data-movable={movable}
        onScroll={event => {
          // A scroll notification may arrive after resize, before ResizeObserver.
          const el = event.currentTarget
          if (layout.current.width === el.clientWidth && layout.current.height === el.clientHeight) rememberCenter(el)
        }}
        onPointerDown={event => {
          if (!movable || !event.isPrimary || event.button !== 0 || event.target === event.currentTarget) return
          const el = event.currentTarget
          event.preventDefault()
          el.focus({ preventScroll: true })
          el.setPointerCapture(event.pointerId)
          el.dataset.dragging = 'true'
          drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, left: el.scrollLeft, top: el.scrollTop }
        }}
        onPointerMove={event => {
          const start = drag.current
          if (!start || start.pointer !== event.pointerId) return
          if (!(event.buttons & 1)) return endDrag()
          const el = event.currentTarget
          el.scrollLeft = start.left + start.x - event.clientX
          el.scrollTop = start.top + start.y - event.clientY
          rememberCenter(el)
        }}
        onLostPointerCapture={event => { if (event.pointerId === drag.current?.pointer) endDrag() }}
        onPointerCancel={event => { if (event.pointerId === drag.current?.pointer) endDrag() }}
        onPointerUp={event => { if (event.pointerId === drag.current?.pointer) endDrag() }}
        onBlur={endDrag}>
        <div className="zoom-sheet" style={{ width, height }}>{children(scale)}</div>
      </div>
    </div>
  )
}
