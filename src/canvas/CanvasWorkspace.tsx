import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, Check, CircleHelp, Crosshair, Hand, Minus, Plus, RotateCw, X } from 'lucide-react'
import { useCanvasGuard } from './useCanvasGuard'
import type { RegisterLeaveGuard } from '../navigation'
import type { Board, CanvasView } from './model'
import { canvasErrorMessage } from './storage'
import { createViewSaver } from './viewSaver'
import { useCanvasViewport } from './useCanvasViewport'
import { worldTransform } from './viewport'
import { CanvasNameInput, CanvasTitleButton } from './CanvasName'
import { useCanvasName } from './useCanvasName'

export interface CanvasSession { board: Board; view: CanvasView; viewReset: boolean }
const hintKey = 'orbit.canvas.gestureHelpSeen'
function firstHint() { try { return localStorage.getItem(hintKey) !== 'yes' } catch { return true } }
function markHintSeen() { try { localStorage.setItem(hintKey, 'yes') } catch { /* Optional UI preference. */ } }

function Tool({ label, action, children, disabled }: { label: string; action: () => void; children: ReactNode; disabled?: boolean }) {
  return <button type="button" aria-label={label} title={label} onClick={action} disabled={disabled}>{children}</button>
}

export function CanvasWorkspace({ session, editOnOpen, onExit, registerLeaveGuard }: {
  session: CanvasSession; editOnOpen: boolean; onExit: () => void; registerLeaveGuard: RegisterLeaveGuard
}) {
  const [board, setBoard] = useState(session.board)
  const [notice, setNotice] = useState(session.viewReset ? '此画布的视角记录异常，已临时显示原点。移动视角可重新保存，画布本身未被删除。' : '')
  const name = useCanvasName(setBoard, copy => setNotice('已另存为新画布「' + copy.title + '」。原画布未被覆盖，可返回列表打开。'), editOnOpen ? session.board : null)
  const [helpOpen, setHelpOpen] = useState(firstHint)
  const hintVisible = useRef(helpOpen)
  const showHelp = (value: boolean) => {
    hintVisible.current = value; setHelpOpen(value); if (!value) markHintSeen()
  }
  const saver = useRef<ReturnType<typeof createViewSaver> | null>(null)
  const [save, setSave] = useState<'saved' | 'saving' | 'failed'>('saved')
  const [saveError, setSaveError] = useState('')
  useLayoutEffect(() => {
    let mounted = true
    const current = createViewSaver(session.board.id, (status, e) => {
      if (!mounted) return
      setSave(status); setSaveError(status === 'failed' ? canvasErrorMessage(e) : '')
      if (status === 'saved' && typeof e === 'string') setNotice(e)
    })
    saver.current = current
    function background() { if (current.dirty()) void current.flush() }
    function hidden() { if (document.visibilityState === 'hidden') background() }
    window.addEventListener('pagehide', background); document.addEventListener('visibilitychange', hidden)
    return () => {
      mounted = false; current.dispose(); saver.current = null
      window.removeEventListener('pagehide', background); document.removeEventListener('visibilitychange', hidden)
    }
  }, [session.board.id])
  const changed = useCallback((view: CanvasView) => {
    saver.current?.update(view)
    if (hintVisible.current) { hintVisible.current = false; setHelpOpen(false); markHintSeen() }
  }, [])
  const commit = useCallback(() => { if (saver.current?.dirty()) void saver.current.flush() }, [])
  const viewport = useCanvasViewport({ initialView: session.view, onChange: changed, onCommit: commit })
  function canLeave() {
    if (name.blocked()) { setNotice('名称尚未保存。请先确认、取消或处理名称冲突，再离开画布。'); return false }
    if (saver.current?.dirty()) {
      setNotice('正在保护尚未保存的视角。保存后请再次离开；若保存失败，可点击重试。')
      void saver.current.flush(); return false
    }
    return true
  }
  useCanvasGuard(registerLeaveGuard, () => name.blocked() || !!saver.current?.dirty(), canLeave)
  const saveFailed = save === 'failed' || !!name.error
  const isSaving = name.busy || save === 'saving'
  const status = saveFailed ? '保存失败' : isSaving ? '保存中' : name.dirty ? '名称待确认' : '已保存'
  return <section className="canvas-editor" aria-label="无限画布工作区" data-board-id={board.id}>
    <div className="canvas-surface" ref={viewport.surfaceRef} tabIndex={0} aria-label="画布交互区" role="region"
      aria-describedby={helpOpen ? 'canvas-gesture-help' : undefined}
      data-panning={viewport.interacting || viewport.spaceHeld} style={viewport.gridStyle}>
      <div className="canvas-world" style={{ transform: worldTransform(viewport.view, viewport.size) }} />
    </div>
    <div className="canvas-hud">
      <div className="canvas-top-strip canvas-float">
        <Tool label="返回画布列表" action={() => { if (canLeave()) onExit() }}><ArrowLeft /></Tool>
        <div className="canvas-title-slot">{name.editing ? <CanvasNameInput name={name} /> : <CanvasTitleButton board={board} onClick={() => name.begin(board)} />}</div>
        <div className="canvas-save" data-failed={saveFailed}>
          <span role="status">{status === '已保存' && <Check aria-hidden="true" />}{status}</span>
          {saveFailed && !name.conflict && <Tool label="重试保存" action={() => { if (name.error) void name.act(); if (saver.current?.dirty()) void saver.current.flush() }}><RotateCw /></Tool>}
        </div>
      </div>
      {saveError && <p className="canvas-message canvas-float" role="alert">{saveError}。当前视角仍保留，请重试保存。</p>}
      {notice && <div className="canvas-message canvas-float" role="status"><span>{notice}</span>
        <Tool label="关闭提示消息" action={() => setNotice('')}><X /></Tool></div>}
    </div>
    <div className="canvas-tools canvas-float" role="group" aria-label="画布工具">
      <button aria-label="平移工具" title="平移工具（方向键平移）" aria-pressed="true" onClick={() => viewport.surfaceRef.current?.focus()}><Hand /></button>
      <button aria-label="操作提示" title="操作提示" aria-expanded={helpOpen} onClick={() => showHelp(!helpOpen)}><CircleHelp /></button>
    </div>
    <div id="canvas-gesture-help" inert={!helpOpen} className="canvas-help canvas-float">
      <p><strong>移动与缩放</strong><br />拖空白处、中键或按住空格拖动可平移，也可用方向键。鼠标滚轮缩放；触控板双指滚动平移、捏合缩放。设备识别不准时，Shift + 滚轮横移，Ctrl + 滚轮或右下角按钮缩放。</p>
      <Tool label="关闭操作提示" action={() => showHelp(false)}><X /></Tool>
    </div>
    <div className="canvas-zoom canvas-float" role="group" aria-label="视角控制">
      <Tool label="缩小" action={() => viewport.zoomBy(1 / 1.25)} disabled={viewport.view.scale <= 0.1}><Minus /></Tool>
      <Tool label="恢复 100% 缩放" action={viewport.resetScale}>{Math.round(viewport.view.scale * 100)}%</Tool>
      <Tool label="放大" action={() => viewport.zoomBy(1.25)} disabled={viewport.view.scale >= 4}><Plus /></Tool>
      <Tool label="回到原点" action={viewport.resetOrigin}><Crosshair /></Tool>
    </div>
  </section>
}
