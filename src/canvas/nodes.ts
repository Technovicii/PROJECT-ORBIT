import { validOutline, type MindShapeKind } from './outline.ts'
import { validGeometry } from './preciseGeometry.ts'
import type { Orientation } from './nodeTransform.ts'
import type { Point } from './viewport.ts'
import { inkRadius } from './inkGeometry.ts'
import { validMember, type LayerMember } from './groups.ts'
import { CanvasError, uniqueKey } from './model.ts'

export type NodeKind = 'text' | 'note' | 'shape' | 'image' | 'mind' | 'stroke' | 'geometry'
export type Align = 'left' | 'center' | 'right'
export type ShapeKind = 'rectangle' | 'ellipse' | 'diamond'
export const minNodeSize = 24
export const maxNodeSize = 100_000
export const maxNodeCoordinate = 10_000_000
export const maxTextLength = 100_000
import { maxCanvasImageBytes as maxAssetBytes, maxCanvasImagePixels as maxImagePixels, type CanvasImageMime } from './imageHeader.ts'
export { maxAssetBytes, maxImagePixels }
export type { CanvasImageMime }
export type NodeBox = { x: number; y: number; width: number; height: number }
interface NodeBase extends NodeBox, LayerMember, Orientation {
  id: string
  boardId: string
  z: number
  revision: string
}
export interface TextNode extends NodeBase {
  kind:'text'; text:string; fontSize:number; bold:boolean; color:string; align:Align
  showBorder?:boolean; showBackground?:boolean; borderColor?:string; borderWidth?:number; borderOpacity?:number
  backgroundColor?:string; backgroundOpacity?:number; textOpacity?:number
}
export interface NoteNode extends NodeBase { kind: 'note'; text: string; fontSize: number; fill: string; align: Align; fillOpacity?:number }
export interface ShapeNode extends NodeBase { kind: 'shape'; shape: ShapeKind; fill: string; stroke: string; strokeWidth: number; text: string; fillOpacity?:number; strokeOpacity?:number }
export interface ImageNode extends NodeBase { kind: 'image'; assetId: string; alt: string }
export interface MindNode extends NodeBase {
  kind:'mind'; parentId:string|null; order:number; collapsed:boolean; text:string; fontSize:number; color:string; fill:string; align:Align
  mindShape?:MindShapeKind; fillEnabled?:boolean; fillOpacity?:number; stroke?:string; strokeWidth?:number
  strokeOpacity?:number; textOpacity?:number
}
export type GeometryKind='segment'|'line'|'ray'|'circle'|'ellipse'|'arc'|'polyline'|'bezier'
export interface GeometryNode extends NodeBase {kind:'geometry';geometryKind:GeometryKind;points:Point[];stroke:string;strokeWidth:number;opacity:number}
export interface InkPoint { x:number; y:number; p:number }
export interface InkBrush {
  kind:'pen'|'pencil'|'highlighter'; version:1
  width:number; color:string; opacity:number; smoothing:number; sensitivity:number; pressure:boolean; seed:number
}
/** Points are local world units (not pixels); translate via the node's x/y.
 * Disjoint subpaths are islands after a partial erase, never reconnect them. */
export interface StrokeNode extends NodeBase {
  kind:'stroke'; brush:InkBrush; paths:InkPoint[][]
  /** Effective samples before smoothing, same local frame/topology/pressure.
   * Missing on legacy strokes; first smoothing/resize establishes the base. */
  basePaths?:InkPoint[][]
}
export const maxInkPoints = 65_536
export const maxInkPaths = 4_096
export type CanvasNode = TextNode | NoteNode | ShapeNode | ImageNode | MindNode | StrokeNode | GeometryNode
export interface CanvasAsset {
  id: string
  boardId: string
  blob: Blob
  preview: Blob
  mime: CanvasImageMime
  width: number
  height: number
  bytes: number
}
export const noteColors = ['#fff1b5', '#c9efde', '#d6e7ff', '#e5d9f8', '#ebedf1'] as const
const dimensions = { text: [260, 48], note: [240, 180], shape: [180, 120], image: [320, 240], mind: [190, 64], stroke: [2, 2], geometry: [120, 60] } as const
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))

