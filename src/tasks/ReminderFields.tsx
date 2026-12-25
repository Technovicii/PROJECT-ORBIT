import { useId, useState } from 'react'
import { Bell, ChevronDown } from 'lucide-react'
import type { TaskDraft } from './taskModel'
import { maxReminderMinutes, reminderTrigger, type ReminderRule } from './reminderModel'
import { reminderProblem, reminderStamp } from './reminderForm'
import './reminderFields.css'

type Props = { draft: TaskDraft; now: Date; setRule: (rule: ReminderRule | null) => void; focusDate: () => void
  resetHint: string; error?: string; disabled?: boolean }

const timed = [['0','截止时'],['10','提前 10 分钟'],['60','提前 1 小时'],['day','提前 1 天'],['custom','自定义提前量']]
const allDay = [['today','当天 09:00'],['before','前一天 09:00'],['custom','自选当天时刻']]
function describe(rule?: ReminderRule | null) {
  if (!rule) return '关闭'
  if (rule.kind === 'dayBefore') return '提前 1 天'
  if (rule.kind === 'allDay') return (rule.daysBefore ? '前一天 ' : '当天 ') + (rule.time || '待填写')
  if (!Number.isFinite(rule.minutes)) return '待填写提前量'
  return rule.minutes === 0 ? '截止时' : rule.minutes === 60 ? '提前 1 小时' : '提前 ' + rule.minutes + ' 分钟'
}
export function ReminderFields({draft,now,setRule,focusDate,resetHint,error,disabled}: Props) {
  const [open,setOpen] = useState(false), [custom,setCustom] = useState(false)
  const id = useId()
  const rule = draft.reminder
  const problem = reminderProblem(rule)
  const trigger = rule && !problem ? reminderTrigger(draft,rule) : null
  const mode = !rule ? 'off' : rule.kind === 'dayBefore' ? 'day' : rule.kind === 'allDay' ?
    (rule.daysBefore ? 'before' : custom || rule.time !== '09:00' ? 'custom' : 'today') :
    !custom && [0,10,60].includes(rule.minutes) ? String(rule.minutes) : 'custom'
  const expanded = !!draft.dueDate && (open || !!problem || !!error)
  function choose(mode:string) {
    setCustom(mode === 'custom')
    if (mode === 'off') setRule(null)
    else if (draft.dueTime) {
      setRule(mode === 'day' ? {kind:'dayBefore'} : {kind:'minutes', minutes:mode === 'custom' ? 30 : Number(mode)})
    } else setRule({kind:'allDay',daysBefore:mode === 'before' ? 1 : 0,time:'09:00'})
  }
  return <div className="task-reminder-fields">
    <button type="button" className="task-chip task-reminder-toggle" disabled={disabled}
      aria-expanded={!!expanded} aria-controls={id} onClick={() => draft.dueDate ? setOpen(v=>!v) : focusDate()}>
      <Bell aria-hidden="true"/>截止提醒：{draft.dueDate ? describe(rule) : '先设置截止日期'}<ChevronDown aria-hidden="true"/></button>
    {resetHint && <p role="status" className="task-time-warning">{resetHint}</p>}
    {expanded && <div id={id} className="task-reminder-options">
      <label>提醒方式<select aria-label="提醒方式" value={mode} disabled={disabled} onChange={e=>choose(e.target.value)}>
        <option value="off">关闭提醒</option>
        {(draft.dueTime ? timed : allDay).map(([value,label])=><option key={value} value={value}>{label}</option>)}
      </select></label>
      {mode === 'custom' && rule?.kind === 'minutes' && <label>提前分钟数<input type="number" name="reminderMinutes"
        min={0} max={maxReminderMinutes} step={1} required disabled={disabled} aria-label="提前分钟数" aria-invalid={!!problem || undefined}
        aria-describedby={problem ? id+'-problem' : undefined} value={Number.isFinite(rule.minutes) ? rule.minutes : ''}
        onChange={e=>setRule({kind:'minutes',minutes:e.target.valueAsNumber})}/></label>}
      {mode === 'custom' && rule?.kind === 'allDay' && <label>全天提醒时刻<input type="time" name="reminderTime"
        required disabled={disabled} aria-label="全天提醒时刻" aria-invalid={!!problem || undefined}
        aria-describedby={problem ? id+'-problem' : undefined} value={rule.time}
        onChange={e=>setRule({kind:'allDay',daysBefore:0,time:e.target.value})}/></label>}
      {trigger !== null && <p aria-live="polite" className="task-reminder-preview">预计提醒：<time dateTime={new Date(trigger).toISOString()}>{reminderStamp(trigger)}</time>（当地时间）
        {trigger <= now.getTime() && <span className="task-time-warning">此时间已过；新设或调整时须确认立即提醒。</span>}</p>}
      {(problem || error) && <p className="task-field-error" id={id+'-problem'} role="alert">{problem || error}</p>}
    </div>}
  </div>
}
