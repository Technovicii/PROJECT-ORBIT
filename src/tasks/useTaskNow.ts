import { useEffect, useState } from 'react'

// One clock for the entire visible list. All stored deadlines align to minute
// boundaries, including midnight. Correct sleep/background throttling on return.
export function useTaskNow(): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    let timer: number
    const tick = () => {
      window.clearTimeout(timer)
      const stamp = new Date()
      setNow(stamp)
      timer = window.setTimeout(tick, 60_000 - stamp.getTime() % 60_000)
    }
    const onVisibility = () => { if (!document.hidden) tick() }
    tick()
    window.addEventListener('focus', tick)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('focus', tick)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])
  return now
}
