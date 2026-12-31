import { useCallback, useEffect, useRef, useState } from 'react'
import { readSystemInfo } from './readSystemInfo.ts'
import { InvalidSystemInfo, type SystemInfo } from './systemInfo.ts'

interface State {
  data: SystemInfo | null
  lastSuccessAt: number | null
  error: string | null
  loading: boolean
}
const initial: State = { data:null, lastSuccessAt:null, error:null, loading:true }

export function useSystemInfo() {
  const [state, setState] = useState<State>(initial)
  const current = useRef<(() => void) | null>(null)
  const refresh = useCallback(() => current.current?.(), [])
  useEffect(() => {
    // Scoped to this visit: an old, slow IPC cannot block a new visit or publish
    // into it. The synchronous lock also covers clicks before React rerenders.
    let active = true, inFlight = false
    async function read() {
      if (!active || inFlight) return
      inFlight = true
      setState(prev => prev.loading && !prev.error ? prev : {...prev, loading:true, error:null})
      try {
        const data = await readSystemInfo()
        if (active) setState({ data, lastSuccessAt:Date.now(), loading:false, error:null })
      } catch (e) {
        if (active) setState(prev => ({ ...prev, loading:false,
          error:e instanceof InvalidSystemInfo ? e.message : '未能读取系统信息，请重试。' }))
      } finally { inFlight = false }
    }
    current.current = read
    // StrictMode may immediately retire the first effect without ever entering
    // the screen. Don't issue a second native call for the discarded effect.
    queueMicrotask(() => { void read() })
    return () => { active = false; current.current = null }
  }, [])
  return { ...state, refresh }
}
