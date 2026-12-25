import { useId, useState } from 'react'
import { Repeat } from 'lucide-react'
import { describeRule, previewOccurrences, recurrenceProblem, suggestFirstDate, weekdayOf } from './recurrenceDates'
import { maxRecurrenceInterval, type RecurrenceRule } from './recurrenceModel'
import { deadlineWarning, localDateKey } from './taskDates'
import './recurrenceFields.css'

type Props = {
  value: RecurrenceRule | null
  onChange: (rule: RecurrenceRule | null) => void
  dueDate: string | null
  dueTime: string | null
  onSuggestDate: (date: string) => void
  now: Date
  disabled?: boolean
  allowNone?: boolean
  anchorDate?: string
}
type Kind = RecurrenceRule['kind']
const dayLabels = ['一','二','三','四','五','六','日']
const names: Record<Kind,string> = { daily:'每天', weekdays:'工作日', weekly:'每周', monthly:'每月', yearly:'每年' }
function initialRule(kind: Kind, day: string, endDate: string | null, interval = 1): RecurrenceRule {
  const [,m,d] = day.split('-').map(Number)
  switch (kind) {
    case 'weekdays': return { kind,endDate }
    case 'weekly': return { kind,interval,weekdays:[weekdayOf(day)],endDate }
    case 'monthly': return { kind,interval,day:d,endDate }
    case 'yearly': return { kind,interval,month:m,day:d,endDate }
    default: return { kind:'daily',interval,endDate }
  }
}

