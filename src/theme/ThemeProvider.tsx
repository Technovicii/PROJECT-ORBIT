import { useLayoutEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { ThemeContext, type ThemeMode } from './useTheme'

const root = document.documentElement
const media = window.matchMedia('(prefers-color-scheme: dark)')

function listen(onChange: () => void) {
  media.addEventListener('change', onChange)
  return () => media.removeEventListener('change', onChange)
}

const noSubscription = () => () => {}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, changeMode] = useState<ThemeMode>(() => {
    const initial = root.dataset.mode
    return initial === 'light' || initial === 'dark' ? initial : 'system'
  })
  const isDark = useSyncExternalStore(mode === 'system' ? listen : noSubscription, () => media.matches)
  const resolvedTheme = mode === 'system' ? (isDark ? 'dark' : 'light') : mode

  useLayoutEffect(() => {
    root.dataset.mode = mode
    root.dataset.theme = resolvedTheme
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    if (meta) meta.content = getComputedStyle(root).getPropertyValue('--background').trim()
  }, [mode, resolvedTheme])

  function setMode(next: ThemeMode) {
    changeMode(next)
    try {
      localStorage.setItem('orbit.theme', next)
    } catch {
      // 存储被禁用时仍允许本次会话切换。
    }
  }

  return (
    <ThemeContext.Provider value={{ mode, resolvedTheme, setMode }}>
      {children}
    </ThemeContext.Provider>
  )
}
