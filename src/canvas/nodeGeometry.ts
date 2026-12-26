import { maxNodeCoordinate, maxNodeSize, minNodeSize, orderNodes } from './nodes.ts'
import type { CanvasNode, NodeKind, NodeBox } from './nodes.ts'
import type { Point, Size } from './viewport.ts'
import { customMindAppearance, outlineContains, outlineDistance, outlinePolyline, outlinePorts, outlineShape } from './outline.ts'
import { inkHit } from './inkGeometry.ts'

import { hasTransform, localToWorld, reframeLocal, worldToLocal, worldBox, nodeMatrix } from './nodeTransform.ts'
import {geometryHit, clipLinear, geometryControlPoints} from './preciseGeometry.ts'
export type CanvasTool = 'geometry' | 'select' | 'hand' | 'text' | 'note' | 'rectangle' | 'ellipse' | 'diamond' | 'image' | 'line' | 'mind' | 'pen' | 'eraser'
export type CreateTool = Exclude<CanvasTool, 'select' | 'hand' | 'image' | 'line' | 'pen' | 'eraser' | 'geometry'>
export type { NodeBox } from './nodes.ts'
export type ResizeHandle = 'tl' | 'tr' | 'bl' | 'br' | 'ml' | 'mr' | 'tm' | 'bm'
export type WorldBounds = { left: number; top: number; right: number; bottom: number }

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v))
const coord = (v: number) => clamp(v, -maxNodeCoordinate, maxNodeCoordinate)
const dim = (v: number) => clamp(v, minNodeSize, maxNodeSize)
export const bounds = (node: NodeBox): WorldBounds => worldBox(node)
export const boxOf = (node: NodeBox): NodeBox => ({ x: node.x, y: node.y, width: node.width, height: node.height })
export const isResizeHandle = (v: string | undefined): v is ResizeHandle => !!v && ['tl','tr','bl','br','ml','mr','tm','bm'].includes(v)
export const createTool = (v: CanvasTool): v is CreateTool => v !== 'select' && v !== 'hand' && v !== 'image' && v !== 'line' && v !== 'pen' && v !== 'eraser' && v !== 'geometry'

export function defaultNodeSize(tool: CreateTool | NodeKind): Size {
  if (tool === 'text') return { width: 260, height: 48 }
  if (tool === 'mind') return { width: 168, height: 64 }
  if (tool === 'note') return { width: 240, height: 180 }
  if (tool === 'image') return { width: 320, height: 240 }
  return { width: 180, height: 120 }
}

export function createBox(tool: CreateTool, from: Point, to: Point, dragged: boolean, square = false): NodeBox {
  if (!dragged) return { x: coord(from.x), y: coord(from.y), ...defaultNodeSize(tool) }
  const dx = to.x - from.x, dy = to.y - from.y
  const equal = square && tool !== 'text' && tool !== 'note' && tool !== 'mind'
  const width = dim(equal ? Math.max(Math.abs(dx), Math.abs(dy)) : Math.abs(dx))
  const height = tool === 'text' ? defaultNodeSize(tool).height : dim(equal ? Math.max(Math.abs(dx), Math.abs(dy)) : Math.abs(dy))
  return { x: coord(dx < 0 ? from.x - width : from.x), y: coord(dy < 0 && tool !== 'text' ? from.y - height : from.y), width, height }
}

export function moveBox(node: NodeBox, delta: Point): NodeBox {
  return { ...boxOf(node), x: coord(node.x + delta.x), y: coord(node.y + delta.y) }
}

export function resizeBox(node: CanvasNode, handle: ResizeHandle, delta: Point, square = false): NodeBox {
  if(node.kind==='stroke'||node.kind==='geometry')return boxOf(node)
  if(hasTransform(node)){
    const [a,b,c,d]=nodeMatrix(node)
    const localDelta={x:a*delta.x+b*delta.y,y:c*delta.x+d*delta.y}
    return reframeLocal(node,resizeBox({...node,x:0,y:0,rotation:0,flipX:false,flipY:false},handle,localDelta,square))
  }
  const left = handle.endsWith('l'), right = handle.endsWith('r'), top = handle.startsWith('t'), bottom = handle.startsWith('b')
  let width = dim(node.width + (left ? -delta.x : right ? delta.x : 0))
  let height = node.kind === 'text' ? node.height : dim(node.height + (top ? -delta.y : bottom ? delta.y : 0))
  if (node.kind === 'image') {
    // All image resize paths preserve the object's proportion. Choose the more changed axis for a corner.
    const fx = (node.width + (left ? -delta.x : right ? delta.x : 0)) / node.width
    const fy = (node.height + (top ? -delta.y : bottom ? delta.y : 0)) / node.height
    const factor = (left || right) && (top || bottom)
      ? Math.abs(fx - 1) >= Math.abs(fy - 1) ? fx : fy
      : left || right ? fx : fy
    const longest = Math.max(node.width, node.height)
    const bounded = clamp(factor, Math.min(1, minNodeSize / longest), maxNodeSize / longest)
    width = node.width * bounded; height = node.height * bounded
  } else if (node.kind === 'shape' && square) {
    width = height = Math.max(width, height)
  }
  return {
    x: coord(left ? node.x + node.width - width : right ? node.x : node.x + (node.width - width) / 2),
    y: coord(node.kind === 'text' ? node.y : top ? node.y + node.height - height : bottom ? node.y : node.y + (node.height - height) / 2),
    width, height,
  }
}

