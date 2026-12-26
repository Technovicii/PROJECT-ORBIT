import type { CanvasNode } from './nodes.ts'
import { orderNodes } from './nodes.ts'
import type { CanvasEdge } from './edges.ts'
import { edgeGeometry } from './edgeGeometry.ts'
import { hiddenMindIds, mindTreeLines } from './mindmap.ts'

export const thumbnailWidth = 320, thumbnailHeight = 180
const padding = 12
export function thumbnailPlan(nodes: readonly CanvasNode[], edges: readonly CanvasEdge[]) {
  const hidden = hiddenMindIds(nodes)
  const visible = nodes.filter(n => !hidden.has(n.id)).sort(orderNodes)
  const map = new Map(visible.map(n => [n.id, n]))
  const ordinary = edges.flatMap(edge => {
    const geometry = edgeGeometry(edge, map)
    return geometry ? [{ edge, geometry }] : []
  })
  const trees = mindTreeLines(nodes)
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
  function include(l: number, t: number, r: number, b: number) {
    left = Math.min(left, l); top = Math.min(top, t)
    right = Math.max(right, r); bottom = Math.max(bottom, b)
  }
  for (const n of visible) include(n.x, n.y, n.x + n.width, n.y + n.height)
  for (const { geometry: g } of ordinary) include(g.bounds.left, g.bounds.top, g.bounds.right, g.bounds.bottom)
  for (const t of trees) include(Math.min(t.from.x,t.to.x),Math.min(t.from.y,t.to.y),Math.max(t.from.x,t.to.x),Math.max(t.from.y,t.to.y))
  if (!Number.isFinite(left)) return { visible, ordinary, trees, empty: true, scale: 1, tx: 0, ty: 0 }
  const width = Math.max(1, right - left), height = Math.max(1, bottom - top)
  // Always allocate a fixed 320×180 bitmap, irrespective of infinite-world extents.
  const scale = Math.min((thumbnailWidth - 2 * padding) / width, (thumbnailHeight - 2 * padding) / height, 3)
  return { visible, ordinary, trees, empty: false, scale,
    tx: (thumbnailWidth - width * scale) / 2 - left * scale,
    ty: (thumbnailHeight - height * scale) / 2 - top * scale }
}
