import type { TaskDraft, TaskPriority } from './taskModel'

const priorityLabels: Record<TaskPriority, string> = { high: '高', medium: '中', low: '低' }

export function PriorityText({ priority }: { priority: TaskPriority }) {
  return <>{priorityLabels[priority]}优先级</>
}

export function PriorityOptions() {
  return <>{Object.entries(priorityLabels).map(([key, label]) =>
    <option key={key} value={key}>{label}优先级</option>)}</>
}

type ScheduleProps = {
  draft: TaskDraft
  change: (patch: Partial<TaskDraft>) => void
  quick?: boolean
}

export function ScheduleFields({ draft, change, quick = false }: ScheduleProps) {
  const prefix = quick ? '新任务' : ''
  return <div className="task-schedule">
    <label>截止日期<input type="date" aria-label={prefix + '截止日期'} value={draft.dueDate ?? ''}
      onChange={e => change(e.target.value ? { dueDate: e.target.value } : { dueDate: null, dueTime: null })} /></label>
    <label>截止时间 <small>可选</small><input type="time" aria-label={prefix + '截止时间'}
      disabled={!draft.dueDate} value={draft.dueTime ?? ''} onChange={e => change({ dueTime: e.target.value || null })} /></label>
  </div>
}