export function createNode<K extends NodeKind>(kind: K, boardId: string, box: { x: number; y: number; width?: number; height?: number }, z = 0): Extract<CanvasNode, { kind: K }> {
  const minimum = kind === 'image' ? Number.MIN_VALUE : kind === 'stroke' || kind === 'geometry' ? 0.25 : minNodeSize
  const base: NodeBase = {
    id: uniqueKey(), boardId, revision: uniqueKey(), z,
    x: clamp(box.x, -maxNodeCoordinate, maxNodeCoordinate), y: clamp(box.y, -maxNodeCoordinate, maxNodeCoordinate),
    width: clamp(box.width ?? dimensions[kind][0], minimum, maxNodeSize),
    height: clamp(box.height ?? dimensions[kind][1], minimum, maxNodeSize),
  }
  const node: CanvasNode = kind === 'text' ? { ...base, kind, text: '', fontSize: 24, bold: false, color: '#63789c', align: 'left' }
    : kind === 'note' ? { ...base, kind, text: '', fontSize: 18, fill: noteColors[0], align: 'left' }
    : kind === 'shape' ? { ...base, kind, shape: 'rectangle', fill: 'transparent', stroke: '#4b85db', strokeWidth: 2, text: '' }
    : kind === 'mind' ? { ...base, kind, parentId: null, order: 0, collapsed: false, text: '', fontSize: 20, color: '#ffffff', fill: '#5879b7', align: 'center' }
    : kind === 'geometry' ? {...base,kind,geometryKind:'segment',points:[{x:0,y:0},{x:base.width,y:base.height}],stroke:'#4b85db',strokeWidth:2,opacity:1}
    : kind === 'stroke' ? { ...base,kind,brush:{kind:'pen',version:1,width:Math.min(2,base.width,base.height),color:'#334155',opacity:1,smoothing:0,sensitivity:0.5,pressure:false,seed:0},paths:[[{x:base.width/2,y:base.height/2,p:0.5}]] }
    : { ...base, kind: 'image', assetId: '', alt: '' }
  return node as Extract<CanvasNode, { kind: K }>
}

