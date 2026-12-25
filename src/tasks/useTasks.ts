import { useCallback, useEffect, useState } from 'react'
import type { Task } from './taskModel'
import { taskErrorMessage, taskService } from './taskService'

interface TaskSnapshot {
  tasks: Task[]
  loading: boolean
  error: string | null
}

export function useTasks() {
  const [snapshot, setSnapshot] = useState<TaskSnapshot>({ tasks: [], loading: true, error: null })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => taskService.watch(
    tasks => setSnapshot({ tasks, loading: false, error: null }),
    reason => setSnapshot(previous => ({ ...previous, loading: false, error: taskErrorMessage(reason) })),
  ), [attempt])
  const retry = useCallback(() => {
    setSnapshot(previous => ({ ...previous, loading: true, error: null }))
    setAttempt(value => value + 1)
  }, [])
  return { ...snapshot, retry }
}
