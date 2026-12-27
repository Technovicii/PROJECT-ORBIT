import { useLayoutEffect, useRef, useState } from 'react'
import { attachCanvasInput } from './input'
import type { ElementInput, NodeGesture } from './elementInteraction'
import type { EdgePreview } from './edgeInteraction'
import type { WorldBounds } from './nodeGeometry'
import { gridMetrics, INITIAL_VIEW, MAX_SCALE, MIN_SCALE, localPoint, sameView, screenToWorld, usableSize, usableView, zoomAt } from './viewport'
import type { CanvasView, Point, Size } from './viewport'

type Options = {
  onInputError(error: unknown): void
  initialView: CanvasView
  onChange(view: CanvasView): void
  onCommit(): void
  elements?: ElementInput
}
type Frame = { view: CanvasView; size: Size; interacting: boolean; spaceHeld: boolean; gestureActive: boolean; edgeGestureActive:boolean; preview: NodeGesture | null; edgePreview:EdgePreview|null; hoverNodeId:string|null }
type Commands = { zoomBy(factor: number): void; resetScale(): void; resetOrigin(): void; flush(): void; cancelGesture(): void; centerOn(point: Point): void; previewCenterOn(point:Point):void; fitView(view:CanvasView):void; fitWorldRect(bounds:WorldBounds,padding?:number):void }

// Mount a fresh hook per board ID; updates to callback identity never detach active pointers.
export function useCanvasViewport({ onInputError, initialView, onChange, onCommit, elements }: Options) {
  const surfaceRef = useRef<HTMLDivElement>(null)
  const commands = useRef<Commands | null>(null)
  const callbacks = useRef({ onChange, onCommit, elements, onInputError })
  useLayoutEffect(() => { callbacks.current = { onChange, onCommit, elements, onInputError } }, [onChange, onCommit, elements, onInputError])
  const [frame, render] = useState<Frame>(() => ({
    view: usableView(initialView) ? { ...initialView } : { ...INITIAL_VIEW },
    size: { width: 0, height: 0 }, interacting: false, spaceHeld: false, gestureActive: false, edgeGestureActive:false, preview: null, edgePreview:null, hoverNodeId:null,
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
      fitView(view){change(view);flush()},
      fitWorldRect(bounds,padding=80){
        const {size}=latest.current
        const w=Math.max(1,bounds.right-bounds.left),h=Math.max(1,bounds.bottom-bounds.top)
        const scale=Math.min(MAX_SCALE,Math.max(MIN_SCALE,Math.min(Math.max(1,size.width-padding*2)/w,Math.max(1,size.height-padding*2)/h)))
        change({cx:(bounds.left+bounds.right)/2,cy:(bounds.top+bounds.bottom)/2,scale});flush()
      },
      centerOn(point) { change({ ...latest.current.view, cx: point.x, cy: point.y }); flush() },
      previewCenterOn(point){change({...latest.current.view,cx:point.x,cy:point.y})},
      resetScale() { change({ ...latest.current.view, scale: 1 }); flush() },
      resetOrigin() { change({ ...INITIAL_VIEW }); flush() },
      flush,
      cancelGesture: () => input.cancel(),
    }
    commands.current = api
    const input = attachCanvasInput(el, {
      onInputError: error => callbacks.current.onInputError(error),
      ...api, commit: flush, change, view: () => latest.current.view,
      elements: () => callbacks.current.elements,
      gesture(gestureActive, preview) { update({ gestureActive, preview }) },
      edgeGesture(edgeGestureActive,edgePreview,hoverNodeId){update({edgeGestureActive,edgePreview,hoverNodeId})},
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
      input.detach()
      if (raf !== null) cancelAnimationFrame(raf)
    }
  }, [])
  const grid = gridMetrics(frame.view, frame.size)
  return {
    ...frame, gestureActive:frame.gestureActive||frame.edgeGestureActive, surfaceRef,
    getView: () => latest.current.view,
    getGesture: () => latest.current.preview ?? latest.current.edgePreview,
    worldFromClient: (point: Point) => {
      const rect=surfaceRef.current?.getBoundingClientRect()
      const local=rect && localPoint(point,rect)
      return local && rect ? screenToWorld(local,latest.current.view,rect) : null
    },
    zoomBy: (factor: number) => commands.current?.zoomBy(factor),
    resetScale: () => commands.current?.resetScale(),
    resetOrigin: () => commands.current?.resetOrigin(),
    flush: () => commands.current?.flush(),
    cancelGesture: () => commands.current?.cancelGesture(),
    fitView:(view:CanvasView)=>commands.current?.fitView(view),
    fitWorldRect:(bounds:WorldBounds,padding?:number)=>commands.current?.fitWorldRect(bounds,padding),
    centerOn: (point: Point) => commands.current?.centerOn(point),
    previewCenterOn:(point:Point)=>commands.current?.previewCenterOn(point),
    gridStyle: grid ? {
      backgroundSize: `${grid.spacing}px ${grid.spacing}px`,
      backgroundPosition: `${grid.x - grid.spacing / 2}px ${grid.y - grid.spacing / 2}px`,
    } : {},
  }
}
