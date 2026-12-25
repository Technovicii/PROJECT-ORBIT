import { useCallback, useEffect, useState } from 'react'
import type { WorkspaceSnapshot } from './taskWorkspace'
import { taskErrorMessage, taskService } from './taskService'

interface TaskSnapshot extends WorkspaceSnapshot {
  loading: boolean
  error: string | null
}

export function useTasks() {
  const [snapshot, setSnapshot] = useState<TaskSnapshot>({ tasks: [], series: [], loading: true, error: null })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => taskService.watchWorkspace(
    snapshot => setSnapshot({ ...snapshot, loading: false, error: null }),
    reason => setSnapshot(previous => ({ ...previous, loading: false, error: taskErrorMessage(reason) })),
  ), [attempt])
  const retry = useCallback(() => {
    setSnapshot(previous => ({ ...previous, loading: true, error: null }))
    setAttempt(value => value + 1)
  }, [])
  return { ...snapshot, retry }
}
