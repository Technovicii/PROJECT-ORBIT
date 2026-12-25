import { useEffect, useState } from 'react'
import { sampleQuota } from './storageStats'

type Quota = Awaited<ReturnType<typeof sampleQuota>>
type QuotaState = { sample: Quota, loading: boolean }
export function useQuota(active: boolean, version: string) {
  const [state, setState] = useState<QuotaState>({sample: null, loading: true})
  const [attempt, setAttempt] = useState(0)
  // Debounce the catalog, including cross-tab changes. Never poll or sample once per row.
  useEffect(() => {
    let current = true
    if (!active) return
    const timer = window.setTimeout(async () => {
      setState(current => ({...current, loading: true}))
      const sample = await sampleQuota()
      if (current) setState({sample, loading: false})
    }, 150)
    return () => { current = false; clearTimeout(timer) }
  }, [active, attempt, version])
  useEffect(() => {
    const visible = () => { if (!document.hidden) setAttempt(n => n + 1) }
    document.addEventListener('visibilitychange', visible)
    return () => document.removeEventListener('visibilitychange', visible)
  }, [])
  return { ...state, refresh: () => setAttempt(n => n + 1) }
}
