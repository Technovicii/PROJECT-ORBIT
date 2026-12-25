/** One pointer session. The DOM preview is disposable: only a valid drop can change the draft. */
type Side = 'before' | 'after'
type Point = { x: number; y: number }
type Target = { id: string; side: Side; line: number }

function scrollFrame(list: HTMLElement) {
  const clips: { node: HTMLElement; x: boolean; y: boolean }[] = []
  let scroller: HTMLElement | null = null
  for (let node: HTMLElement | null = list; node && node !== document.body; node = node.parentElement) {
    const { overflowX: x, overflowY: y } = getComputedStyle(node)
    if (x !== 'visible' || y !== 'visible') clips.push({ node, x: x !== 'visible', y: y !== 'visible' })
    if (!scroller && /^(auto|scroll|overlay)$/.test(y) && node.scrollHeight > node.clientHeight) scroller = node
    // Native top-layer dialogs escape clipping and scrolling from their DOM ancestors.
    if (node instanceof HTMLDialogElement && node.matches(':modal')) break
  }
  return { scroller: scroller ?? document.documentElement, bounds() {
    let left = 0, right = innerWidth, top = 0, bottom = innerHeight
    for (const { node, x, y } of clips) {
      const rect = node.getBoundingClientRect()
      const l = rect.left + node.clientLeft, t = rect.top + node.clientTop
      if (x) { left = Math.max(left, l); right = Math.min(right, l + node.clientWidth) }
      if (y) { top = Math.max(top, t); bottom = Math.min(bottom, t + node.clientHeight) }
    }
    return { left, right, top, bottom }
  } }
}

/** Rows remain in DOM order for the entire gesture. Heights are live, never estimated. */
function targetAt(rows: HTMLElement[], y: number): Target | null {
  if (!rows.length) return null
  let first = 0, last = rows.length
  while (first < last) {
    const mid = (first + last) >>> 1
    const box = rows[mid].getBoundingClientRect()
    if (y < box.top + box.height / 2) last = mid
    else first = mid + 1
  }
  const before = first < rows.length, row = rows[before ? first : rows.length - 1]
  const box = row.getBoundingClientRect()
  return { id: row.dataset.subtaskRow!, side: before ? 'before' : 'after', line: before ? box.top : box.bottom }
}

/** The real row (including long titles) remains in flow as an equal-height placeholder.
 * The clone is inert, out-of-flow, and contains no duplicated document or form identities. */
function makePreview(row: HTMLElement) {
  const rect = row.getBoundingClientRect()
  const ghost = row.cloneNode(true) as HTMLElement
  for (const node of [ghost, ...ghost.querySelectorAll('*')]) {
    if (node.hasAttribute('data-subtask-handle')) node.setAttribute('data-subtask-preview-grip', '')
    for (const name of ['id', 'name', 'form', 'for', 'autofocus', 'aria-labelledby', 'aria-describedby',
      'aria-controls', 'aria-label', 'data-subtask-row', 'data-subtask-handle']) node.removeAttribute(name)
  }
  const controls = row.querySelectorAll('textarea,input')
  ghost.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('textarea,input').forEach((node, i) => {
    const original = controls[i]
    if (original instanceof HTMLTextAreaElement || original instanceof HTMLInputElement) node.value = original.value
  })
  ghost.dataset.subtaskGhost = ''
  ghost.style.width = rect.width + 'px'
  ghost.style.height = rect.height + 'px'
  ghost.style.gridTemplateColumns = getComputedStyle(row).gridTemplateColumns
  const marker = document.createElement('div')
  marker.dataset.subtaskInsert = ''
  marker.hidden = true
  const layer = document.createElement('div')
  layer.className = 'subtask-reorder-layer'
  layer.inert = true
  layer.setAttribute('aria-hidden', 'true')
  layer.append(ghost, marker)
  ;(row.closest('.subtask-fields') ?? row.closest('dialog') ?? document.body).append(layer)
  row.dataset.subtaskPlaceholder = ''
  return { ghost, marker, close() { delete row.dataset.subtaskPlaceholder; layer.remove() } }
}