const validString = (x: unknown, max: number): x is string => typeof x === 'string' && [...x].length <= max
const idString = (x: unknown): x is string => typeof x === 'string' && x.length > 0 && x.length <= 128
const range = (n: unknown, min: number, max: number): n is number => typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max
const color = (c: unknown, transparent = false) => typeof c === 'string' && (/^#[\da-f]{6}$/i.test(c) || (transparent && c === 'transparent'))
const alignment = (v: unknown) => v === 'left' || v === 'center' || v === 'right'
const font = (v: unknown) => range(v, 8, 160)
const optional=(v:unknown,validate:(value:unknown)=>boolean)=>v===undefined||validate(v)
const alpha=(v:unknown)=>optional(v,x=>range(x,0,1))
const flag=(v:unknown)=>optional(v,x=>typeof x==='boolean')
const optionalColor=(v:unknown)=>optional(v,color)
const optionalWidth=(v:unknown)=>optional(v,x=>range(x,0,32))

function validInk(n:StrokeNode):boolean {
  const b=n.brush
  // Versioned, exact brush/point records. Unknown future representations fail
  // closed rather than being read back as subtly different editable strokes.
  if (!b || !['pen','pencil','highlighter'].includes(b.kind) || b.version!==1 ||
      !color(b.color) || !range(b.width,0.25,128) || !range(b.opacity,0,1) ||
      !range(b.smoothing,0,1) || !range(b.sensitivity,0,1) || typeof b.pressure!=='boolean' ||
      !Number.isInteger(b.seed) || !range(b.seed,0,0xffffffff) || Object.keys(b).length!==9 ||
      !Array.isArray(n.paths) || !n.paths.length || n.paths.length>maxInkPaths) return false
  function validPaths(paths:InkPoint[][]):boolean{
    if(!Array.isArray(paths)||!paths.length||paths.length>maxInkPaths)return false
    let count=0
    for(const part of paths) {
      if(!Array.isArray(part)||!part.length||(count+=part.length)>maxInkPoints)return false
      for(const point of part) {
        // Tiny tolerance accounts for cancellation when rebasing negative world coordinates.
        if(!point||!range(point.x,-1e-7,n.width+1e-7)||!range(point.y,-1e-7,n.height+1e-7)||
          !range(point.p,0,1)||Object.keys(point).length!==3)return false
        const r=inkRadius(b,point.p)
        if(point.x-r < -1e-7 || point.y-r < -1e-7 || point.x+r > n.width+1e-7 || point.y+r > n.height+1e-7)return false
      }
    }
    return true
  }
  if(!validPaths(n.paths))return false
  if(n.basePaths!==undefined){
    if(!validPaths(n.basePaths)||n.basePaths.length!==n.paths.length)return false
    for(let i=0;i<n.paths.length;i++){
      const rendered=n.paths[i],base=n.basePaths[i]
      if(rendered.length!==base.length||rendered.some((p,j)=>p.p!==base[j].p))return false
      // Smoothing pins both ends of every island, including cut boundaries.
      for(const j of [0,rendered.length-1])if(Math.hypot(rendered[j].x-base[j].x,rendered[j].y-base[j].y)>1e-7)return false
    }
  }
  return true
}

// Existing nodes are flat. For ink, take ownership of every mutable input
// once, then share immutable geometry safely across snapshots/undo and moves.
const ownedGeometry=new WeakSet<Point[]>()
const ownedPaths=new WeakSet<InkPoint[][]>(), ownedBrushes=new WeakSet<InkBrush>()
export function cloneCanvasNode(n:CanvasNode):CanvasNode {
  if(n.kind==='geometry'){
    let points=n.points
    if(!ownedGeometry.has(points)){points=points.map(p=>Object.freeze({...p}));Object.freeze(points);ownedGeometry.add(points)}
    return {...n,points}
  }
  if(n.kind!=='stroke')return {...n}
  let {brush}=n
  if(!ownedBrushes.has(brush)) {
    brush={...brush}; Object.freeze(brush); ownedBrushes.add(brush)
  }
  const paths=ownInkPaths(n.paths)
  return {...n,brush,paths,...(n.basePaths!==undefined?{basePaths:n.basePaths===n.paths?paths:ownInkPaths(n.basePaths)}:{})}
}
function ownInkPaths(paths:InkPoint[][]){
  if(ownedPaths.has(paths))return paths
  const copy=paths.map(part=>{const points=part.map(p=>Object.freeze({...p}));Object.freeze(points);return points})
  Object.freeze(copy);ownedPaths.add(copy);return copy
}
function inkPointsEqual(a:InkPoint[][],b:InkPoint[][]) {
  return a===b || a.length===b.length && a.every((part,i)=>part.length===b[i].length &&
    part.every((p,j)=>p.x===b[i][j].x && p.y===b[i][j].y && p.p===b[i][j].p))
}
function shallowRecordEqual(a:object,b:object) {
  const right=b as Record<string,unknown>, entries=Object.entries(a)
  return entries.length===Object.keys(b).length && entries.every(([key,v])=>Object.hasOwn(b,key) && v===right[key])
}
export function checkedNode(node: CanvasNode, boardId: string): CanvasNode {
  const fail = () => { throw new CanvasError('对象记录异常或超出允许范围，未改动原数据。请重新加载或调整输入后重试。') }
  if (!node || !validMember(node) ||
    node.rotation!==undefined&&!range(node.rotation,-180,180) || node.flipX!==undefined&&typeof node.flipX!=='boolean' ||
    node.flipY!==undefined&&typeof node.flipY!=='boolean' || node.kind==='mind'&&!!(node.rotation||node.flipX||node.flipY) || node.boardId !== boardId || !idString(node.id) || !idString(node.revision) ||
    !range(node.x, -maxNodeCoordinate, maxNodeCoordinate) || !range(node.y, -maxNodeCoordinate, maxNodeCoordinate) ||
    !range(node.width, (node.kind === 'image' || node.kind === 'stroke' || node.kind==='geometry') ? Number.MIN_VALUE : minNodeSize, maxNodeSize) || !range(node.height, (node.kind === 'image' || node.kind === 'stroke' || node.kind==='geometry') ? Number.MIN_VALUE : minNodeSize, maxNodeSize) ||
    !Number.isSafeInteger(node.z)) return fail()
  switch (node.kind) {
    case 'text':
      if (!validString(node.text, maxTextLength) || !font(node.fontSize) || typeof node.bold !== 'boolean' ||
          !color(node.color) || !alignment(node.align) ||
          !flag(node.showBorder)||!flag(node.showBackground)||!optionalColor(node.borderColor)||!optionalWidth(node.borderWidth)||
          !alpha(node.borderOpacity)||!optionalColor(node.backgroundColor)||!alpha(node.backgroundOpacity)||!alpha(node.textOpacity)) return fail()
      break
    case 'note':
      if (!validString(node.text, maxTextLength) || !font(node.fontSize) || !color(node.fill) || !alignment(node.align)||!alpha(node.fillOpacity)) return fail()
      break
    case 'shape':
      if (!['rectangle','ellipse','diamond'].includes(node.shape) || !validString(node.text, maxTextLength) ||
          !color(node.fill, true) || !color(node.stroke, true) || !range(node.strokeWidth, 0, 32)||!alpha(node.fillOpacity)||!alpha(node.strokeOpacity)) return fail()
      break
    case 'mind':
      if (!(node.parentId === null || idString(node.parentId)) || !Number.isSafeInteger(node.order) || node.order < 0 ||
          typeof node.collapsed !== 'boolean' || !validString(node.text, maxTextLength) || !font(node.fontSize) ||
          !color(node.color) || !color(node.fill) || !alignment(node.align)||!optional(node.mindShape,validOutline)||
          !flag(node.fillEnabled)||!alpha(node.fillOpacity)||!optionalColor(node.stroke)||!optionalWidth(node.strokeWidth)||
          !alpha(node.strokeOpacity)||!alpha(node.textOpacity)||node.mindShape==='circle'&&Math.abs(node.width-node.height)>1e-7) return fail()
      break
    case 'geometry':
      if(!color(node.stroke)||!range(node.strokeWidth,.25,32)||!range(node.opacity,0,1)||!validGeometry(node))return fail()
      break
    case 'stroke':
      if (!validInk(node)) return fail()
      break
    case 'image':
      if (!idString(node.assetId) || !validString(node.alt, 2000)) return fail()
      break
    default: return fail()
  }
  return node
}
export function checkedAsset(asset: CanvasAsset, boardId: string): CanvasAsset {
  const supported = ['image/png','image/jpeg','image/webp']
  if (!asset || asset.boardId !== boardId || !idString(asset.id) || !supported.includes(asset.mime) ||
      !(asset.blob instanceof Blob) || !(asset.preview instanceof Blob) || !supported.includes(asset.preview.type) ||
      asset.preview.size <= 0 || asset.preview.size > maxAssetBytes ||
      asset.mime !== asset.blob.type || !range(asset.bytes, 1, maxAssetBytes) || asset.bytes !== asset.blob.size ||
      !Number.isSafeInteger(asset.width) || !Number.isSafeInteger(asset.height) ||
      asset.width <= 0 || asset.height <= 0 || asset.width * asset.height > maxImagePixels)
    throw new CanvasError('图片资源记录异常或超出容量限制，未修改原数据。')
  return asset
}
export function orderNodes(a: CanvasNode, b: CanvasNode): number {
  return a.z - b.z || a.id.localeCompare(b.id)
}
export function nodeEqual(a: CanvasNode, b: CanvasNode): boolean {
  // Equality ignores property insertion order but checks every persisted value,
  // including the revision supplied by the optimistic caller.
  if(a.kind==='geometry' && b.kind==='geometry'){
    if(a.points!==b.points && (a.points.length!==b.points.length || a.points.some((p,i)=>p.x!==b.points[i].x || p.y!==b.points[i].y)))return false
    return shallowRecordEqual({...a,points:b.points},b)
  }
  if (a.kind!=='stroke' || b.kind!=='stroke')return shallowRecordEqual(a,b)
  if(!inkPointsEqual(a.paths,b.paths) || !(a.brush===b.brush || shallowRecordEqual(a.brush,b.brush)) ||
    ((a.basePaths===undefined)!==(b.basePaths===undefined)) ||
    (a.basePaths!==undefined&&b.basePaths!==undefined&&!inkPointsEqual(a.basePaths,b.basePaths)))return false
  const left=Object.entries(a), right=b as unknown as Record<string,unknown>
  return left.length===Object.keys(b).length && left.every(([key,v])=>Object.hasOwn(b,key) &&
    (key==='paths' || key==='basePaths'|| key==='brush' || v===right[key]))
}
export interface NodeChange { before: CanvasNode | null; after: CanvasNode | null }
export function checkedChanges(boardId: string, changes: NodeChange[]): NodeChange[] {
  if (!Array.isArray(changes) || !changes.length) throw new CanvasError('没有可保存的对象变更。')
  const ids = new Set<string>()
  for (const {before,after} of changes) {
    if (before) checkedNode(before, boardId)
    if (after) checkedNode(after, boardId)
    const id = before?.id ?? after?.id
    if (!id || (before && after && before.id !== after.id) || (before && after && before.kind !== after.kind) || ids.has(id))
      throw new CanvasError('对象变更不一致，未修改原数据。')
    ids.add(id)
  }
  return changes
}
export function collectAssetIds(nodes: Iterable<CanvasNode | null>): Set<string> {
  const ids = new Set<string>()
  for (const node of nodes) if (node?.kind === 'image') ids.add(node.assetId)
  return ids
}
