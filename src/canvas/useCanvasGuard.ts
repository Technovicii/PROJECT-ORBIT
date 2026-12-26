import { useLayoutEffect, useRef } from 'react'
import type { RegisterLeaveGuard } from '../navigation'

/** Single registration per screen; a viewport frame or a keystroke updates only the callbacks. */
export function useCanvasGuard(register: RegisterLeaveGuard, dirty: () => boolean, canLeave: () => boolean) {
  const latest = useRef({ dirty, canLeave })
  useLayoutEffect(() => { latest.current = { dirty, canLeave } })
  useLayoutEffect(() => {
    register(() => latest.current.canLeave())
    function before(e: BeforeUnloadEvent) {
      if (latest.current.dirty()) { e.preventDefault(); e.returnValue = true }
    }
    window.addEventListener('beforeunload', before)
    return () => { register(null); window.removeEventListener('beforeunload', before) }
  }, [register])
}
