import { useRef, useState } from 'react'
import { canvasErrorMessage, CanvasConflictError, createBoard, loadBoard, renameBoard } from './storage'
import type { Board } from './model'

/** A draft holds its original CAS token even when the library is refreshed elsewhere. */
export function useCanvasName(onBoard: (board: Board) => void, onCopy: (board: Board) => void, initial: Board | null = null, onReload = onBoard) {
  const [editing, setEditing] = useState<Board | null>(initial)
  const [draft, setDraft] = useState(initial?.title ?? '')
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState(false)
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  function begin(board: Board) {
    if (lock.current) return
    setEditing(board); setDraft(board.title); setError(''); setConflict(false)
  }
  function close() { setEditing(null); setError(''); setConflict(false) }
  function cancel() { if (!lock.current) close() }
  async function act(mode: 'rename' | 'reload' | 'copy' = 'rename') {
    if (!editing || lock.current) return
    if (mode === 'rename' && editing.title === draft && !conflict) { close(); return }
    lock.current = true; setBusy(true)
    try {
      if (mode === 'reload') {
        const { board } = await loadBoard(editing.id)
        onReload(board); close()
      } else if (mode === 'copy') {
        const copy = await createBoard(draft)
        close(); onCopy(copy)
      } else {
        const board = await renameBoard(editing.id, editing.revision, draft)
        onBoard(board); close()
      }
    } catch (e) {
      if (e instanceof CanvasConflictError) setConflict(true)
      setError(canvasErrorMessage(e))
    } finally { lock.current = false; setBusy(false) }
  }
  const dirty = !!editing && (editing.title !== draft || conflict || !!error)
  return { editing, draft, setDraft, begin, cancel, act, error, conflict, busy, dirty,
    blocked: () => lock.current || dirty }
}

export type CanvasNameController = ReturnType<typeof useCanvasName>
