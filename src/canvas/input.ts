import { inkPoint,inkSamples } from './inkInput'
import { selectionController } from './selectionInteraction'
import { localPoint, panBy, pinchView, screenToWorld, usableSize, wheelMotion, zoomAt } from './viewport'
import type { CanvasView, Point, Size } from './viewport'
import { elementController } from './elementInteraction'
import type { ElementInput, NodeGesture } from './elementInteraction'
import { edgeController } from './edgeInteraction'
import type { EdgePreview } from './edgeInteraction'

const controls = 'input,textarea,select,button,a[href],summary,[contenteditable]:not([contenteditable="false"]),[data-canvas-interactive]'
const modal = () => !!document.querySelector('dialog:modal,[aria-modal="true"]:not([hidden])')
type InputHost = {
  onInputError(error: unknown): void
  view(): CanvasView
  change(next: CanvasView): void
  measure(size: Size): void
  indicate(dragging: boolean, spaceHeld: boolean): void
  gesture(active: boolean, preview: NodeGesture | null): void
  edgeGesture(active:boolean,preview:EdgePreview|null,hoverNodeId:string|null):void
  elements(): ElementInput | undefined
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
  const element = elementController(host.elements, host.gesture)
  const edge = edgeController(host.elements,host.edgeGesture)
  const selection = selectionController(surface,()=>host.elements()?.selection,host.view,host.change,v=>host.gesture(v,null))
  let activeType = '', mouseMask = 0, space = false, wheelEnd: number | undefined, mode: 'pan' | 'element' | 'edge' | 'selectedEdge' | 'selection' | 'ink' | 'precision' | 'paint' = 'pan'
  let paintDown:{p:Point;edgeId?:string;dragged:boolean}|null=null
  let inkBasis:{rect:DOMRect;view:CanvasView}|null=null
  // Draw/edit previews see only the latest sample of an animation frame. The
  // release sample is evaluated synchronously before a single history write.
  let precisionFrame=0,pendingPrecision:(()=>void)|null=null
  function cancelPrecisionFrame(){cancelAnimationFrame(precisionFrame);precisionFrame=0;pendingPrecision=null}
  function animatePrecision(action:()=>void){pendingPrecision=action;if(!precisionFrame)precisionFrame=requestAnimationFrame(()=>{precisionFrame=0;const f=pendingPrecision;pendingPrecision=null;f?.()})}
  // Suppress a native double click only when one of its two clicks was
  // consumed by a drag, a cancellation, or a drawing tool. A later clean
  // pair must work immediately, regardless of the OS double-click interval.
  let consumedPointer = false, consumedClickPair = false
  const indicate = () => host.indicate(points.size > 0 && mode === 'pan', space)
  const getRect = () => {
    const rect = surface.getBoundingClientRect()
    host.measure(rect)
    return rect
  }
  const client = (e: PointerEvent | WheelEvent | MouseEvent) => ({ x: e.clientX, y: e.clientY })
  const fromControl = (e: Event) => e.target instanceof Element && !!e.target.closest(controls)
  const fromHandle = (e: Event) => e.target instanceof Element && !!e.target.closest('[data-canvas-resize]')
  function cancelElement() {
    cancelPrecisionFrame();paintDown=null
    if(mode==='precision'){host.elements()?.precision?.cancel();host.gesture(false,null)}
    if(mode==='ink'){inkBasis=null;host.elements()?.ink?.cancel();host.gesture(false,null)}
    if(selection.active()){consumedPointer=true;selection.cancel()}
    if (element.active()) { consumedPointer = true; element.cancel() }
    if (edge.active()) { consumedPointer=true; edge.cancel() }
  }
  function finishPointer(id: number) {
    if (!points.delete(id)) return
    if (surface.hasPointerCapture(id)) surface.releasePointerCapture(id)
    // The remaining fingers retain their latest client positions as the next event's baseline.
    if (!points.size) { activeType = ''; mouseMask = 0; mode = 'pan'; host.commit() }
    indicate()
  }
  function reset(commit = true) {
    cancelElement();edge.leave();host.elements()?.ink?.hover(null)
    const ids = Array.from(points.keys())
    points.clear()
    for (const id of ids) if (surface.hasPointerCapture(id)) surface.releasePointerCapture(id)
    activeType = ''; mouseMask = 0; space = false; mode = 'pan'
    window.clearTimeout(wheelEnd)
    indicate()
    if (commit) host.commit()
  }

  // Native event callbacks run outside React's error boundaries. Release the
  // current gesture without committing it, and keep the editor and drafts alive.
  function listen<K extends keyof HTMLElementEventMap>(type: K, handler: (event: HTMLElementEventMap[K]) => void, options: AddEventListenerOptions) {
    surface.addEventListener(type, event => {
      try { handler(event) }
      catch (error) {
        host.onInputError(error)
        reset(false)
      }
    }, options)
  }

  listen('pointerdown', e => {
    if ((fromControl(e) && !fromHandle(e)) || e.defaultPrevented || modal()) return
    const a=host.elements(), t=a?.getTool(), writing=!!a?.ink&&(t==='pen'||t==='eraser')
    // Secondary pointer focus on a tab-focusable node fires before contextmenu
    // and would collapse an existing multi-selection. Keep native menus and
    // focus for text inputs, which have already returned above.
    if(e.button===2&&a?.menuAt){e.preventDefault();return}
    if(points.size && e.pointerType!==activeType){
      // A pen can take control from resting fingers. While it is down, palms never join the gesture.
      if(writing && e.pointerType==='pen' && activeType==='touch')reset()
      else return
    }
    if (e.pointerType !== 'touch' && (points.size > 0 || (e.button !== 0 && e.button !== 1))) return
    const rect = getRect(), pos = localPoint(client(e),rect)
    if (!pos || !usableSize(rect)) return
    // A capture failure for a live pointer must not leave an untracked drag active.
    try { surface.setPointerCapture(e.pointerId) } catch { return }
    if (!points.size) {
      consumedPointer = false
      cancelPrecisionFrame();const forceHand=e.button===1 || space
      const w=screenToWorld(pos,host.view(),rect)
      if(!forceHand&&!e.shiftKey&&a?.paint?.active()){
        const target=e.target instanceof Element?e.target.closest<HTMLElement>('[data-canvas-edge-hit-id],[data-canvas-edge-id]'):null
        paintDown={p:pos,edgeId:target?.dataset.canvasEdgeHitId??target?.dataset.canvasEdgeId,dragged:false};mode='paint'
      }else if(!forceHand&&w&&a?.precision?.start(e,w,host.view().scale)){mode='precision';host.gesture(true,null)}
      else if(writing){
        const point=inkPoint(e,host.view(),rect)
        if(forceHand||e.pointerType==='touch'&&!a!.ink!.finger()){mode='pan';a!.ink!.hover(null)}
        else if(point&&a!.ink!.start(point,e.pointerType)){mode='ink';inkBasis={rect,view:{...host.view()}};host.gesture(true,null)}
        else {surface.releasePointerCapture(e.pointerId);return}
      } else {
      const isSelection=a?.getTool()==='select'&&a.canStart?.()!==false&&!edge.active()&&selection.start(e,pos,host.view(),rect,forceHand)
      const edgeIntent=isSelection?'selection':edge.start(e,pos,host.view(),rect,forceHand)
      const intent=edgeIntent==='none'?element.start(e,pos,host.view(),rect,forceHand):edgeIntent
      if (intent === 'ignore') { surface.releasePointerCapture(e.pointerId); return }
      mode = intent
      }
    } else if (mode !== 'pan') {
      // Rebase immediately on the latest positions, discarding only the uncommitted object preview.
      cancelElement(); mode = 'pan'
    }
    surface.focus({ preventScroll: true })
    points.set(e.pointerId, client(e)); activeType = e.pointerType; mouseMask = e.button === 1 ? 4 : 1
    e.preventDefault()
    indicate()
  }, opts)
  function motion(e: PointerEvent) {
    const prior = points.get(e.pointerId)
    if (!prior) {
      if (e.type==='pointermove'&&!modal()&&!fromControl(e)){
        const rect=getRect(),pos=localPoint(client(e),rect)
        const a=host.elements(), t=a?.getTool()
        if(a?.paint?.active()&&pos){
          const el=e.target instanceof Element?e.target:null,ni=el?.closest<HTMLElement>('[data-canvas-node-id]')?.dataset.canvasNodeId,ei=el?.closest<HTMLElement>('[data-canvas-edge-hit-id],[data-canvas-edge-id]')?.dataset
          animatePrecision(()=>host.elements()?.paint?.hover?.(pos,ni,ei?.canvasEdgeHitId??ei?.canvasEdgeId))
        }else if(t==='geometry'&&a?.precision&&pos){const w=screenToWorld(pos,host.view(),rect);if(w){const scale=host.view().scale;animatePrecision(()=>host.elements()?.precision?.hover(e,w,scale))}}else if((t==='pen'||t==='eraser')&&a?.ink){
          if(!points.size&&e.pointerType!=='touch')a.ink.hover(pos?screenToWorld(pos,host.view(),rect):null)
        }else if(pos&&usableSize(rect))edge.move(e,pos,host.view(),rect)
      }
      return
    }
    // The capture flag alone is not a lifecycle event: some mouse stacks clear
    // it between moves without a lost notification. Explicit lost/cancel/blur
    // handlers below retire the tracked ID and ignore every later move/up.
    if (modal() || activeType !== 'touch' && !(e.buttons & mouseMask) && e.type === 'pointermove') { reset(); return }
    const next = client(e)
    if(mode==='paint'){
      const rect=getRect(),pos=localPoint(next,rect);points.set(e.pointerId,next)
      if(!paintDown||!pos)return
      paintDown.dragged ||= Math.hypot(pos.x-paintDown.p.x,pos.y-paintDown.p.y)>(activeType==='touch'?8:5)
      if(e.type==='pointerup'){
        const w=screenToWorld(pos,host.view(),rect),brush=host.elements()?.paint
        if(w&&!paintDown.dragged&&brush?.active())brush.apply(w,host.view().scale,activeType==='touch',paintDown.edgeId)
        paintDown=null;consumedPointer=true
      }
      return
    }
    if(mode==='ink'){
      const rect=getRect(),basis=inkBasis,view=host.view()
      // A sidebar transition/zoom can move the coordinate frame mid-stroke.
      // Abort this draft rather than joining samples from two incompatible frames.
      if(!usableSize(rect)||!basis||Math.abs(rect.left-basis.rect.left)>.75||Math.abs(rect.top-basis.rect.top)>.75||
          rect.width!==basis.rect.width||rect.height!==basis.rect.height||view.cx!==basis.view.cx||view.cy!==basis.view.cy||view.scale!==basis.view.scale){reset();return}
      points.set(e.pointerId,next)
      const a=host.elements()?.ink, end=e.type==='pointerup'
      a?.sample(inkSamples(e,host.view(),rect),end)
      if(end){inkBasis=null;host.gesture(false,null);consumedPointer=true;if(e.pointerType==='touch')a?.hover(null)}
      return
    }
    if(mode==='precision'){const rect=getRect(),p=localPoint(next,rect),w=p&&screenToWorld(p,host.view(),rect);if(!w){reset();return};points.set(e.pointerId,next);const end=e.type==='pointerup';const scale=host.view().scale;const act=()=>host.elements()?.precision?.move(e,w,scale,end);if(end){cancelPrecisionFrame();act();host.gesture(false,null)}else animatePrecision(act);return}
    if(mode==='selection'){points.set(e.pointerId,next);if(e.type==='pointerup'){if(selection.finish(e))consumedPointer=true}else selection.move(e);return}
    if (mode==='selectedEdge')return
    if (mode==='edge'){
      const rect=getRect(),pos=localPoint(next,rect)
      if(!pos||!usableSize(rect)){reset();return}
      points.set(e.pointerId,next)
      if(e.type==='pointerup'){if(edge.finish(e,pos,host.view(),rect))consumedPointer=true}
      else edge.move(e,pos,host.view(),rect)
      return
    }
    if (mode === 'element') {
      const rect=getRect(), pos=localPoint(next,rect)
      if (!pos || !usableSize(rect)) { reset(); return }
      points.set(e.pointerId,next)
      if (e.type === 'pointerup') {
        cancelPrecisionFrame()
        if (element.finish(pos,host.view(),rect,e.shiftKey,e.altKey)) consumedPointer = true
      } else if(element.strokeResize())animatePrecision(()=>element.move(pos,host.view(),rect,e.shiftKey,e.altKey))
      else element.move(pos,host.view(),rect,e.shiftKey,e.altKey)
      return
    }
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
  listen('pointermove', motion, opts)
  listen('pointerleave',()=>{if(!points.size)cancelPrecisionFrame();host.elements()?.paint?.hover?.(null);edge.leave();if(!points.size)host.elements()?.ink?.hover(null)},opts)
  listen('pointerup', e => { motion(e); finishPointer(e.pointerId) }, opts)
  function interrupted(e: PointerEvent) {
    if (!points.has(e.pointerId)) return
    cancelElement(); finishPointer(e.pointerId)
  }
  listen('pointercancel', interrupted, opts)
  listen('lostpointercapture', interrupted, opts)
  listen('auxclick', e => { if (e.button === 1 && !fromControl(e)) e.preventDefault() }, opts)
  listen('dragstart', e => { if (!fromControl(e)) e.preventDefault() }, opts)
  listen('click', e => {
    // detail=1 starts a fresh sequence; detail=2 immediately precedes dblclick.
    if (e.detail === 1) consumedClickPair = consumedPointer
    else if (e.detail === 2) consumedClickPair ||= consumedPointer
  }, opts)
  listen('dblclick', e => {
    if (e.defaultPrevented || fromControl(e) || modal() || host.elements()?.paint?.active() || consumedClickPair) return
    const rect=getRect(), pos=localPoint(client(e),rect)
    const a=host.elements(),w=pos&&screenToWorld(pos,host.view(),rect)
    if(a?.getTool()==='geometry'&&a.precision?.doubleClick()){e.preventDefault();return}
    if (w&&a?.getTool()==='select'&&a.canStart?.()!==false&&a.selection?.doubleClick(w,e)){e.preventDefault();return}
    if (pos && (edge.doubleClick(e,pos,host.view(),rect)||element.doubleClick(pos,host.view(),rect))) e.preventDefault()
  }, opts)
  listen('contextmenu', e => {
    if (e.defaultPrevented || fromControl(e) || modal()) return
    const rect=getRect(), pos=localPoint(client(e),rect)
    const w=pos&&screenToWorld(pos,host.view(),rect),a=host.elements()
    if(pos&&w&&a?.menuAt){if(a.menuAt(pos,w,e))e.preventDefault();return}
    if (pos && (edge.menu(e,pos,host.view(),rect)||element.contextMenu(pos,host.view(),rect))) e.preventDefault()
  }, opts)
  listen('wheel', e => {
    if (e.defaultPrevented || fromControl(e) || modal() || e.metaKey || e.altKey) return
    const rect = getRect(), anchor = localPoint(client(e), rect), action = wheelMotion(e, rect)
    if (!anchor || !action) return
    if (mode==='paint'||mode==='precision'||mode==='ink'||element.active()||edge.active()||selection.active()) reset()
    e.preventDefault()
    host.change('pan' in action ? panBy(host.view(), action.pan) : zoomAt(host.view(), rect, anchor, action.factor))
    window.clearTimeout(wheelEnd)
    wheelEnd = window.setTimeout(() => host.commit(), 180)
  }, { ...opts, passive: false })
  listen('keydown', e => {
    if (fromControl(e) || e.defaultPrevented || e.isComposing || e.keyCode === 229 || modal()) return
    const a = host.elements()
    if (e.target !== surface && !(a && e.target instanceof Element && e.target.closest('[data-canvas-node-id],[data-canvas-edge-id],[data-canvas-edge-hit-id]'))) return
    if(!e.ctrlKey&&!e.metaKey&&!e.altKey&&(e.key==='ContextMenu'||e.key==='Apps'||e.key==='F10'&&e.shiftKey)&&a?.keyboardMenu?.()){e.preventDefault();e.stopPropagation();return}
    const plain = !e.ctrlKey && !e.metaKey && !e.altKey
    if (plain && e.key === 'Escape') {
      const pending=points.size>0 || element.active() || edge.active()
      reset()
      if (!pending && !a?.escape?.(false)) {a?.onSelect(null);a?.onSelectEdge?.(null)}
      e.preventDefault(); e.stopPropagation(); return
    }
    if (plain && (e.code === 'Space' || e.key === ' ')) {
      if (mode==='paint'||mode==='precision'||mode==='ink'||element.active()||edge.active()||selection.active()) reset()
      space = true; indicate(); e.preventDefault(); return
    }
    // The UI owns content commands and history. Don't invoke them during an uncommitted gesture.
    if (mode==='paint'||mode==='precision'||mode==='ink'||element.active()||edge.active()||selection.active()) {
      // Camera/command shortcuts must not perturb the transform used by a live object gesture.
      if (plain && (e.key.startsWith('Arrow') || ['+','=','-','0','Home','Delete','Backspace'].includes(e.key)) ||
        (e.ctrlKey || e.metaKey) && ['a','d','g','z','y'].includes(e.key.toLowerCase())) e.preventDefault()
      return
    }
    if (!space && a?.keyboard(e)) { e.preventDefault(); e.stopPropagation(); return }
    if (!plain) return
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
  listen('keyup', e => {
    if (e.code === 'Space' || e.key === ' ') { space = false; indicate() }
    if (e.key.startsWith('Arrow')) host.commit()
  }, opts)
  listen('focusin',e=>{
    if(e.target instanceof Element){
      const hit=e.target.closest('[data-canvas-edge-hit-id]')?.getAttribute('data-canvas-edge-hit-id')
      if(hit)edge.focusLabel(hit)
    }
  },opts)
  listen('focusout', e => {
    if (!(e.relatedTarget instanceof Node && surface.contains(e.relatedTarget))) reset()
  }, opts)
  // If the first measurement or observer fails, React never receives detach().
  // Do not retain this abandoned surface via a global listener.
  let lastSize = getRect()
  const observer = new ResizeObserver(() => {
    try {
      const rect = getRect()
      if (mode === 'ink' && (rect.width !== lastSize.width || rect.height !== lastSize.height)) reset()
      lastSize = rect
    } catch (error) { host.onInputError(error) }
  })
  observer.observe(surface)
  window.addEventListener('blur', () => reset(), opts)
  document.addEventListener('visibilitychange', () => { if (document.hidden) reset() }, opts)
  return {
    cancel: () => reset(),
    detach: () => { scope.abort(); observer.disconnect(); reset(false) },
  }
}
