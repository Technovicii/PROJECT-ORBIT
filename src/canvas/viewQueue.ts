import { CanvasError, validView, type CanvasView } from './model.ts'

export type SaveStatus = 'saved' | 'saving' | 'failed'
export type StatusListener = (status: SaveStatus, reason?: unknown) => void
export interface ViewSaver {
  update(view: CanvasView): void
  flush(): Promise<boolean>
  dirty(): boolean
  dispose(): void
}

/** One board, one in-flight transaction and at most one superseding snapshot.
 * Explicit retries reuse the original interaction token instead of creating a
 * fresh gesture. The injected clock/writer make receipt ordering testable.
 */
export function createViewQueue<T>(
  stamp: () => T,
  write: (view: CanvasView, interaction: T) => Promise<boolean>,
  onStatus: StatusListener,
  debounceMs = 300,
  maxWaitMs = 1500,
): ViewSaver {
  type Snapshot = { view: CanvasView; interaction: T }
  let pending: Snapshot | undefined, active: Promise<Snapshot | undefined> | undefined
  let quiet: ReturnType<typeof setTimeout> | undefined, deadline: ReturnType<typeof setTimeout> | undefined
  let disposed = false, status: SaveStatus = 'saved'
  function notify(next: SaveStatus, reason?: unknown) {
    if (!disposed && (status !== next || reason !== undefined)) { status = next; onStatus(next, reason) }
  }
  function unschedule() {
    clearTimeout(quiet); clearTimeout(deadline); quiet = deadline = undefined
  }
  function attempt(): Promise<Snapshot | undefined> {
    if (active) return active
    const item = pending
    if (!item || disposed) return Promise.resolve(undefined)
    unschedule()
    notify('saving')
    active = Promise.resolve().then(() => disposed ? false : write(item.view, item.interaction)).then(didWrite => {
      if (disposed) return item // Never acknowledge an abandoned or unverified old-session write.
      if (pending === item) {
        pending = undefined
        notify('saved', didWrite ? undefined : '其他页面的较新视角已保留。')
      }
      return undefined
    }, reason => {
      if (pending === item) notify('failed', reason)
      return item
    }).finally(() => { active = undefined })
    return active
  }
  function auto() {
    unschedule()
    if (active) {
      // Coalesce any due timer behind the current transaction, but never turn
      // a long continuous gesture into a write on each animation frame.
      const wanted = pending
      void active.then(failed => { if (!disposed && pending && failed !== wanted && quiet === undefined) void attempt() })
    } else { void attempt() }
  }
  return {
    update(view) {
      if (disposed) return
      if (!validView(view)) throw new CanvasError('画布视角无效，未修改已保存的位置。')
      pending = { view: { cx: view.cx, cy: view.cy, scale: view.scale }, interaction: stamp() }
      notify('saving')
      clearTimeout(quiet); quiet = setTimeout(auto, debounceMs)
      deadline ??= setTimeout(auto, maxWaitMs)
    },
    async flush() {
      if (disposed) return !pending
      while (pending && !disposed) {
        const failed = await attempt()
        if (failed && failed === pending) return false
      }
      return !pending
    },
    dirty: () => !!pending,
    dispose() { disposed = true; unschedule() },
  }
}