export function RecurrenceFields({value, onChange, dueDate, dueTime, onSuggestDate, now, disabled=false, allowNone=true, anchorDate}: Props) {
  const [custom, setCustom] = useState(false)
  const id = useId(), first = anchorDate ?? dueDate
  const validDate = dueDate && !recurrenceProblem({kind:'daily',interval:1,endDate:null},dueDate)
  const seed = validDate && dueDate ? dueDate : localDateKey(now)
  const isCustom = !!value && 'interval' in value && (custom || value.interval !== 1)
  const mode = value ? (isCustom ? 'custom' : value.kind) : 'none'
  const problem = value ? recurrenceProblem(value,first) : null
  const suggestion = value && problem ? suggestFirstDate(value,first) : null
  const validTime = dueTime === null || /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(dueTime)
  // Creating always saves the explicitly chosen first instance, even overdue. Subsequent
  // dates use the exact advancement path, clock and floating time used when completing it.
  const dates = value && first && !problem && validTime ? [first, ...previewOccurrences(value, first, first, dueTime, now, 2)] : []
  function changeMode(mode: string) {
    setCustom(mode === 'custom')
    if (mode === 'none') { onChange(null); return }
    if (mode === 'custom') {
      onChange(value && value.kind !== 'weekdays' ? {...value} : initialRule('daily',seed,value?.endDate ?? null))
    } else onChange(initialRule(mode as Kind,seed,value?.endDate ?? null))
  }
  const timeLabel = dueTime ?? '全天'
  return <fieldset className="task-recur-fields" disabled={disabled} aria-label="重复设置">
    <legend className="task-visually-hidden">重复设置</legend>
    <div className="task-recur-mode"><label htmlFor={id+'-mode'}><Repeat aria-hidden="true" />重复</label>
      <select id={id+'-mode'} name="recurrenceMode" aria-label="重复" aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? id+'-problem' : undefined} value={mode} onChange={e=>changeMode(e.target.value)}>
        {allowNone && <option value="none">不重复</option>}
        {Object.entries(names).map(([k,n])=><option key={k} value={k}>{n}</option>)}
        <option value="custom">自定义</option>
      </select></div>
    {value && <div className="task-recur-options">
      {isCustom && <div className="task-recur-pair">
        <label>每隔<input aria-label="重复间隔" name="recurrenceInterval" type="number" min="1" max={maxRecurrenceInterval} step="1"
          value={Number.isFinite(value.interval) ? value.interval : ''} onChange={e=>onChange({...value, interval:e.target.valueAsNumber})} /></label>
        <label>单位<select aria-label="重复单位" value={value.kind} onChange={e=>onChange(initialRule(e.target.value as Kind,seed,value.endDate,value.interval))}>
          <option value="daily">天</option><option value="weekly">周</option><option value="monthly">月</option><option value="yearly">年</option></select></label></div>}
      {value.kind === 'weekdays' && <p className="task-recur-help">周一至周五重复，不判断节假日。</p>}
      {value.kind === 'weekly' && <fieldset className="task-recur-week"><legend>重复星期</legend>
        <div>{dayLabels.map((s,i)=><button key={s} type="button" aria-label={'周'+s} aria-pressed={value.weekdays.includes(i+1)}
          onClick={()=>onChange({...value,weekdays:value.weekdays.includes(i+1) ? value.weekdays.filter(d=>d!==i+1) : [...value.weekdays,i+1].sort((a,b)=>a-b)})}>{s}</button>)}</div>
      </fieldset>}
      {value.kind === 'monthly' && <div className="task-recur-pair">
        <label>每月安排<select aria-label="每月安排" value={value.day === 'last' ? 'last':'date'}
          onChange={e=>onChange({...value,day:e.target.value === 'last' ? 'last' : Number(seed.slice(-2))})}>
          <option value="date">指定日期</option><option value="last">最后一天</option></select></label>
        {value.day !== 'last' && <label>几号<input type="number" aria-label="每月几号" min="1" max="31" value={Number.isFinite(value.day) ? value.day : ''}
          onChange={e=>onChange({...value,day:e.target.valueAsNumber})}/></label>}</div>}
      {value.kind === 'yearly' && <div className="task-recur-pair">
        <label>月份<select aria-label="重复月份" value={value.month} onChange={e=>onChange({...value,month:Number(e.target.value)})}>
          {Array.from({length:12},(_,i)=><option key={i} value={i+1}>{i+1} 月</option>)}</select></label>
        <label>几号<input type="number" aria-label="每年几号" min="1" max="31" value={Number.isFinite(value.day) ? value.day : ''}
          onChange={e=>onChange({...value,day:e.target.valueAsNumber})}/></label></div>}
      {value.kind === 'monthly' && value.day !== 'last' && value.day > 28 &&
        <p className="task-recur-help">短月取当月最后一天；下一次仍按 {value.day} 日计算。</p>}
      {value.kind === 'yearly' && value.month === 2 && value.day === 29 &&
        <p className="task-recur-help">非闰年取 2 月 28 日，闰年恢复 2 月 29 日。</p>}
      <div className="task-recur-pair"><label>结束<select aria-label="重复结束方式" value={value.endDate === null ? 'never':'date'}
        onChange={e=>onChange({...value,endDate:e.target.value === 'never' ? null : ''})}>
        <option value="never">永不</option><option value="date">指定日期</option></select></label>
        {value.endDate !== null && <label>结束日期（含当天）<input type="date" name="recurrenceEndDate" aria-label="重复结束日期"
          value={value.endDate} onChange={e=>onChange({...value,endDate:e.target.value})}/></label>}</div>
      {problem ? <div id={id+'-problem'} data-recurrence-error tabIndex={-1} role="status" className="task-recur-error">
        <p>{problem}</p>{suggestion && suggestion !== first &&
          <button type="button" className="task-text-btn" onClick={()=>onSuggestDate(suggestion)}>采用建议首日：{suggestion}</button>}</div> :
        <div className="task-recur-preview" aria-live="polite" aria-atomic="true">
          <strong>{describeRule(value)} · {timeLabel}</strong>
          <p>接下来 3 次{value.endDate ? `（至 ${value.endDate}，含当天）` : ''}</p>
          <ol>{dates.map(d=>{ const warning = deadlineWarning({dueDate:d,dueTime})
            return <li key={d}><time dateTime={d}>{d} · {timeLabel}</time>{warning && <small>{warning}</small>}</li>
          })}</ol>{dates.length < 3 && <p>规则范围内不足 3 次，仅有 {dates.length} 次。</p>}
        </div>}
    </div>}
  </fieldset>
}
