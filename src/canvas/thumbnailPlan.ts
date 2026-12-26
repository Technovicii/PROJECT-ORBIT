import type { CanvasNode } from './nodes.ts'
import { bounds } from './nodeGeometry.ts'
import { orderNodes } from './nodes.ts'
import { orderEdges, type CanvasEdge } from './edges.ts'
import type { CanvasGroup } from './groups.ts'
import { sceneVisibility } from './selectionGeometry.ts'
import { edgeGeometry } from './edgeGeometry.ts'
import { mindTreeLines } from './mindmap.ts'
import { inkRadius } from './inkGeometry.ts'
import { nodeMatrix } from './nodeTransform.ts'

export const thumbnailWidth = 320, thumbnailHeight = 180
const padding = 12
export function thumbnailPlan(nodes: readonly CanvasNode[], edges: readonly CanvasEdge[], groups: readonly CanvasGroup[] = []) {
  const index = sceneVisibility(nodes, edges, groups)
  const visible = nodes.filter(n => index.visibleNodeIds.has(n.id)).sort(orderNodes)
  const map = new Map(visible.map(n => [n.id, n]))
  const ordinary = [...edges].sort(orderEdges).filter(edge => index.visibleEdgeIds.has(edge.id)).flatMap(edge => {
    const geometry = edgeGeometry(edge, map)
    return geometry ? [{ edge, geometry }] : []
  })
  const trees = mindTreeLines(nodes).filter(line => index.visibleNodeIds.has(line.id.slice(5)))
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
  function include(l: number, t: number, r: number, b: number) {
    left = Math.min(left, l); top = Math.min(top, t)
    right = Math.max(right, r); bottom = Math.max(bottom, b)
  }
  for (const n of visible) {
    if(n.kind==='stroke'&&n.basePaths){
      // New editable strokes can retain a larger logical frame for their
      // raw baseline. The thumbnail fits painted pressure paths, not
      // invisible baseline samples or their extent.
      if(n.brush.opacity===0)continue
      const [a,b,c,d,e,f]=nodeMatrix(n)
      for(const part of n.paths)for(const p of part){
        const x=a*p.x+c*p.y+e,y=b*p.x+d*p.y+f,r=inkRadius(n.brush,p.p)
        include(x-r,y-r,x+r,y+r)
      }
    }else{const b=bounds(n);include(b.left,b.top,b.right,b.bottom)}
  }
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
