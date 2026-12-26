import { CanvasError } from './model'
import { checkedNode, maxTextLength, type CanvasNode } from './nodes'
export interface TextDraft {
  boardId: string
  lifecycle?: string
  node: CanvasNode
  baseRevision: string | null
  boardRevision?: string
  text: string
}
const keyFor = (id: string) => 'orbit.canvas.draft.' + id
function validated(boardId: string, draft: TextDraft) {
  if (!draft || draft.boardId !== boardId || draft.node?.boardId !== boardId || (draft.node.kind === 'image' || draft.node.kind === 'stroke' || draft.node.kind === 'geometry') ||
      (draft.lifecycle !== undefined && (typeof draft.lifecycle !== 'string' || !draft.lifecycle)) ||
      (draft.boardRevision !== undefined && (typeof draft.boardRevision !== 'string' || !draft.boardRevision)) ||
      typeof draft.text !== 'string' || [...draft.text].length > maxTextLength ||
      (draft.baseRevision !== null && draft.baseRevision !== draft.node.revision))
    throw new CanvasError('文本草稿异常或超出限制；未覆盖现有草稿。')
  checkedNode(draft.node, boardId)
  return draft
}
const draftError = () => new CanvasError('无法访问此标签页的文本草稿，请保留当前编辑内容并重试，不要清除站点数据。')
export function saveTextDraft(boardId: string, draft: TextDraft): void {
  const value = validated(boardId, draft)
  try { sessionStorage.setItem(keyFor(boardId), JSON.stringify(value)) }
  catch { throw draftError() }
}
export function loadTextDraft(boardId: string): TextDraft | null {
  try {
    const raw = sessionStorage.getItem(keyFor(boardId))
    return raw === null ? null : validated(boardId, JSON.parse(raw))
  } catch { throw draftError() }
}
export function clearTextDraft(boardId: string): void {
  try { sessionStorage.removeItem(keyFor(boardId)) }
  catch { throw draftError() }
}
