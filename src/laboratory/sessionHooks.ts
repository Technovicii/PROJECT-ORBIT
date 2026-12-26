import { createContext, useCallback, useContext, useState, useSyncExternalStore, type Dispatch, type SetStateAction } from 'react'
import type { AngleMode } from './catalog'
import type { ToolMemory } from './session'

export interface ToolProps {tab: string}
export const ToolRuntime = createContext<{
  memory: ToolMemory; angleMode: AngleMode; setAngleMode: (mode: AngleMode) => void
  feedback: (message: string) => void
} | null>(null)

function useRuntime() {
  const runtime = useContext(ToolRuntime)
  if (!runtime) throw new Error('工具未连接会话')
  return runtime
}
export function useToolValue<T>(key: string, initial: T, content = false): [T, Dispatch<SetStateAction<T>>] {
  const {memory} = useRuntime()
  const [baseline] = useState(() => initial)
  const value = useSyncExternalStore(memory.subscribe, () => memory.read(key, baseline))
  const set = useCallback((operation: SetStateAction<T>) => {
    const next = typeof operation === 'function'
      ? (operation as (value:T) => T)(memory.read(key, baseline)) : operation
    memory.write(key, next, baseline, content)
  }, [memory, key, content, baseline])
  return [value, set]
}
export function useAngleMode(): [AngleMode, (mode: AngleMode) => void] {
  const {angleMode, setAngleMode} = useRuntime()
  return [angleMode, setAngleMode]
}
export function useToolFeedback() { return useRuntime().feedback }