export function startSubtaskPointer(
  event: PointerEvent, handle: HTMLButtonElement, list: HTMLElement, id: string,
  onDrop: (id: string, anchorId: string, side: Side) => void, onEnd: () => void,
): (() => void) | null {
  const row = handle.closest<HTMLElement>('[data-subtask-row]')
  if (!row || row.parentElement !== list || !event.isPrimary || event.button !== 0) return null
  const pid = event.pointerId
  try { handle.setPointerCapture(pid) } catch { return null }
  const initial: Point = { x: event.clientX, y: event.clientY }
  let point = initial
  const box = row.getBoundingClientRect(), dx = initial.x - box.left, dy = initial.y - box.top
  const frame = scrollFrame(list)
  const candidates = Array.from(list.children).filter((el): el is HTMLElement =>
    el instanceof HTMLElement && !!el.dataset.subtaskRow && el !== row)
  const controller = new AbortController()
  const { signal } = controller
  let preview: ReturnType<typeof makePreview> | null = null
  let painted: { point: Point; target: Target } | null = null
  let raf = 0, previousTime = 0, ended = false, outside = false

  function locate() {
    const clip = frame.bounds(), bounds = list.getBoundingClientRect()
    const left = Math.max(bounds.left, clip.left), right = Math.min(bounds.right, clip.right)
    const top = Math.max(bounds.top, clip.top), bottom = Math.min(bounds.bottom, clip.bottom)
    const valid = point.x >= left && point.x <= right && point.y >= top && point.y <= bottom
    const hitElement = valid ? document.elementFromPoint(point.x, point.y) : null
    const hit = hitElement && list.contains(hitElement) ? targetAt(candidates, point.y) : null
    return { hit, left, right, top, bottom, clip, bounds }
  }
  function draw(time: number) {
    raf = 0
    if (!preview || ended) return
    const { hit, left, right, top, bottom, clip, bounds } = locate()
    if (!hit) { outside = true; preview.close(); preview = null; return }
    painted = { point, target: hit }
    preview.ghost.style.transform = `translate3d(${Math.min(Math.max(0,point.x - dx),Math.max(0,innerWidth - box.width))}px,${point.y - dy}px,0)`
    const marker = preview.marker
    marker.hidden = hit.line < top - 2 || hit.line > bottom + 2
    if (!marker.hidden) {
      marker.style.width = (right - left) + 'px'
      marker.style.transform = `translate3d(${left}px,${Math.max(top, Math.min(bottom - 2,hit.line - 1))}px,0)`
    }
    // Near a *scroll viewport* edge, not just the last row of a short list.
    const zone = Math.min(46,(clip.bottom - clip.top) / 4)
    const distance = Math.max(0, zone - (clip.bottom - point.y)) - Math.max(0, zone - (point.y - clip.top))
    if (zone > 0 && distance !== 0) {
      const dir = Math.sign(distance), delta = Math.min(32, Math.max(1, time - previousTime || 16))
      const node = frame.scroller
      // Don't scroll the first/last legal slot away from a stationary pointer.
      const room = Math.max(0, Math.floor(dir > 0 ? bounds.bottom - point.y - 1 : point.y - bounds.top - 1))
      node.scrollTop += dir * Math.min(room, Math.max(1, Math.round(Math.abs(distance) / zone * delta * 0.7)))
    }
    previousTime = time
    // A timed notice can move the entire editor while the pointer is stationary.
    // Track the visible target until release. O(log n) row reads, no React/store writes.
    schedule()
  }
  function schedule() { if (preview && !ended && !raf) raf = requestAnimationFrame(draw) }
  function move(e: PointerEvent) {
    if (e.pointerId !== pid || outside) return
    point = { x: e.clientX, y: e.clientY }
    if (!preview) {
      if (Math.hypot(point.x - initial.x, point.y - initial.y) < 6) return
      preview = makePreview(row!)
    }
    e.preventDefault()
    schedule()
  }
  function end() {
    if (ended) return
    ended = true
    controller.abort()
    cancelAnimationFrame(raf)
    preview?.close()
    if (handle.hasPointerCapture(pid)) handle.releasePointerCapture(pid)
    onEnd()
  }
  function release(e: PointerEvent) {
    if (e.pointerId !== pid) return
    point = { x: e.clientX, y: e.clientY }
    const hit = preview ? locate().hit : null
    // If the page shifted after the last paint, don't commit a different invisible slot.
    const unseenShift = painted && hit && point.x === painted.point.x && point.y === painted.point.y &&
      (hit.id !== painted.target.id || hit.side !== painted.target.side)
    end()
    if (hit && !unseenShift) onDrop(id, hit.id, hit.side)
  }
  function cancelPointer(e: PointerEvent) { if (e.pointerId === pid) end() }
  handle.addEventListener('pointermove', move, { signal })
  handle.addEventListener('pointerup', release, { signal })
  handle.addEventListener('lostpointercapture', cancelPointer, { signal })
  handle.addEventListener('pointercancel', cancelPointer, { signal })
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault(); e.stopImmediatePropagation(); end()
    }
  }, { capture: true, signal })
  document.addEventListener('scroll', schedule, { capture: true, passive: true, signal })
  document.addEventListener('visibilitychange', () => { if (document.hidden) end() }, { signal })
  window.addEventListener('blur', end, { signal })
  window.addEventListener('resize', end, { signal })
  return end
}
