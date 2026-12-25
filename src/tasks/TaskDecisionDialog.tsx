import { useId, useLayoutEffect, useRef } from 'react'
import { deadlineIssue } from './taskDates'
import type { Task } from './taskModel'
import type { RecurrenceSeries } from './recurrenceModel'

export type Decision = { kind: 'purge' | 'trash' | 'resume' | 'end' | 'copy' | 'complete'; task: Task; series?: RecurrenceSeries }
export type DecisionAction = 'completeRemaining' | 'purge' | 'trash' | 'skip' | 'end' | 'resumeKeep' | 'resumeSkip' | 'detach' | 'cancelCurrent' | 'copy' | 'copyAllDay' | 'copyUndated'
type Choice = [label: string, action: DecisionAction, danger?: boolean]
export function TaskDecisionDialog({ value, busy, error, cancel, confirm }: {
  value: Decision; busy: boolean; error: string; cancel: () => void; confirm: (action: DecisionAction) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const cancelButton = useRef<HTMLButtonElement>(null)
  const titleId = useId()
  const descId = useId()
  useLayoutEffect(() => {
    const el = dialog.current
    el?.showModal()
    cancelButton.current?.focus()
    return () => el?.close()
  }, [value.kind])
  const active = !!value.series && value.series.activeTaskId === value.task.id
  const invalidCopy = value.kind === 'copy' ? deadlineIssue(value.task) : null
  const canKeepDay = invalidCopy && !deadlineIssue({ dueDate: value.task.dueDate, dueTime: null })
  const remaining = value.task.subtasks?.filter(s => s.completedAt === null).length ?? 0
  const prompts: Record<Decision['kind'], { title: string; message: string; choices: Choice[] }> = {
    complete: { title: '完成任务与剩余子任务', message: '还有 '+remaining+' 项子任务未完成。可以继续处理，也可以同时勾选这些子任务并完成父任务。' +
      (value.series ? '确认后还会按系列规则推进。' : ''), choices: [['同时完成剩余 '+remaining+' 项并完成任务','completeRemaining']] },
    purge: { title: '永久删除任务', message: '删除后无法恢复。' + (value.series ? (active ?
      '仅删除当前实例，系列结束，其他历史保留。' : '仅删除这一项历史，不影响其他实例，不会补建该日期。') : ''),
      choices: [['确认永久删除', 'purge', true]] },
    trash: { title: '如何处理当前重复任务？', message: '移入回收站会同时暂停系列。跳过会保留历史并推进日期；结束重复可决定是否保留本次。',
      choices: [['移入回收站并暂停', 'trash', true], ...(value.series?.status === 'active' ? [['跳过本次', 'skip'] as Choice] : []), ['结束重复', 'end']] },
    resume: { title: '恢复系列', message: '默认保留原日期，即使它已经逾期。也可以明确跳过原实例，按固定规则推进。',
      choices: [['保留原日期', 'resumeKeep'], ['跳过至下一有效日期', 'resumeSkip']] },
    end: { title: '结束重复', message: '历史不变，不再生成新实例。取消本次会将其作为单次任务移入回收站。',
      choices: [['保留为单次待办', 'detach'], ['取消本次并结束', 'cancelCurrent', true]] },
    copy: { title: '另建单次任务', message: invalidCopy ?
      '原计划在此时区不是有效的单次截止安排。' + (canKeepDay ? '可以保留日期，明确改为全天。' : '可以去除截止安排。') +
        '只影响新待办，历史不变。' : '按这条历史的标题、备注、优先级和截止安排新建一条独立待办，不修改历史或当前系列。子任务将全部重置为未完成。',
      choices: invalidCopy ? (canKeepDay ? [['改为全天并另建单次任务', 'copyAllDay']] :
        [['不设截止日期并另建单次任务', 'copyUndated']]) : [['确认另建单次任务', 'copy']] },
  }
  const { title, message, choices } = prompts[value.kind]
  return <dialog ref={dialog} className="task-confirm" aria-labelledby={titleId} aria-describedby={descId}
    onCancel={e => { e.preventDefault(); if (!busy) cancel() }}>
    <h2 id={titleId}>{title}</h2><p id={descId}>「{value.task.title}」：{message}</p>
    {error && <p role="alert" className="task-error">{error}{value.kind === 'complete' && ' 若任务已有变化，请点击“继续处理”核对进度，再重新确认。'}</p>}
    <div className="task-footer-actions"><button ref={cancelButton} className="task-btn" onClick={cancel} disabled={busy}>{value.kind === 'complete' ? '继续处理' : '取消'}</button>
      {choices.map(([name, action, danger]) => <button key={action} type="button" className={'task-btn' + (danger ? ' task-danger' : '')}
        onClick={() => confirm(action)} disabled={busy}>{name}</button>)}</div>
  </dialog>
}