type ShapeNode = Extract<CanvasNode, {kind:'shape'}>
export function outlinePoints(node: NodeBox & { shape?: ShapeNode['shape'] }): Point[] {
  return outlinePolyline(node.shape??'rectangle',node.width,node.height).map(p=>({x:node.x+p.x,y:node.y+p.y}))
}
export function nodePorts(node: NodeBox): { top: Point; right: Point; bottom: Point; left: Point } {
  const n=node as CanvasNode
  const pts=outlinePorts(n.kind==='mind'&&customMindAppearance(n)?outlineShape(n):n.kind==='shape'?n.shape:'rectangle',node.width,node.height)
  return {top:localToWorld(node,pts.top),right:localToWorld(node,pts.right),bottom:localToWorld(node,pts.bottom),left:localToWorld(node,pts.left)}
}

export function nodeHit(node: CanvasNode, p: Point, tolerance = 0): boolean {
  if(node.kind==='geometry')return geometryHit(node,p,tolerance)
  if(node.kind==='stroke')return inkHit(node,p,tolerance)
  if(hasTransform(node)){
    const q=worldToLocal(node,p);p={x:node.x+q.x,y:node.y+q.y}
  }
  const growth = tolerance + (node.kind === 'shape' ? node.strokeWidth / 2 : node.kind==='mind'&&customMindAppearance(node)?(node.strokeWidth??1)/2:0)
  if (p.x < node.x-growth || p.y < node.y-growth || p.x > node.x+node.width+growth || p.y > node.y+node.height+growth) return false
  const local={x:p.x-node.x,y:p.y-node.y}
  if(node.kind==='mind'&&customMindAppearance(node)){
    const kind=outlineShape(node)
    // Even a truly unfilled mind node has selectable content and its shape
    // body; don't make text-only decisions impossible to pick or edit.
    return outlineContains(kind,node.width,node.height,local)||outlineDistance(kind,node.width,node.height,local)<=growth
  }
  if (node.kind !== 'shape') return true
  if (node.fill !== 'transparent' && outlineContains(node.shape,node.width,node.height,local)) return true
  if (node.stroke === 'transparent' || node.strokeWidth <= 0) return false
  // Transparent interior is not a hit; tested in screen-relative tolerance.
  if (node.shape === 'ellipse') {
    // Find the nearest arc in the first quadrant, then refine it; unlike a fixed
    // polyline, this preserves accurate edge hits even when a huge ellipse is zoomed.
    const a=node.width/2,b=node.height/2
    const px=Math.abs(p.x-node.x-a),py=Math.abs(p.y-node.y-b)
    const distance=(t:number)=>Math.hypot(a*Math.cos(t)-px,b*Math.sin(t)-py)
    const step=Math.PI/64
    let best=Infinity, angle=0
    for(let i=0;i<=32;i++){
      const t=i*step,d=distance(t)
      if(d<best){best=d;angle=t}
    }
    let lo=Math.max(0,angle-step),hi=Math.min(Math.PI/2,angle+step)
    for(let i=0;i<40;i++){
      const t1=lo+(hi-lo)/3,t2=hi-(hi-lo)/3
      if(distance(t1)<distance(t2)) hi=t2;else lo=t1
    }
    return Math.min(best,distance((lo+hi)/2))<=growth
  }
  return outlineDistance(node.shape,node.width,node.height,local)<=growth
}
export function hitNode(nodes: readonly CanvasNode[], p: Point, scale: number, touch = false): CanvasNode | null {
  const tolerance = (touch ? 10 : 4) / scale
  let best: CanvasNode | null = null
  for (const node of nodes) if ((!best || orderNodes(node, best) > 0) && nodeHit(node,p,tolerance)) best = node
  return best
}

export function visibleNodes(nodes: readonly CanvasNode[], area: WorldBounds | null, keepIds: Iterable<string> = [], padding = 320): CanvasNode[] {
  const keep = new Set(keepIds)
  return nodes.filter(node=>{
    if(keep.has(node.id))return true
    if(!area)return false
    if(node.kind==='geometry'&&(node.geometryKind==='line'||node.geometryKind==='ray')){
      const [a,b]=geometryControlPoints(node),pad=padding+node.strokeWidth/2
      return !!clipLinear(a,b,{left:area.left-pad,right:area.right+pad,top:area.top-pad,bottom:area.bottom+pad},node.geometryKind).length
    }
    const b=bounds(node),pad=padding+(node.kind==='geometry'||node.kind==='shape'?node.strokeWidth/2:node.kind==='mind'&&customMindAppearance(node)?(node.strokeWidth??1)/2:0)
    return b.left<=area.right+pad&&b.top<=area.bottom+pad&&b.right>=area.left-pad&&b.bottom>=area.top-pad
  }).sort(orderNodes)
}
