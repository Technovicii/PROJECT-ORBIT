import { boxOf, createBox, createTool, hitNode, isResizeHandle, moveBox, resizeBox } from './nodeGeometry'
import type { CanvasTool, CreateTool, NodeBox, ResizeHandle } from './nodeGeometry'
import type { CanvasNode } from './nodes'
import { screenToWorld } from './viewport'
import type { CanvasView, Point, Size } from './viewport'

export type NodeGesture =
  | { type: 'create'; kind: CreateTool; box: NodeBox }
  | { type: 'move' | 'resize'; id: string; node: CanvasNode; box: NodeBox }

export type ElementInput = {
  getTool(): CanvasTool
  getSelected(): string | null
  nodes(): readonly CanvasNode[]
  onSelect(id: string | null): void
  commit(action: NodeGesture): void
  edit(id: string): void
  keyboard(event: KeyboardEvent): boolean
  contextMenu(id: string | null, local: Point): void
  canStart?(): boolean
  escape?(gestureActive: boolean): boolean
}

type Basis = { local: Point; world: Point; threshold: number; dragged: boolean }
type Active = Basis & (
  { kind: 'create'; tool: CreateTool } |
  { kind: 'move'; node: CanvasNode } |
  { kind: 'resize'; node: CanvasNode; handle: ResizeHandle }
)

export function elementController(
  adapter: () => ElementInput | undefined,
  indicate: (active: boolean, preview: NodeGesture | null) => void,
) {
  let active: Active | null = null, preview: NodeGesture | null = null
  const next = (draft: NodeGesture | null) => { preview = draft; indicate(!!active, draft) }
  function clear() { active = null; next(null) }
  function start(e: PointerEvent, local: Point, view: CanvasView, size: Size, forceHand: boolean) {
    const a = adapter(), world = screenToWorld(local, view, size)
    if (!a || !world || forceHand || a.getTool() === 'hand') return 'pan'
    if (a.canStart?.() === false) return 'ignore'
    const basis: Basis = { local, world, threshold: e.pointerType === 'touch' ? 7 : 4, dragged: false }
    if (a.getTool() === 'select') {
      const handleTarget = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-canvas-resize]') : null
      const handle = handleTarget?.dataset.canvasResize
      const id = handleTarget?.closest<HTMLElement>('[data-canvas-node-id]')?.dataset.canvasNodeId
      const resizeNode = isResizeHandle(handle) ? a.nodes().find(n => n.id === (id ?? a.getSelected())) : undefined
      if (resizeNode && isResizeHandle(handle)) {
        active = { ...basis, kind: 'resize', node: resizeNode, handle }
        a.onSelect(resizeNode.id)
      } else {
        const node = hitNode(a.nodes(), world, view.scale, e.pointerType === 'touch')
        a.onSelect(node?.id ?? null)
        if (!node) return 'pan'
        active = { ...basis, kind: 'move', node }
      }
    } else {
      const tool = a.getTool()
      if (!createTool(tool)) return 'ignore'
      active = { ...basis, kind: 'create', tool }
    }
    next(null)
    return 'element'
  }
  function move(local: Point, view: CanvasView, size: Size, shift: boolean) {
    if (!active) return
    const world = screenToWorld(local, view, size)
    if (!world) return
    const delta = { x: world.x - active.world.x, y: world.y - active.world.y }
    active.dragged ||= Math.hypot(local.x - active.local.x, local.y - active.local.y) >= active.threshold
    if (!active.dragged) return
    if (active.kind === 'create') {
      next({ type:'create', kind:active.tool, box:createBox(active.tool,active.world,world,true,shift) })
    } else {
      next({
        type:active.kind, id:active.node.id, node:active.node,
        box:active.kind === 'move' ? moveBox(active.node,delta) : resizeBox(active.node,active.handle,delta,shift),
      })
    }
  }
  function finish(local: Point, view: CanvasView, size: Size, shift: boolean) {
    if (!active) return false
    move(local,view,size,shift)
    const dragged = active.dragged
    const draft = preview ?? (active.kind === 'create' ? {
      type:'create' as const, kind:active.tool, box:createBox(active.tool,active.world,active.world,false),
    } : null)
    clear()
    if (draft?.type === 'create') adapter()?.commit(draft)
    else if (draft) {
      const original = boxOf(draft.node), result = draft.box
      if (original.x !== result.x || original.y !== result.y || original.width !== result.width || original.height !== result.height) adapter()?.commit(draft)
    }
    return dragged
  }
  function doubleClick(local: Point, view: CanvasView, size: Size) {
    const a = adapter(), world = screenToWorld(local,view,size)
    if (!a || !world || a.canStart?.() === false || a.getTool() !== 'select') return false
    const node = hitNode(a.nodes(),world,view.scale)
    if (node) { a.onSelect(node.id); if (node.kind !== 'image') a.edit(node.id) }
    else a.commit({type:'create',kind:'text',box:createBox('text',world,world,false)})
    return true
  }
  function contextMenu(local: Point, view: CanvasView, size: Size) {
    const a=adapter(), world=screenToWorld(local,view,size)
    if (!a || !world || a.canStart?.() === false) return false
    const node=hitNode(a.nodes(),world,view.scale)
    a.onSelect(node?.id ?? null); a.contextMenu(node?.id ?? null,local)
    return true
  }
  return { start, move, finish, cancel: clear, active: () => !!active, doubleClick, contextMenu }
}
