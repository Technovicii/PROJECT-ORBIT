import { validMember, type LayerMember } from './groups.ts'
import { CanvasError, uniqueKey } from './model.ts'

export type NodeKind = 'text' | 'note' | 'shape' | 'image' | 'mind'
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
interface NodeBase extends NodeBox, LayerMember {
  id: string
  boardId: string
  z: number
  revision: string
}
export interface TextNode extends NodeBase { kind: 'text'; text: string; fontSize: number; bold: boolean; color: string; align: Align }
export interface NoteNode extends NodeBase { kind: 'note'; text: string; fontSize: number; fill: string; align: Align }
export interface ShapeNode extends NodeBase { kind: 'shape'; shape: ShapeKind; fill: string; stroke: string; strokeWidth: number; text: string }
export interface ImageNode extends NodeBase { kind: 'image'; assetId: string; alt: string }
export interface MindNode extends NodeBase { kind: 'mind'; parentId: string | null; order: number; collapsed: boolean; text: string; fontSize: number; color: string; fill: string; align: Align }
export type CanvasNode = TextNode | NoteNode | ShapeNode | ImageNode | MindNode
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
const dimensions = { text: [260, 48], note: [240, 180], shape: [180, 120], image: [320, 240], mind: [190, 64] } as const
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))

export function createNode<K extends NodeKind>(kind: K, boardId: string, box: { x: number; y: number; width?: number; height?: number }, z = 0): Extract<CanvasNode, { kind: K }> {
  const minimum = kind === 'image' ? Number.MIN_VALUE : minNodeSize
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
    : { ...base, kind: 'image', assetId: '', alt: '' }
  return node as Extract<CanvasNode, { kind: K }>
}

const validString = (x: unknown, max: number): x is string => typeof x === 'string' && [...x].length <= max
const idString = (x: unknown): x is string => typeof x === 'string' && x.length > 0 && x.length <= 128
const range = (n: unknown, min: number, max: number): n is number => typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max
const color = (c: unknown, transparent = false) => typeof c === 'string' && (/^#[\da-f]{6}$/i.test(c) || (transparent && c === 'transparent'))
const alignment = (v: unknown) => v === 'left' || v === 'center' || v === 'right'
const font = (v: unknown) => range(v, 8, 160)

export function checkedNode(node: CanvasNode, boardId: string): CanvasNode {
  const fail = () => { throw new CanvasError('对象记录异常或超出允许范围，未改动原数据。请重新加载或调整输入后重试。') }
  if (!node || !validMember(node) || node.boardId !== boardId || !idString(node.id) || !idString(node.revision) ||
    !range(node.x, -maxNodeCoordinate, maxNodeCoordinate) || !range(node.y, -maxNodeCoordinate, maxNodeCoordinate) ||
    !range(node.width, node.kind === 'image' ? Number.MIN_VALUE : minNodeSize, maxNodeSize) || !range(node.height, node.kind === 'image' ? Number.MIN_VALUE : minNodeSize, maxNodeSize) ||
    !Number.isSafeInteger(node.z)) return fail()
  switch (node.kind) {
    case 'text':
      if (!validString(node.text, maxTextLength) || !font(node.fontSize) || typeof node.bold !== 'boolean' ||
          !color(node.color) || !alignment(node.align)) return fail()
      break
    case 'note':
      if (!validString(node.text, maxTextLength) || !font(node.fontSize) || !color(node.fill) || !alignment(node.align)) return fail()
      break
    case 'shape':
      if (!['rectangle','ellipse','diamond'].includes(node.shape) || !validString(node.text, maxTextLength) ||
          !color(node.fill, true) || !color(node.stroke, true) || !range(node.strokeWidth, 0, 32)) return fail()
      break
    case 'mind':
      if (!(node.parentId === null || idString(node.parentId)) || !Number.isSafeInteger(node.order) || node.order < 0 ||
          typeof node.collapsed !== 'boolean' || !validString(node.text, maxTextLength) || !font(node.fontSize) ||
          !color(node.color) || !color(node.fill) || !alignment(node.align)) return fail()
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
  const left = Object.entries(a), right = Object.entries(b)
  return left.length === right.length && left.every(([key,value]) => Object.hasOwn(b,key) && (b as unknown as Record<string,unknown>)[key] === value)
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
