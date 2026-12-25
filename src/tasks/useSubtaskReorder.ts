import { createElement, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { startSubtaskPointer } from './subtaskPointerDrag'
import './subtaskReorder.css'

type Row = { id: string; title: string }
type Options = {
  rows: readonly Row[]
  disabled?: boolean
  onMove: (id: string, anchorId: string, side: 'before' | 'after') => void
}

export function useSubtaskReorder(options: Options) {
  const { rows, disabled } = options
  const latest = useRef(options)
  const list = useRef<HTMLOListElement>(null)
  const session = useRef<{ cancel: () => void; start: readonly Row[] } | null>(null)
  const pendingFocus = useRef<string | null>(null)
  const [notice, announce] = useState({ text: '', seq: 0 })

  useLayoutEffect(() => {
    latest.current = options
    const active = session.current
    if (active && (disabled || rows.length !== active.start.length ||
      rows.some((row,i) => row.id !== active.start[i].id || row.title !== active.start[i].title))) active.cancel()
    if (pendingFocus.current !== null) {
      const id = pendingFocus.current
      pendingFocus.current = null
      const row = Array.from(list.current?.children ?? []).find(el => (el as HTMLElement).dataset.subtaskRow === id)
      const button = row?.querySelector<HTMLButtonElement>('[data-subtask-handle]')
      button?.focus({ preventScroll: true })
      button?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
  })
  useLayoutEffect(() => () => { session.current?.cancel() }, [])

  function move(id: string, anchorId: string, side: 'before' | 'after') {
    const { rows, disabled, onMove } = latest.current
    const from = rows.findIndex(r => r.id === id), anchor = rows.findIndex(r => r.id === anchorId)
    if (disabled || from < 0 || anchor < 0 || id === anchorId) return
    const to = anchor + (side === 'after' ? 1 : 0) - (from < anchor ? 1 : 0)
    if (from === to) return
    pendingFocus.current = id
    onMove(id, anchorId, side)
    const text = `${rows[from].title.trim() || '未命名子任务'}，已移至第 ${to + 1} 项，共 ${rows.length} 项`
    announce(previous => ({ text, seq: previous.seq + 1 }))
  }
  function step(id: string, direction: -1 | 1) {
    if (session.current) return
    const { rows } = latest.current, from = rows.findIndex(r => r.id === id), anchor = rows[from + direction]
    if (from >= 0 && anchor) move(id, anchor.id, direction < 0 ? 'before' : 'after')
  }
  function handleProps(id: string) {
    return {
      type: 'button' as const, 'data-subtask-handle': id, disabled,
      'aria-label': '拖动排序子任务 ' + (rows.findIndex(r => r.id === id) + 1),
      'aria-keyshortcuts': 'ArrowUp ArrowDown', title: '拖动排序，或使用上、下方向键移动',
      onClick: (e: { stopPropagation: () => void }) => e.stopPropagation(),
      onPointerDown: (e: PointerEvent<HTMLButtonElement>) => {
        if (latest.current.disabled || session.current || !list.current) return
        const cancel = startSubtaskPointer(e.nativeEvent, e.currentTarget, list.current, id, move,
          () => { session.current = null })
        if (cancel) {
          e.stopPropagation()
          session.current = { cancel, start: latest.current.rows }
        }
      },
      onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => {
        if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault(); e.stopPropagation()
          step(id,e.key === 'ArrowUp' ? -1 : 1)
        }
      },
    }
  }
  // Two different same-title rows can produce identical spoken text. Replacing the
  // child of the persistent live region still announces the second successful move.
  const announcement = notice.text ? createElement('span', { key: notice.seq }, notice.text) : null
  return { listProps: { ref: list }, rowProps: (id: string) => ({ 'data-subtask-row': id }), handleProps, step, announcement }
}
