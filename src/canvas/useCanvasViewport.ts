import { useLayoutEffect, useRef, useState } from 'react'
import { attachCanvasInput } from './input'
import { gridMetrics, INITIAL_VIEW, sameView, usableSize, usableView, zoomAt } from './viewport'
import type { CanvasView, Size } from './viewport'

type Options = {
  initialView: CanvasView
  onChange(view: CanvasView): void
  onCommit(): void
}
type Frame = { view: CanvasView; size: Size; interacting: boolean; spaceHeld: boolean }
type Commands = { zoomBy(factor: number): void; resetScale(): void; resetOrigin(): void; flush(): void }

// Mount a fresh hook per board ID; updates to callback identity never detach active pointers.
export function useCanvasViewport({ initialView, onChange, onCommit }: Options) {
  const surfaceRef = useRef<HTMLDivElement>(null)
  const commands = useRef<Commands | null>(null)
  const callbacks = useRef({ onChange, onCommit })
  useLayoutEffect(() => { callbacks.current = { onChange, onCommit } }, [onChange, onCommit])
  const [frame, render] = useState<Frame>(() => ({
    view: usableView(initialView) ? { ...initialView } : { ...INITIAL_VIEW },
    size: { width: 0, height: 0 }, interacting: false, spaceHeld: false,
  }))
  const latest = useRef(frame)
  useLayoutEffect(() => {
    const el = surfaceRef.current
    if (!el) return
    let raf: number | null = null, changed = false, mounted = true
    function update(patch: Partial<Frame>) {
      latest.current = { ...latest.current, ...patch }
      if (mounted && raf === null) raf = requestAnimationFrame(() => { raf = null; render(latest.current) })
    }
    function change(view: CanvasView) {
      if (!usableSize(latest.current.size) || !usableView(view) || sameView(latest.current.view, view)) return
      changed = true
      update({ view })
      // Pass the latest local intent synchronously, even when navigating before the next paint.
      callbacks.current.onChange(view)
    }
    function flush() {
      if (!changed) return
      changed = false
      callbacks.current.onCommit()
    }
    const api: Commands = {
      zoomBy(factor) {
        const { view, size } = latest.current
        change(zoomAt(view, size, { x: size.width / 2, y: size.height / 2 }, factor)); flush()
      },
      resetScale() { change({ ...latest.current.view, scale: 1 }); flush() },
      resetOrigin() { change({ ...INITIAL_VIEW }); flush() },
      flush,
    }
    commands.current = api
    const detach = attachCanvasInput(el, {
      ...api, commit: flush, change, view: () => latest.current.view,
      measure(s) {
        const { size } = latest.current
        if (size.width !== s.width || size.height !== s.height) update({ size: { width: s.width, height: s.height } })
      },
      indicate(interacting, spaceHeld) {
        if (latest.current.interacting !== interacting || latest.current.spaceHeld !== spaceHeld) update({ interacting, spaceHeld })
      },
    })
    // StrictMode may have cancelled the first measurement frame during its cleanup probe.
    update({})
    return () => {
      mounted = false
      commands.current = null
      detach()
      if (raf !== null) cancelAnimationFrame(raf)
    }
  }, [])
  const grid = gridMetrics(frame.view, frame.size)
  return {
    ...frame, surfaceRef,
    zoomBy: (factor: number) => commands.current?.zoomBy(factor),
    resetScale: () => commands.current?.resetScale(),
    resetOrigin: () => commands.current?.resetOrigin(),
    flush: () => commands.current?.flush(),
    gridStyle: grid ? {
      backgroundSize: `${grid.spacing}px ${grid.spacing}px`,
      backgroundPosition: `${grid.x - grid.spacing / 2}px ${grid.y - grid.spacing / 2}px`,
    } : {},
  }
}
